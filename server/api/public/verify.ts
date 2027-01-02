import { checkRateLimit } from '../../lib/rate-limit';
import { createRoute, z } from '@hono/zod-openapi';
import { eq, and } from 'drizzle-orm';
import { agreementRequests, inspections, reportVersions } from '../../lib/db/schema';
import { createApiRouter } from '../../lib/openapi-router';
import { withMcpMetadata } from '../../lib/route-metadata-standards';
import { createApiResponseSchema } from '../../lib/validations/shared.schema';
import { loadVerifyData, loadReportVerifyData } from '../../lib/verify-data';
import { signaturesRecordCurrentDisclosure } from '../../lib/legal/agreement-language-disclosure';
import { buildRenderReportUrl } from '../../lib/public-urls';
import { getBookingHost, resolveTenantSlug } from '../../lib/url';
import { isReportPublished } from '../../../packages/domain/src/status/report-status';
import { getDrizzle } from '../../lib/route-helpers';
import { verifyArchivedEnvelope } from '../../services/data-package/archived-evidence.service';
import { resolveTurnstileSiteKey } from '../../lib/middleware/bot-protection';

// Public e-sign verifier (Spec 5H P2, court-friendly). Reuses the raw siblings'
// loadVerifyData; this is the base JSON route the verify page consumes.
const VerifySignerSchema = z.object({
    name: z.string(),
    role: z.string(),
    status: z.string(),
    signedAt: z.string().nullable(),
    channel: z.string().nullable(),
});

const VerifyResponseSchema = z.object({
    envelopeId: z.string(),
    documentTitle: z.string().nullable(),
    clientName: z.string().nullable(),
    chainValid: z.boolean(),
    chainReason: z.string().nullable(),
    keyFingerprint: z.string().nullable(),
    keyAlgorithm: z.string(),
    eventCount: z.number(),
    // Track I-a — the pinned content snapshot ("what was signed") + its hash, and
    // the per-signer roster (no emails — privacy). Snapshot is null on
    // pre-feature envelopes signed before snapshots were introduced.
    contentSnapshot: z.string().nullable(),
    contentHash: z.string().nullable(),
    signers: z.array(VerifySignerSchema),
    // True only when EVERY signature here recorded the language-disclosure
    // version that is live right now, so the page may show that copy as part of
    // what these people were shown. Decided server-side and shipped as a boolean
    // rather than the raw versions: the rule is about the record's ability to
    // support a claim, and a public page must not be the place it is re-derived.
    languageDisclosureCurrent: z.boolean(),
    // The public site key of the bot challenge the signed export request carries; null where the deployment does not challenge.
    turnstileSiteKey: z.string().nullable().describe('Site key of the bot challenge on the export request, or null where there is none.'),
});

const verifyRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/verify/{envelopeId}',
    tags: ['public'],
    summary: 'Public e-signature verification (court-friendly)',
    request: { params: z.object({ envelopeId: z.string().describe('Signature envelope identifier to verify') }) },
    responses: {
        200: { content: { 'application/json': { schema: createApiResponseSchema(VerifyResponseSchema) } }, description: 'Verification result' },
        404: { description: 'Envelope not found' },
    },
    operationId: 'getPublicVerify',
    description: 'Public, no-login signature-chain verification for a signed agreement envelope. Returns chain validity + key fingerprint for independent verification.',
}, { scopes: [], tier: 'extended' }));

// #120 — public report-version verifier (court-friendly). Recomputes the
// content hash, verifies the Ed25519 signature, and checks the prev_hash chain.
// Mirrors the e-sign verifier above; exposes no PII beyond a masked address.
const reportVerifyRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/verify/report/{token}',
    tags: ['public'],
    summary: 'Public report-version verification (court-friendly)',
    request: { params: z.object({ token: z.string().describe('report_versions verification token') }) },
    responses: {
        200: { content: { 'application/json': { schema: createApiResponseSchema(z.object({
            versionNumber: z.number(), isAmendment: z.boolean(), publishedAt: z.number(),
            contentHash: z.string().nullable(), keyFingerprint: z.string().nullable(),
            keyAlgorithm: z.string(), legacy: z.boolean(),
            hashValid: z.boolean(), signatureValid: z.boolean(), chainValid: z.boolean(),
            // True when the key this version names is not on file, so the
            // signature could not be checked either way. Separate from
            // `signatureValid: false`, which asserts a check that RAN and failed
            // — a distinction the reader is entitled to.
            keyMissing: z.boolean(),
            propertyAddressMasked: z.string(),
            notPublished: z.boolean(),
            // #270 — lets the verifier page resolve the tenant brand and render
            // the published-on date in the company's own date shape and
            // language. Empty string when the tenant cannot be resolved.
            tenantSlug: z.string(),
        })) } }, description: 'Verification result' },
        404: { description: 'Token not found' },
    },
    operationId: 'getPublicReportVerify',
    description: 'Public, no-login verification of a published report version: recomputes the content hash, verifies the Ed25519 signature, and checks the prev_hash chain.',
}, { scopes: [], tier: 'extended' }));

// #layer2 — frozen per-version PDF download for the public verifier page.
// Token resolves to a report_versions row → frozen archived PDF keyed by
// (inspectionId, type='full', versionNumber). If the frozen PDF hasn't been
// rendered yet (e.g. publish predated the pipeline), it renders once on-demand
// and stores it with versionNumber so subsequent hits are instant.
const reportVerifyPdfRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/verify/report/{token}/pdf',
    tags: ['public'],
    summary: 'Download the frozen archived PDF for a verified report version',
    request: { params: z.object({ token: z.string().describe('report_versions verification token') }) },
    responses: {
        200: { content: { 'application/pdf': { schema: z.any().describe('Frozen archived PDF bytes') } }, description: 'Archived PDF' },
        404: { description: 'Token invalid or PDF not available' },
        503: { description: 'PDF rendering not configured on this deployment' },
    },
    operationId: 'getPublicReportVerifyPdf',
    description: 'Public, no-login download of the immutable archived PDF for a specific published report version. Identified by the report_versions verification token (same token as the verifier page). Rendered once on-demand and cached forever by version number.',
}, { scopes: [], tier: 'extended' }));

// Resolves the verification token printed on a signed document to its envelope id, so the verifier page can
// then read `/verify/{envelopeId}`. Public and unauthenticated: the token is the credential.
const verifyByTokenRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/verify-by-token/{token}',
    tags: ['public'],
    summary: 'Resolve a verification token to an envelope',
    request: { params: z.object({ token: z.string().describe('Verification token printed on the signed agreement document.') }) },
    responses: {
        200: {
            content: { 'application/json': { schema: z.object({
                success: z.literal(true).describe('Always true on success.'),
                data: z.object({ envelopeId: z.string().describe('Id of the signature envelope the token belongs to.') }).describe('The resolved envelope.'),
            }) } },
            description: 'Envelope id',
        },
        404: {
            content: { 'application/json': { schema: z.object({
                success: z.literal(false).describe('Always false on an error.'),
                error: z.object({
                    message: z.string().describe('Human-readable description of the error.'),
                    code: z.string().describe('Stable machine-readable error code.'),
                }).describe('Error detail.'),
            }) } },
            description: 'No envelope has this token',
        },
    },
    operationId: 'getPublicVerifyByToken',
    description: 'Public, no-login lookup that turns the verification token printed on a signed agreement into the signature envelope id, which the public verification route then reads. Answers 404 when no envelope carries the token.',
}, { scopes: [], tier: 'excluded' }));

const app = createApiRouter();
app.openapi(verifyRoute, async (c) => {
    const { envelopeId } = c.req.valid('param');
    // Each call re-verifies the whole chain, so an anonymous caller is counted per network (the key and document links are, too).
    await checkRateLimit(c, 'verify-public');
    const data = await loadVerifyData(c, envelopeId);
    if (!data) {
        // J5 — a restored envelope has no live agreement/esign/key rows. Its
        // evidence is a byte-identical archive; verify the chain from there
        // rather than answering 404. Fields the archive does not carry (name,
        // snapshot, signer roster) stay null — never fabricated.
        const archived = await verifyArchivedEnvelope(getDrizzle(c), c.env.PHOTOS, c.get('tenantId') || null, envelopeId);
        if (!archived) return c.json({ success: false as const, error: { code: 'NOT_FOUND', message: 'Envelope not found' } }, 404);
        return c.json({
            success: true as const,
            data: {
                envelopeId, // projection-allow: the envelope id the public verifier was asked about, echoed back
                documentTitle: null,
                clientName: null,
                chainValid: archived.verdict.problems.length === 0,
                chainReason: archived.verdict.problems[0]?.reason ?? null, // projection-allow: one of the chain verifier's fixed reason codes
                keyFingerprint: archived.verdict.fingerprintsUsed[0] ?? null, // projection-allow: the archived key fingerprint, public by design
                keyAlgorithm: 'Ed25519',
                eventCount: archived.events, // projection-allow: count of verified events in this envelope's archived chain
                contentSnapshot: null,
                contentHash: null,
                signers: [],
                languageDisclosureCurrent: false,
                turnstileSiteKey: resolveTurnstileSiteKey(c.env), // projection-allow: the public widget site key the verifier page needs
            },
        }, 200);
    }
    return c.json({
        success: true as const,
        data: {
            envelopeId, // projection-allow: the envelope id the public verifier was asked about, echoed back
            documentTitle: data.agreement?.name ?? null, // projection-allow: the agreement name shown on the public verifier page
            clientName: data.reqRow.clientName, // projection-allow: the client name on the envelope: the verifier link (the envelope id) is the capability and the verifier page shows the name by design
            // This verification route and the signer roster below carry no email. The signed export (which does record the emails given
            // at signing) is a separate route, released after a knowledge check; see ./verify-export.
            chainValid: data.verify.valid, // projection-allow: a boolean: whether the signed audit chain verifies
            chainReason: data.verify.valid ? null : (data.verify.reason as string), // projection-allow: one of six codes (not_found, chain, hash, key_mismatch, signature, no_key) or null
            keyFingerprint: data.pubKey?.fingerprint ?? null, // projection-allow: the public signing key fingerprint, public by design (anyone verifies a signature with it)
            keyAlgorithm: 'Ed25519',
            eventCount: data.auditRows.length,
            contentSnapshot: data.reqRow.contentSnapshot ?? null, // projection-allow: the signed agreement text: the verifier link (the envelope id) is the capability and the verifier page shows the text by design
            contentHash: data.reqRow.contentHash ?? null, // projection-allow: the hash of the signed text, the value the verifier page compares
            // projection-allow: the public roster by design: name, role, status, signing time and channel of each signer (never an email address)
            signers: data.signers.map((s) => ({
                name: s.name,
                role: s.role,
                // A signature still being recorded is not a signature: the roster shows it as viewed, with no signing time.
                status: s.status === 'signing' ? 'viewed' : s.status,
                signedAt: s.signedAt && s.status !== 'signing' ? new Date(s.signedAt).toISOString() : null,
                channel: s.channel ?? null,
            })),
            // SIGNED signers only. A pending signer has been shown nothing
            // and recorded nothing; counting it would suppress the notice on
            // a document whose actual signatories all saw it.
            languageDisclosureCurrent: signaturesRecordCurrentDisclosure( // projection-allow: a boolean: whether the signatures record the current disclosure
                data.signers.filter((s) => s.status === 'signed')
                    .map((s) => s.languageDisclosureVersion),
            ),
            turnstileSiteKey: resolveTurnstileSiteKey(c.env), // projection-allow: the public widget site key the verifier page needs to render the bot check of the export request
        },
    }, 200);
});
app.openapi(reportVerifyRoute, async (c) => {
    const { token } = c.req.valid('param');
    const data = await loadReportVerifyData(c, token);
    if (!data) return c.json({ success: false as const, error: { code: 'NOT_FOUND', message: 'Token not found' } }, 404);
    const proof = data.verify;
    return c.json({ success: true as const, data: {
        versionNumber: proof.versionNumber,
        isAmendment:   proof.isAmendment,
        publishedAt:   proof.publishedAt,
        contentHash:   proof.contentHash,
        keyFingerprint: proof.keyFingerprint,
        keyAlgorithm:  'Ed25519',
        legacy:        proof.legacy,
        hashValid:     proof.hashValid,
        signatureValid: proof.signatureValid,
        keyMissing:    proof.keyMissing,
        chainValid:    proof.chainValid,
        propertyAddressMasked: data.propertyAddressMasked,
        notPublished: data.notPublished,
        tenantSlug: data.tenantSlug,
    } }, 200);
});
app.openapi(reportVerifyPdfRoute, async (c) => {
    const { token } = c.req.valid('param');
    // Resolve token → report_versions row to get tenantId + versionNumber.
    // loadReportVerifyData only returns inspectionId from verifyByToken, so
    // we query the row directly for the tenantId we need.
    const db = getDrizzle(c);
    const versionRow = await db.select({
        tenantId:      reportVersions.tenantId,
        inspectionId:  reportVersions.inspectionId,
        versionNumber: reportVersions.versionNumber,
        contentHash:   reportVersions.contentHash,
    }).from(reportVersions).where(eq(reportVersions.verificationToken, token)).get();
    if (!versionRow) return c.notFound();

    const { tenantId, inspectionId, versionNumber, contentHash } = versionRow;

    // Publish gate: the frozen archived PDF is a public client artifact — refuse
    // while the report is not currently published (re-publishing restores it).
    //
    // ⚠️ DELIBERATELY NOT the agreement/payment release gate, which the other
    // public report paths do enforce (see publicReportAccessAllowed). This
    // endpoint is reached with a per-version VERIFICATION token, and that
    // token is carried by the document itself — so anyone holding one already
    // holds the report, and refusing them protects nothing while breaking the
    // thing the page exists for: a third party checking that a document they
    // were handed is authentic. If a verification token ever starts being
    // distributed to someone who has NOT been given the report, this becomes
    // a hole and the gate belongs here too.
    const inspRow = await db.select({ reportStatus: inspections.reportStatus })
      .from(inspections)
      .where(and(eq(inspections.id, inspectionId), eq(inspections.tenantId, tenantId)))
      .get();
    if (!isReportPublished(inspRow?.reportStatus)) {
      return c.json({ success: false as const, error: { code: 'NOT_PUBLISHED', message: 'This report is not published.' } }, 403);
    }

    if (!c.env.BROWSER || !c.env.PHOTOS) {
        return c.json({ success: false as const, error: { code: 'PDF_UNAVAILABLE', message: 'PDF rendering is not configured on this deployment.' } }, 503);
    }

    // Check if we already have a frozen PDF for this exact version.
    // getOrRender will return cached row on content-hash hit; on miss it
    // renders once and stores with versionNumber so subsequent hits are instant.
    const tenantSlug = await resolveTenantSlug(c, tenantId);
    // The version travels into the render so the frozen PDF renders what
    // that version FROZE. Before this the URL named no version, so the
    // "frozen" artifact was whatever the live page said the first time
    // somebody asked for it — which may be long after publication. The
    // freezing was a caching side effect, not a property of the document.
    const reportUrl = await buildRenderReportUrl(getBookingHost(c), tenantSlug, inspectionId, c.env.JWT_SECRET, versionNumber);

    // Use contentHash from the snapshot row if available; fall back to live hash
    // so even legacy rows (no contentHash) get a rendered PDF.
    const hash = contentHash ?? await c.var.services.inspection.getReportContentHash(inspectionId, tenantId, undefined, null, versionNumber);
    const footer = await c.var.services.inspection.getReportPdfFooterContext(inspectionId, tenantId);

    const record = await c.var.services.reportPdf.getOrRender(inspectionId, tenantId, 'full', {
        reportUrl,
        contentHash: hash,
        versionNumber,
        footer,
    });
    const obj = await c.var.services.reportPdf.streamPdf(record);
    if (!obj) return c.notFound();

    return new Response(obj.body, { status: 200, headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="report-v${versionNumber}.pdf"`,
        'Cache-Control': 'public, max-age=31536000, immutable',
    } });
});
app.openapi(verifyByTokenRoute, async (c) => {
    const { token } = c.req.valid('param');
    const row = await getDrizzle(c).select({ id: agreementRequests.id })
        .from(agreementRequests)
        .where(eq(agreementRequests.verificationToken, token))
        .get();
    if (!row) return c.json({ success: false as const, error: { message: 'Not found', code: 'NOT_FOUND' } }, 404);
    // projection-allow: the envelope id the verification token resolved to, which the verify page links to
    return c.json({ success: true as const, data: { envelopeId: row.id } }, 200);
});

/** Registration order. Drives the typed client; a test pins it to what `app` really registered. */
export const publicVerifyRouteConfigs = [
    verifyRoute,
    reportVerifyRoute,
    reportVerifyPdfRoute,
    verifyByTokenRoute,
] as const;

export default app;
