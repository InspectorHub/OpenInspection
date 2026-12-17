/**
 * In-person signing — the inspector hands over the device.
 *
 * Split out of `agreements.ts` when that file crossed the 400-line ceiling. One
 * route, one file, and the seam is real: the routes left behind CREATE and READ
 * an envelope, this one is the moment a person signs.
 *
 * ── Why the presentation is ATTESTED here and OBSERVED on the remote path ────
 * The audit chain must show the signer was presented
 * this content before a signature is recorded. Remotely that is observed: the
 * signer's own browser fetches the agreement and the fetch is appended.
 *
 * In person there is no such fetch. The inspector is holding the device and the
 * content is already on screen, so requiring one would refuse a signature for
 * the absence of an event that cannot happen — and omitting it would leave the
 * chain silent about the step. What is recorded instead is what actually
 * occurred: an authenticated staff member attests they presented this content,
 * at this hash, on this device. `presentedBy`, `channel: 'in_person'` and
 * `attested: true` keep that distinguishable from an observation forever.
 */
import { createRoute, z } from '@hono/zod-openapi';
import { createApiRouter } from '../../lib/openapi-router';
import { PRESENTATION_DEDUPE_WINDOW_MS } from '../../lib/esign/signer-presentations';
import { drawingHash, DrawingSchema } from '../../lib/esign/drawing';
import { refuseUnrecordedSignature, resumeConfirmedSigning, errorSummary } from '../../lib/esign/claim-failure';
import { withMcpMetadata } from '../../lib/route-metadata-standards';
import { Errors } from '../../lib/errors';
import { requireRole } from '../../lib/middleware/rbac';
import { guardActOnJob } from './act-guard';
import { logger } from '../../lib/logger';
import { eq, and, asc } from 'drizzle-orm';
import { inspections as inspectionTable, agreementRequests, agreementSigners } from '../../lib/db/schema';
import { runEnvelopeCompletionPipeline, runSignerReceiptEffects } from '../../lib/sign-effects';
import { getDrizzle } from '../../lib/route-helpers';
import { resolveAutomationCompanyName } from '../../services/automation/company-name';

import { fireAndForget } from '../../lib/fire-and-forget';

/**
 * POST /api/inspections/{id}/sign. The handler checks the inspection first and only then reads and validates the
 * body, answering its own 400 `{ success: false, error: { message, code } }`, so no request body is declared: a
 * validator in front of it would answer a bad body before the 404 and in the validation envelope. It writes
 * signature records, so it is not offered to MCP.
 */
const signInspectionRoute = createRoute(withMcpMetadata({
    method: 'post', path: '/{id}/sign', tags: ['inspections'],
    middleware: [requireRole('owner', 'manager', 'inspector'), guardActOnJob] as const,
    request: { params: z.object({ id: z.string().describe('Id of the inspection whose agreement is signed in person.') }) },
    responses: {
        200: { content: { 'application/json': { schema: z.object({
            success: z.literal(true).describe('Always true on success.'),
            data: z.object({
                signed: z.literal(true).describe('Always true: the signer has signed.'),
                alreadySigned: z.literal(true).optional().describe('Present when the signer or the envelope had already signed, so nothing was recorded.'),
                signerId: z.string().optional().describe('Id of the signer who signed; absent when an earlier signed envelope short-circuited the call.'),
                envelopeStatus: z.string().describe('Status of the signing envelope after the call.'),
            }).describe('Outcome of the in-person signature.'),
        }) } }, description: 'Signed, or already signed' },
        400: { content: { 'application/json': { schema: z.object({
            success: z.literal(false).describe('Always false on an error.'),
            error: z.object({ message: z.string().describe('Human-readable description of the error.'), code: z.string().describe('Stable error code.') }).describe('Error detail.'),
        }) } }, description: 'The signature data is not valid' },
        409: { content: { 'application/json': { schema: z.object({
            success: z.literal(false).describe('Always false on an error.'),
            error: z.object({ code: z.string().describe('Stable error code.'), message: z.string().describe('Human-readable description of the error.') }).describe('Error detail.'),
        }) } }, description: 'No agreement template is configured' },
    },
    operationId: 'signInspectionAgreementInPerson', summary: 'Record an in-person agreement signature',
    description: 'Records a signature drawn on the inspector device for the inspection agreement, on the signing envelope so it carries the content snapshot, the audit chain and a receipt. The JSON body is {signatureBase64, signerId?, onBehalfOf?, onBehalfDisclaimer?}: signatureBase64 is the signature image as a data URL or raw base64, signerId defaults to the first signer who has not finished, and onBehalfOf and onBehalfDisclaimer name the party an authorized agent signs for. A body that is not valid, or a drawing that is not valid base64 image data, answers 400. A signer who declined, or whose envelope has expired, answers 409, and so does a signer whose signature is still being recorded by another request (try again in a moment; nothing is written). Signing again once that signing was confirmed answers 200 with alreadySigned; if an earlier attempt stopped before the envelope was rolled forward, the repeat completes it, once. Owner, manager or inspector only, and you must be on this inspection or hold the scheduleOthers permission; otherwise 403.',
}, { scopes: [], tier: 'excluded' }));

const agreementSignRoutes = createApiRouter();

agreementSignRoutes.openapi(signInspectionRoute, async (c) => {
        const { id } = c.req.valid('param');
        const tenantId = c.get('tenantId');
        const db = getDrizzle(c);
        const svc = c.var.services.agreement;

        // Verify inspection exists
        const inspection = await db.select({ id: inspectionTable.id }).from(inspectionTable)
            .where(and(eq(inspectionTable.id, id), eq(inspectionTable.tenantId, tenantId))).get();
        if (!inspection) throw Errors.NotFound('Inspection not found');

        const raw = await c.req.json();
        const parsed = z.object({
            signatureBase64: DrawingSchema.describe('Base64-encoded signature image (data URL or raw base64) drawn by the signer on-site.'),
            signerId: z.string().max(100).optional().describe('Target signer within the envelope; defaults to the first non-terminal signer.'),
            onBehalfOf: z.string().max(200).optional().describe('Name of the party an authorized agent signs for.'),
            onBehalfDisclaimer: z.string().max(2000).optional().describe('Disclaimer the authorized agent attests to when signing on behalf of another.'),
        }).safeParse(raw);
        if (!parsed.success) return c.json({ success: false, error: { message: 'Invalid signature data', code: 'validation_error' } }, 400);
        const body = parsed.data;

        // Idempotency at the inspection level: if a signed envelope already
        // exists for this inspection, short-circuit (don't spin a fresh envelope).
        // Preserves the old `{ alreadySigned: true }` contract.
        const alreadySignedEnv = await db.select({ id: agreementRequests.id, status: agreementRequests.status })
            .from(agreementRequests)
            .where(and(
                eq(agreementRequests.inspectionId, id),
                eq(agreementRequests.tenantId, tenantId),
                eq(agreementRequests.status, 'signed'),
            )).limit(1).get();
        if (alreadySignedEnv) {
            return c.json({ success: true, data: { signed: true as const, alreadySigned: true as const, envelopeStatus: 'signed' } }, 200);
        }

        // Track I-a — on-site signing rides the envelope so every signature carries
        // a snapshot + audit chain + receipt. An envelope requires a template; the
        // old flow recorded signatures against nothing (the legal hole we close).
        let env: Awaited<ReturnType<typeof svc.findOrCreate>>;
        try {
            env = await svc.findOrCreate(tenantId, id);
        } catch (e) {
            if (e instanceof Error && /No agreement template configured/.test(e.message)) {
                return c.json({ success: false, error: { code: 'no_agreement_template', message: 'Create an agreement template before collecting signatures' } }, 409);
            }
            throw e;
        }

        // By id alone, and provably safe: `env.requestId` is the primary key
        // `findOrCreate(tenantId, id)` just returned, so the tenant filter was
        // applied by the call that produced it. The tenant-scoping gate lists
        // this exact case ("pk from prior scoped fetch") and the baseline entry
        // moved with the file rather than being granted afresh.
        const envelope = await db.select().from(agreementRequests)
            .where(and(eq(agreementRequests.id, env.requestId), eq(agreementRequests.tenantId, tenantId))).get();
        if (!envelope) throw Errors.NotFound('Agreement request not found');

        const signers = await db.select().from(agreementSigners)
            .where(eq(agreementSigners.requestId, env.requestId))
            .orderBy(asc(agreementSigners.createdAt)).all();

        // Pick the target signer: explicit signerId, else first non-terminal.
        let signer;
        if (body.signerId) {
            signer = signers.find((s) => s.id === body.signerId);
            if (!signer) throw Errors.NotFound('Signer not found');
        } else {
            signer = signers.find((s) => !['signed', 'signing', 'declined', 'expired'].includes(s.status));
            if (!signer) {
                // Every signer is terminal — nothing left to sign.
                throw Errors.Conflict('Agreement is no longer signable');
            }
        }

        // Idempotent — an already-signed signer short-circuits without re-firing effects.
        if (signer.status === 'signed') {
            await resumeConfirmedSigning(c, svc, signer, envelope);
            return c.json({ success: true, data: { signed: true as const, alreadySigned: true as const, signerId: signer.id, envelopeStatus: envelope.status } }, 200);
        }

        // Terminal-state guard: declined / expired signers must never reach the audit append.
        if (signer.status === 'declined' || signer.status === 'expired') {
            throw Errors.Conflict('Agreement is no longer signable');
        }

        const plaintext = await svc.getSignerLink(tenantId, env.requestId, signer.id);

        const ip = c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for') || null;
        const ua = (c.req.header('user-agent') || '').slice(0, 200) || null;
        const country = c.req.header('cf-ipcountry') || null;
        const tsMs = Date.now();

        // The hash of the drawing the audit row names (the full image is stored on the signer row).
        const sigHash = await drawingHash(body.signatureBase64);
        // The state is decided FIRST, by one conditional update (see claimSignedBySigner), so a lost race writes nothing; the attested
        // presentation and the signature are appended after it, in that order.
        const claim = await svc.claimSignedBySigner(plaintext, body.signatureBase64, {
            signedAtMs: tsMs,
            channel: 'in_person',
            ipAddress: ip,
            userAgent: ua,
            onBehalfOf: body.onBehalfOf ?? null,
            onBehalfDisclaimer: body.onBehalfDisclaimer ?? null,
            // NULL: this is the on-site API surface. `GET /:id/agreement` hands
            // the caller the agreement text and the caller draws its own screen,
            // so we cannot know whether the signer saw the language disclosure.
            // A version here would assert something the platform does not know.
            languageDisclosureVersion: null,
        });
        if (claim.kind === 'already_signed') {
            await resumeConfirmedSigning(c, svc, claim.signer, claim.envelope);
            return c.json({ success: true, data: { signed: true as const, alreadySigned: true as const, signerId: signer.id, envelopeStatus: envelope.status } }, 200);
        }

        // THE PRESENTATION, on the in-person path, and it is a different FACT
        // from the remote one rather than the same fact recorded elsewhere.
        //
        // The chain must show the signer was presented
        // this content before a signature is recorded. Remotely that is observed:
        // the signer's own browser fetches the agreement and the fetch is
        // appended. In person there is no such fetch — the inspector is holding
        // the device and the content is already on screen — so requiring one
        // would refuse a signature for the absence of an event that cannot
        // happen, and omitting it would leave the chain silent about the step.
        //
        // What is recorded instead is what actually occurred: an AUTHENTICATED
        // STAFF MEMBER ATTESTS they presented this content, at this hash, on this
        // device. `presentedBy` and the in_person channel make it distinguishable
        // from a remote presentation forever — nobody reading this chain can
        // mistake an attestation for an observation.
        try {
            await c.var.services.auditLog.append(envelope.tenantId, envelope.id, 'signer.presented', {
                envelopeId: envelope.id,
                signerId: signer.id,
                signerEmail: signer.email,
                contentHash: envelope.contentHash ?? null,
                presentedAt: tsMs,
                channel: 'in_person',
                presentedBy: (c.get('user') as { sub?: string } | undefined)?.sub ?? null,
                attested: true,
            }, { dedupe: { signerId: signer.id, match: { contentHash: envelope.contentHash ?? null }, windowMs: PRESENTATION_DEDUPE_WINDOW_MS } });
        } catch (e) {
            logger.warn('audit.append.signer-presented.failed', { requestId: envelope.id, signerId: signer.id, error: errorSummary(e) });
        }
        try {
            await c.var.services.auditLog.append(envelope.tenantId, envelope.id, 'signer.signed', {
                envelopeId: envelope.id,
                signerId: signer.id,
                signerEmail: signer.email,
                signerRole: signer.role,
                channel: 'in_person',
                contentHash: envelope.contentHash ?? null,
                onBehalfOf: body.onBehalfOf ?? null,
                country,
                ip,
                signatureImageHash: sigHash,
                tsMs,
                ua,
            }, sigHash ? { dedupe: { signerId: signer.id, match: { signatureImageHash: sigHash, tsMs } } } : {});
        } catch (e) {
            await refuseUnrecordedSignature(claim, { tenantId: envelope.tenantId, requestId: envelope.id, signerId: signer.id }, e);
        }

        await claim.confirm();
        const result = await svc.finishSignedBySigner(claim.signer, claim.envelope, tsMs);

        // Spec 2A — per-signer automation event (fires on EVERY sign).
        if (result.inspectionId) {
            fireAndForget(c, c.var.services.automation.trigger({
                tenantId: result.tenantId,
                inspectionId: result.inspectionId,
                triggerEvent: 'agreement.signer_signed',
                companyName: await resolveAutomationCompanyName(getDrizzle(c), result.tenantId),
            }), 'automation trigger', { event: 'agreement.signer_signed', tenantId: result.tenantId });
        }

        // Envelope completion side-effects fire EXACTLY ONCE.
        if (result.envelopeCompletedNow) {
            await runEnvelopeCompletionPipeline(c, {
                requestId: result.requestId,
                tenantId: result.tenantId,
                inspectionId: result.inspectionId,
                clientEmail: envelope.clientEmail ?? null,
                clientName: envelope.clientName ?? null,
                agreementId: envelope.agreementId,
            });
        }

        // Per-signer in-person receipt — every signer gets a receipt at their own
        // email EXCEPT when this same sign completed the envelope and the signer
        // IS the envelope client (the completion pipeline already emailed them).
        const completedSelf = result.envelopeCompletedNow
            && !!envelope.clientEmail
            && signer.email.trim().toLowerCase() === envelope.clientEmail.trim().toLowerCase();
        if (!completedSelf) {
            await runSignerReceiptEffects(c, {
                signerEmail: signer.email,
                signerName: signer.name,
                inspectionId: result.inspectionId,
                requestId: result.requestId,
                tenantId: result.tenantId,
            });
        }

        return c.json({ success: true, data: { signed: true as const, signerId: signer.id, envelopeStatus: result.envelopeStatus } }, 200);
    });

export const agreementSignRouteConfigs = [signInspectionRoute] as const;

export default agreementSignRoutes;
