// Public token-gated agreement READ handlers (GET agreement + GET checkout).
// Registered on the router built in ./agreement.ts; split out so agreement.ts
// stays under its size cap. Handler bodies are byte-identical to the original.
import type { OpenAPIHono } from '@hono/zod-openapi';
import type { HonoConfig } from '../../types/hono';
import { eq, and, desc } from 'drizzle-orm';
import { agreements, tenantConfigs, invoices, inspections } from '../../lib/db/schema';
import { Errors } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { PRESENTATION_DEDUPE_WINDOW_MS } from '../../lib/esign/signer-presentations';
import { publicSignerStatus, errorSummary } from '../../lib/esign/claim-failure';
import { getDrizzle } from '../../lib/route-helpers';
import { getOutstandingCents } from '../../services/payment-ledger.service';
import {
    getAgreementByTokenRoute,
    getCheckoutByTokenRoute,
    type EnvelopeStatus,
    type SignerRole,
} from './agreement-routes';

/**
 * Register the two read routes on an already-created router and return the
 * chained router, so the returned type carries the registered schema (the
 * legacy-mount type test pins `typeof agreementRoutes` to the chain).
 */
export function registerAgreementReadRoutes(router: OpenAPIHono<HonoConfig>) {
    return router.openapi(getAgreementByTokenRoute, async (c) => {
        const { token } = c.req.valid('param');
        const svc = c.var.services.agreement;

        // Track I-a — resolve the presented token to a SIGNER (signer token first,
        // legacy envelope-token fallback w/ lazy upgrade). 404 on miss.
        const resolved = await svc.getSignerByPresentedToken(token);
        if (!resolved) throw Errors.NotFound('Signing request not found');
        const { signer, envelope } = resolved;

        // Mark this signer viewed (idempotent; rolls the envelope aggregate forward).
        await svc.markViewedBySigner(token);

        // Serve the pinned content SNAPSHOT — never the live template.
        const snapshot = await svc.getSnapshotForRequest(envelope);

        // THE PRESENTATION, on the audit chain. Intent must
        // come from a recorded act, not be inferred from a signature image
        // existing — and step one of that chain, "the signer was presented
        // agreement X at hash Y", was recorded nowhere. `request.viewed` had been
        // declared in the event enum for months with ZERO writers; the status
        // flag `markViewedBySigner` sets is not a chained tamper-evident fact and
        // carries no hash.
        //
        // Appended AFTER the snapshot resolves, because the hash is the point: on
        // a first view of an unpinned envelope `getSnapshotForRequest` is what
        // pins it, so reading the hash beforehand would record null for the one
        // case that matters.
        //
        // Best-effort, like every other append on this path: a signer must not be
        // unable to READ their agreement because an audit row failed. The
        // consequence of a lost row is that the signature is later refused for a
        // missing presentation, which is the safe direction.
        try {
            await c.var.services.auditLog.append(envelope.tenantId, envelope.id, 'signer.presented', {
                envelopeId: envelope.id,
                signerId: signer.id,
                signerEmail: signer.email,
                contentHash: snapshot.hash,
                presentedAt: Date.now(),
            }, { dedupe: { signerId: signer.id, match: { contentHash: snapshot.hash }, windowMs: PRESENTATION_DEDUPE_WINDOW_MS } });
        } catch (err) {
            logger.error('agreement presentation audit append failed',
                { envelopeId: envelope.id, signerId: signer.id, error: errorSummary(err) });
        }

        // Agreement name comes from the template row (display only, not content).
        const agreementRow = await getDrizzle(c).select({ name: agreements.name })
            .from(agreements).where(and(eq(agreements.id, envelope.agreementId), eq(agreements.tenantId, envelope.tenantId))).get();

        // Signature progress across the whole envelope.
        const signers = await svc.listSigners(envelope.tenantId, envelope.id);
        const signedCount = signers.filter((s) => s.status === 'signed').length;

        return c.json({
            success: true as const,
            data: {
                status: envelope.status as EnvelopeStatus,
                envelopeId: envelope.id, // projection-allow: the envelope id: the signer reached this page with the signer token, which is the capability
                clientName: envelope.clientName ?? null,
                agreementName: agreementRow?.name ?? 'Agreement', // projection-allow: the agreement name the signer is asked to sign, shown on the signing page
                agreementContent: snapshot.content, // projection-allow: the agreement text the signer is asked to sign: the signer token is the capability and the signing page shows the text by design
                signer: {
                    name: signer.name,
                    role: signer.role as SignerRole,
                    // Re-read this signer's status post-view (markViewedBySigner may
                    // have flipped it from sent → viewed).
                    status: publicSignerStatus(signers.find((s) => s.id === signer.id)?.status ?? signer.status), // projection-allow: the signer's own signing status, one of the envelope status strings
                },
                progress: { signed: signedCount, total: signers.length },
                completionPolicy: envelope.completionPolicy as 'all' | 'one', // projection-allow: the completion policy, either all or one
            },
        }, 200);
    }).openapi(getCheckoutByTokenRoute, async (c) => {
        const { token } = c.req.valid('param');
        const svc = c.var.services.agreement;

        // Track I-a Task 7 — resolve the presented SIGNER token to its envelope.
        // 404 on miss (same posture as the agreement public routes).
        const resolved = await svc.getSignerByPresentedToken(token);
        if (!resolved) throw Errors.NotFound('Checkout not found');
        const { signer, envelope } = resolved;

        // Checkout is always inspection-bound (sign + pay); an envelope without
        // an inspection has no payment context to combine, so treat as not found.
        if (!envelope.inspectionId) throw Errors.NotFound('Checkout not found');

        // Mark this signer viewed (idempotent; rolls the envelope aggregate
        // forward) — same as the standalone sign page, since opening checkout
        // IS viewing the agreement.
        await svc.markViewedBySigner(token);

        const db = getDrizzle(c);

        // Pinned snapshot — never the live template.
        const snapshot = await svc.getSnapshotForRequest(envelope);

        // Agreement display name (display only, not content).
        const agreementRow = await db.select({ name: agreements.name })
            .from(agreements).where(and(eq(agreements.id, envelope.agreementId), eq(agreements.tenantId, envelope.tenantId))).get();

        // Envelope progress across all signers.
        const signers = await svc.listSigners(envelope.tenantId, envelope.id);
        const signedCount = signers.filter((s) => s.status === 'signed').length;

        // Inspection + latest invoice + branding — mirrors getReportGate's
        // tenant-scoped access pattern. All reads scope on the envelope tenant.
        const tenantId = envelope.tenantId;
        const inspectionId = envelope.inspectionId;

        const inspectionRow = await db.select({
            id: inspections.id,
            propertyAddress: inspections.propertyAddress,
            paymentRequired: inspections.paymentRequired,
            paymentStatus: inspections.paymentStatus,
        }).from(inspections)
            .where(and(eq(inspections.id, inspectionId), eq(inspections.tenantId, tenantId)))
            .get();
        // Tenant-scoped read came back empty (deleted or cross-tenant) → not found.
        if (!inspectionRow) throw Errors.NotFound('Checkout not found');

        const invoiceRow = await db.select({
            id: invoices.id,
            amountCents: invoices.amountCents,
            // Explicit projection: the `partial` status derived below carries no
            // figure unless this column is named here.
            amountPaidCents: invoices.amountPaidCents,
            currency: invoices.currency,
            paidAt: invoices.paidAt,
            partialPaidAt: invoices.partialPaidAt,
        }).from(invoices)
            .where(and(eq(invoices.tenantId, tenantId), eq(invoices.inspectionId, inspectionId)))
            .orderBy(desc(invoices.createdAt))
            .limit(1)
            .get();

        const branding = await db.select({ companyName: tenantConfigs.companyName, primaryColor: tenantConfigs.primaryColor })
            .from(tenantConfigs).where(eq(tenantConfigs.tenantId, tenantId)).get();

        const invoiceStatus = invoiceRow
            ? (invoiceRow.paidAt ? 'paid' : invoiceRow.partialPaidAt ? 'partial' : 'unpaid')
            : null;

        // IA-44 — hand the signer the per-inspection PORTAL token for their OWN
        // email, so the completed checkout can bounce them into the client Hub
        // (app/lib/portal-exchange.ts needs a portal token; checkout only ever
        // held a signer token). This lives INSIDE the endpoint that already
        // verified the signer — an independently-callable exchange route would
        // be an unauthenticated token vending machine.
        //
        // Only client / co_client signers: those are the roles the Hub session
        // and the client-actor gate (server/lib/portal-client-actor.ts) accept.
        // An agent signer has no client hub, so minting one would be a grant
        // they must not have. Issuance is idempotent per (inspection, recipient),
        // so reloading checkout never rotates a link already sent by email.
        let portalToken: string | null = null;
        if (signer.role === 'client' || signer.role === 'co_client') {
            try {
                portalToken = await c.var.services.portalAccess.issueToken({
                    tenantId, inspectionId, recipientEmail: signer.email, role: signer.role,
                });
            } catch (e) {
                // Never let a token-issuance problem block signing or paying —
                // the page degrades to "no hub hand-off", not to a dead end.
                logger.warn('checkout.portal-token.issue.failed', {
                    requestId: envelope.id, signerId: signer.id, error: errorSummary(e),
                });
            }
        }

        return c.json({
            success: true as const,
            data: {
                signer: {
                    name: signer.name,
                    role: signer.role as SignerRole,
                    status: publicSignerStatus(signers.find((s) => s.id === signer.id)?.status ?? signer.status), // projection-allow: the signer's own signing status, one of the envelope status strings
                },
                agreement: {
                    name: agreementRow?.name ?? 'Agreement',
                    content: snapshot.content,
                    contentHash: snapshot.hash, // projection-allow: the hash of the agreement text the signer signed, shown on the signing confirmation
                },
                envelope: {
                    status: envelope.status as EnvelopeStatus,
                    completionPolicy: envelope.completionPolicy as 'all' | 'one', // projection-allow: the completion policy, either all or one
                    progress: { signed: signedCount, total: signers.length },
                },
                invoice: invoiceRow && invoiceStatus // projection-allow: a literal of the invoice id, amounts, currency and status written on the next line, or null
                    ? { id: invoiceRow.id, amountCents: invoiceRow.amountCents, amountPaidCents: invoiceRow.amountPaidCents ?? null, balanceDueCents: await getOutstandingCents(db, tenantId, invoiceRow), currency: invoiceRow.currency, status: invoiceStatus }
                    : null,
                payment: {
                    required: inspectionRow.paymentRequired === true,
                    paid: inspectionRow.paymentStatus === 'paid',
                },
                inspection: {
                    id: inspectionRow.id,
                    propertyAddress: inspectionRow.propertyAddress ?? null,
                },
                branding: {
                    companyName: branding?.companyName ?? 'OpenInspection',
                    primaryColor: branding?.primaryColor ?? null,
                },
                portalToken, // projection-allow: the portal link token (string or null): minted only for client and co-client signers, null for an agent signer, and returned to that signer
            },
        }, 200);
    });
}
