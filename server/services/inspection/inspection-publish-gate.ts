// Public report-gate payload for the inspection publish service. Split out of
// ./inspection-publish.service.ts at the 400-line ceiling: getReportGate lives
// here as getReportGateData; the service class delegates to it, passing its
// resolveReleaseGate as a callback so the gate still has a single authority.
// Behavior-preserving move: no logic changed, only the module boundary.
import { eq, and, desc } from 'drizzle-orm';
import type { drizzle } from 'drizzle-orm/d1';
import { inspections, users, tenantConfigs, invoices } from '../../lib/db/schema';
import { CredentialService } from '../credential.service';
import { resolveLocale } from '../../lib/locale';
import type { AgreementService } from '../agreement.service';

export type ReportGateResult = {
    reason: 'payment' | 'agreement';
    companyName: string;
    primaryColor: string | null;
    actionUrl: string;
    actionLabel: string;
    propertyAddress: string | null;
    inspectorName: string | null;
    inspectorEmail: string | null;
    inspectorPhone: string | null;
    inspectorLicense: string | null;
    scheduledDate: string | null;
    amountCents: number | null;
    currency: string | null;
    locale: string;
} | null;

/**
 * C-10 ③-A.2 — the public report-gate payload ("your report is almost ready,
 * here's what's blocking it + the CTA"). Mirrors the report double-gate used
 * by /report/:id: agreement-signed first (chronologically first gate), then
 * invoice-paid. Returns null when the inspection does not exist OR is not
 * actually gated (nothing to show).
 */
export async function getReportGateData(
    db: ReturnType<typeof drizzle>,
    rawDb: D1Database,
    inspectionId: string,
    tenantId: string,
    tenantSlug: string,
    agreementService: AgreementService | undefined,
    recipientEmail: string | null | undefined,
    resolveReleaseGate: (inspectionId: string, tenantId: string) => Promise<{
        reason: 'payment' | 'agreement';
        /** True when payment is ALSO outstanding — the combined "Sign & pay" case. */
        paymentOutstanding: boolean;
    } | null>,
): Promise<ReportGateResult> {
    const insp = await db.select({
        id:                inspections.id,
        propertyAddress:   inspections.propertyAddress,
        date:              inspections.date,
        inspectorId:       inspections.inspectorId,
        paymentRequired:   inspections.paymentRequired,
        paymentStatus:     inspections.paymentStatus,
        agreementRequired: inspections.agreementRequired,
        unlockedAt:        inspections.unlockedAt,
    }).from(inspections)
        .where(and(eq(inspections.id, inspectionId), eq(inspections.tenantId, tenantId)))
        .get();
    if (!insp) return null;

    // THE PAY GATE IS THE INVOICE'S, AND THE INVOICE IS THE ORDER'S. One
    // order, one invoice, one payment — paying it unlocks whatever has been
    // published, and a client who has paid is not asked again because a
    // second report arrived later. Per-report payment would need per-report
    // invoicing, which is a different product.
    //
    // A manual unlock releases the gate for this whole inspection, which is
    // the same scope the gate itself has.
    //
    // THE GATE IS ORDER-WIDE, DELIBERATELY. Any required agreement left
    // unsigned, or payment outstanding, blocks EVERY report on this
    // inspection — not just the report belonging to the service whose
    // agreement is missing. One job, one set of paperwork, one rule a client
    // and an inspector can both state without looking it up.
    //
    // The cost of that rule is real: an add-on's unsigned addendum can hold
    // back a report that is finished and that someone is waiting for. The
    // answer is this unlock — a named person opening one inspection and
    // recording why — rather than resolving the gate per report, which would
    // require a service dimension on `agreement_requests`, a signed-evidence
    // table with a retention rule, to solve what one override solves.
    if (insp.unlockedAt) return null;

    // ONE READING OF THE RULE. Everything above this line is the page's own
    // data; WHETHER the page should exist at all is `resolveReleaseGate`,
    // which the enforcement points call too. See its comment for why that
    // matters.
    const gate = await resolveReleaseGate(inspectionId, tenantId);
    if (!gate) return null;   // not gated — nothing to surface
    const { reason, paymentOutstanding } = gate;

    // Track I-a Task 7 — both gates outstanding → combined "Sign & pay".
    const bothOutstanding = reason === 'agreement' && paymentOutstanding;

    const branding = await db.select({ companyName: tenantConfigs.companyName, primaryColor: tenantConfigs.primaryColor, defaultLocale: tenantConfigs.defaultLocale })
        .from(tenantConfigs).where(eq(tenantConfigs.tenantId, tenantId)).get();

    // Who is asking decides what the page may say about the job. The inspection id is not a credential, so a caller with no proof of
    // being a recipient (`recipientEmail` comes from their portal token) learns that a report is held and what to do next, but not
    // where the property is, when it was inspected, or how to reach the inspector directly: that is the report's own content.
    const proven = !!recipientEmail;
    let inspector: { name: string | null; email: string | null; phone: string | null } | undefined;
    let licenseNumber: string | null = null;
    if (proven && insp.inspectorId) {
        inspector = await db.select({
            name: users.name, email: users.email, phone: users.phone,
        }).from(users)
            .where(and(eq(users.id, insp.inspectorId), eq(users.tenantId, tenantId)))
            .get();
        // The licence is a credential row — `users` carries no licence column.
        licenseNumber = await new CredentialService(rawDb)
            .primaryLicenseNumber(tenantId, insp.inspectorId);
    }

    // Surface the invoice amount whenever payment is part of the gate (the
    // payment-only page AND the combined Sign & pay page both show it).
    let amountCents: number | null = null;
    // Phase B — carry the invoice's snapshot currency onto the gate so the
    // amount renders in the currency it was billed in, not the tenant's
    // current setting. Null when there is no outstanding invoice.
    let currency: string | null = null;
    if (paymentOutstanding) {
        const invoice = await db.select({ amountCents: invoices.amountCents, currency: invoices.currency })
            .from(invoices)
            .where(and(eq(invoices.tenantId, tenantId), eq(invoices.inspectionId, inspectionId)))
            .orderBy(desc(invoices.createdAt))
            .limit(1)
            .get();
        amountCents = invoice?.amountCents ?? null;
        currency = invoice?.currency ?? null;
    }

    // Reconstruct the first outstanding signer's tier-2 link token
    // server-side. Used by BOTH the combined "Sign & pay" checkout URL and
    // the agreement-only sign URL. Real tokens live per-signer, so this is
    // the only source: there is no envelope-level token to fall back to.
    //
    // There used to be one, guarded by "still resolves for legacy envelopes
    // whose plaintext token IS distributed". That stopped being true when
    // envelope lookup went hash-only — those rows resolve by `token_hash`,
    // which is NULL on exactly the envelopes the fallback was there for. It
    // was handing the customer a link that could only 404, which is worse
    // than offering no link: no link routes them to their report instead.
    //
    // A signer's link is handed out only to a recipient who has proved who they are (`recipientEmail`, taken from their portal token by
    // the caller): the link returned is that recipient's own, never "the first outstanding signer's". With no proof the page gets no
    // token and falls back to the client portal, which asks for an email sign-in. The inspection id alone is not a credential.
    let signerLink: string | null = null;
    if ((bothOutstanding || reason === 'agreement') && agreementService && recipientEmail) {
        signerLink = await agreementService.getSignerLinkByEmail(tenantId, inspectionId, recipientEmail);
    }
    const agreementLinkToken = signerLink;

    let actionUrl: string;
    let actionLabel: string;
    if (bothOutstanding && signerLink) {
        actionUrl = `/checkout/${tenantSlug}/${signerLink}`;
        actionLabel = 'Sign & pay';
    } else if (reason === 'payment') {
        actionUrl = `/invoice/${inspectionId}`;
        actionLabel = 'Pay invoice';
    } else {
        // IA-45 — when no signer link can be reconstructed, fall back to the
        // Hub overview (which now carries the lock reason + CTA inline), never
        // to /report-gate: that route is retired and the old self-reference
        // formed a closed loop (the page's own CTA pointed back at itself).
        actionUrl = agreementLinkToken
            ? `/agreements/sign/${tenantSlug}/${agreementLinkToken}`
            : `/portal/${tenantSlug}/i/${inspectionId}?section=overview`;
        actionLabel = 'Sign agreement';
    }

    return {
        reason,
        companyName: branding?.companyName ?? 'OpenInspection',
        // A-10 — nullable: null means "tenant set no accent", the page
        // keeps the platform design tokens (no per-surface fallback hex).
        primaryColor: branding?.primaryColor ?? null,
        actionUrl,
        actionLabel,
        propertyAddress: proven ? (insp.propertyAddress ?? null) : null,
        inspectorName: inspector?.name ?? null,
        inspectorEmail: inspector?.email ?? null,
        inspectorPhone: inspector?.phone ?? null,
        inspectorLicense: licenseNumber,
        scheduledDate: proven ? (insp.date ?? null) : null,
        amountCents,
        // Snapshot currency from the invoice (Phase B); fall back to USD only
        // when an amount exists without a resolvable currency.
        currency: amountCents != null ? (currency ?? 'USD') : null,
        // Tenant default display locale for the public gate page (external
        // client has no user override).
        locale: resolveLocale(branding?.defaultLocale),
    };
}
