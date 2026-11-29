// Public token-gated agreement sub-router.
// Behavior-preserving extraction from bookings.ts — route definitions and
// handler bodies are byte-identical to the original (only their location
// changed). Covers GET /agreements/:token, GET /checkout/:token,
// POST /agreements/:token/sign, POST /agreements/:token/decline.
import { createApiRouter } from '../../lib/openapi-router';
import { Errors } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { drawingHash } from '../../lib/esign/drawing';
import { signingIntentProblem } from '../../lib/esign/signing-intent';
import { presentationRowsOf } from '../../lib/esign/signer-presentations';
import { refuseUnrecordedSignature, errorSummary, resumeConfirmedSigning } from '../../lib/esign/claim-failure';
import { runEnvelopeCompletionPipeline, runSignerReceiptEffects } from '../../lib/sign-effects';
import { getDrizzle } from '../../lib/route-helpers';
import { resolveAutomationCompanyName } from '../../services/automation/company-name';
import { AGREEMENT_LANGUAGE_DISCLOSURE } from '../../lib/legal/agreement-language-disclosure';

import { fireAndForget } from '../../lib/fire-and-forget';

import { getAgreementByTokenRoute, getCheckoutByTokenRoute, signAgreementRoute, declineAgreementRoute } from './agreement-routes';
import { registerAgreementReadRoutes } from './agreement-read';

const agreementRoutes = registerAgreementReadRoutes(createApiRouter())
    .openapi(signAgreementRoute, async (c) => {
        const { token } = c.req.valid('param');
        const { signatureBase64, onBehalfOf, onBehalfDisclaimer } = c.req.valid('json');
        const svc = c.var.services.agreement;

        // Track I-a — resolve the presented token to a SIGNER. 404 on miss.
        const resolved = await svc.getSignerByPresentedToken(token);
        if (!resolved) throw Errors.NotFound('Agreement request not found');
        const { signer, envelope } = resolved;

        // A signer who already signed gets the same answer again; one who declined or whose link ended cannot sign. Nothing is written for either.
        if (signer.status === 'signed') { await resumeConfirmedSigning(c, svc, signer, envelope); return c.json({ success: true as const }, 200); }
        if (signer.status === 'declined' || signer.status === 'expired') throw Errors.Conflict('Agreement is no longer signable');

        // INTENT MUST COME FROM AN ACT. It is never inferred back
        // from the fact that a signature image exists. So before recording one,
        // the chain has to show this signer was presented THIS document.
        //
        // Two distinct refusals, and they are recorded as different facts: no
        // presentation at all is a missing step, and a presentation of different
        // content is a document that changed under a signer. A missing HASH is
        // neither — an envelope predating content hashing has nothing to compare,
        // and refusing there would block a signature for a reason about our own
        // history rather than about the signer.
        const intentLogs = await presentationRowsOf(getDrizzle(c), envelope, signer.id);
        const intentProblem = signingIntentProblem({
            logs: intentLogs, signerId: signer.id, signedHash: envelope.contentHash ?? null,
        });
        if (intentProblem) {
            logger.error('signing refused — intent chain incomplete',
                { envelopeId: envelope.id, signerId: signer.id, reason: intentProblem });
            throw Errors.BadRequest(
                'This agreement has not been presented to you in a recorded step. '
                + 'Please reopen the signing link and try again.',
            );
        }

        const ip = c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for') || null;
        const ua = (c.req.header('user-agent') || '').slice(0, 200) || null;
        const country = c.req.header('cf-ipcountry') || null;
        const tsMs = Date.now();

        // The hash of the drawing the audit row names (the full image is stored on the signer row).
        const sigHash = await drawingHash(signatureBase64);
        // The state is decided FIRST (see claimSignedBySigner for the invariant and the one crash window); a request that lost writes nothing.
        const claim = await svc.claimSignedBySigner(token, signatureBase64, {
            signedAtMs: tsMs, channel: 'remote', ipAddress: ip, userAgent: ua,
            onBehalfOf: onBehalfOf ?? null, onBehalfDisclaimer: onBehalfDisclaimer ?? null,
            // Both surfaces this route serves render <AgreementLanguageDisclosure> (asserted by the containment spec).
            languageDisclosureVersion: AGREEMENT_LANGUAGE_DISCLOSURE.version,
        });
        if (claim.kind === 'already_signed') { await resumeConfirmedSigning(c, svc, claim.signer, claim.envelope); return c.json({ success: true as const }, 200); }
        try {
            await c.var.services.auditLog.append(envelope.tenantId, envelope.id, 'signer.signed', {
                envelopeId: envelope.id,
                signerId: signer.id,
                signerEmail: signer.email,
                signerRole: signer.role,
                channel: 'remote',
                contentHash: envelope.contentHash ?? null,
                onBehalfOf: onBehalfOf ?? null,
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

        // Spec 2A — per-signer automation event so per-tenant rules can react to
        // each individual signature (fires on EVERY sign, not just completion).
        if (result.inspectionId) {
            fireAndForget(c, c.var.services.automation.trigger({
                tenantId: result.tenantId,
                inspectionId: result.inspectionId,
                triggerEvent: 'agreement.signer_signed',
                companyName: await resolveAutomationCompanyName(getDrizzle(c), result.tenantId),
            }), 'automation trigger', { event: 'agreement.signer_signed', tenantId: result.tenantId });
        }

        // Envelope completion side-effects fire EXACTLY ONCE — gated on the
        // atomic single-fire flag from the service.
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

        // IA-46 — per-signer receipt at THIS signer's own email carrying the
        // tamper-evident /verify/:envelopeId link, mirroring the in-person route.
        // Without it a remote co-signer (or any non-client signer) walks away
        // with nothing: the completion pipeline emails only the envelope client.
        // Skip the duplicate only when this same signature completed the envelope
        // AND the signer IS the envelope client (already emailed above).
        const completedSelf = result.envelopeCompletedNow
            && !!envelope.clientEmail
            && signer.email.trim().toLowerCase() === envelope.clientEmail.trim().toLowerCase();
        if (!completedSelf) {
            await runSignerReceiptEffects(c, {
                signerEmail: signer.email,
                signerName: signer.name,
                inspectionId: result.inspectionId,
                requestId: result.requestId, tenantId: result.tenantId,
            });
        }

        return c.json({ success: true as const }, 200);
    })
    .openapi(declineAgreementRoute, async (c) => {
        const { token } = c.req.valid('param');
        const { reason } = c.req.valid('json');
        const svc = c.var.services.agreement;

        // Track I-a — resolve the presented token to a SIGNER. 404 on miss.
        const resolved = await svc.getSignerByPresentedToken(token);
        if (!resolved) throw Errors.NotFound('Agreement request not found');
        const { signer, envelope } = resolved;

        if (signer.status === 'declined') return c.json({ success: true as const }, 200);
        if (signer.status === 'signed' || signer.status === 'expired') throw Errors.Conflict('Agreement cannot be declined');

        const ip = c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for') || null;
        const ua = (c.req.header('user-agent') || '').slice(0, 200) || null;
        const country = c.req.header('cf-ipcountry') || null;

        // State first (one conditional update), then the event. A decline stores no signature, so a failed append is logged, not refused.
        const r = await svc.markDeclinedBySigner(token, reason);
        if (r.declinedNow) {
            try {
                await c.var.services.auditLog.append(envelope.tenantId, envelope.id, 'signer.declined', {
                    envelopeId: envelope.id,
                    signerId: signer.id,
                    signerEmail: signer.email,
                    reason: reason ?? null,
                    country,
                    ip,
                    tsMs: Date.now(),
                    ua,
                }, { dedupe: { signerId: signer.id } });
            } catch (e) {
                logger.error('audit.append.signer-declined.failed', { tenantId: envelope.tenantId, requestId: envelope.id, signerId: signer.id, error: errorSummary(e) });
            }
        }

        // Envelope-level automation fires ONLY when the WHOLE envelope declined.
        if (r.inspectionId && r.envelopeStatus === 'declined') {
            fireAndForget(c, c.var.services.automation.trigger({
                tenantId: r.tenantId,
                inspectionId: r.inspectionId,
                triggerEvent: 'agreement.declined',
                companyName: await resolveAutomationCompanyName(getDrizzle(c), r.tenantId),
                
            }), 'automation trigger', { event: 'agreement.declined', tenantId: r.tenantId });
        }

        return c.json({ success: true as const }, 200);
    });

/** Registration order. Drives the typed client via `mounted()` in ./bookings.ts; a test pins it to what `agreementRoutes` really registered. */
export const agreementRouteConfigs = [
    getAgreementByTokenRoute,
    getCheckoutByTokenRoute,
    signAgreementRoute,
    declineAgreementRoute,
] as const;

export default agreementRoutes;
