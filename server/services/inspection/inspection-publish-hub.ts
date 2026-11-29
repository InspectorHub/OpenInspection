// Aggregate hub payload for the inspection publish service. Split out of
// ./inspection-publish.service.ts at the 400-line ceiling: getInspectionHub
// lives here as buildInspectionHub; the service class delegates to it, passing
// its facade (for getPeopleCard) and its computePublishReadiness as callbacks.
// Behavior-preserving move: no logic changed, only the module boundary.
import { eq, and, desc, inArray } from 'drizzle-orm';
import type { drizzle } from 'drizzle-orm/d1';
import { inspections, users, inspectionServices, agreements, agreementRequests, agreementSigners, contacts } from '../../lib/db/schema';
import { safeISODate } from '../../lib/date';
import { InvoiceService } from '../invoice.service';
import { PeopleService } from '../people.service';
import { communicationCounts, type CommunicationCounts } from '../../lib/communication-counts';
import type { HubInvoiceCore } from '../../lib/validations/inspection/read';
import { listReportsForHub, type ReportListItem } from '../../lib/inspection/reports';
import { isCourtesyTranslationEnabled } from '../../lib/translation/production-switch';
import type { PublishReadiness } from './shared';
import type { InspectionService } from '../inspection.service';

export type InspectionHubPayload = {
    inspection: {
        id: string;
        propertyAddress: string;
        clientName: string | null;
        clientEmail: string | null;
        clientPhone: string | null;
        clientContactId: string | null;
        /** The client's preferred language, for the publish nudge. Null when unknown. */
        clientLocale: string | null;
        /** Whether this workspace may PRODUCE a courtesy translation (#23). */
        courtesyTranslationEnabled: boolean;
        status: string;
        reportStatus: string;
        date: string | null;
        inspectorId: string | null;
        templateId: string | null;
        price: number;
        paymentStatus: string;
        paymentRequired: boolean;
        agreementRequired: boolean;
        /** #506 — whether the inspector signature is auto-applied on publish. */
        autoSignOnPublish: boolean;
        // The order-wide gate's release record. Null when still gated.
        unlockedAt: string | null;
        unlockedByName: string | null;
        unlockReason: string | null;
        coverPhoto: string | null;
        referredByAgentId: string | null;
        sellingAgentId: string | null;
        createdAt: string | null;
        closingDate: string | null;
        referenceNumber: string | null;
        referralSource: string | null;
        referredByContactId: string | null;
        referredByName: string | null;
    };
    tenantSlug: string;
    people: Awaited<ReturnType<InspectionService['getPeopleCard']>>;
    services: Array<{ id: string; serviceId: string; name: string; priceCents: number; priceSnapshot: number; priceOverride: number | null }>;
    agreements: Array<{ id: string; name: string }>;
    agreementRequests: Array<{
        id: string;
        status: string;
        clientEmail: string;
        signedAt: string | null;
        createdAt: string | null;
        agreementName: string | null;
        signersTotal: number;
        signersSigned: number;
    }>;
    // DERIVED, and from the CORE half on purpose: `payUrl` belongs to the wire
    // schema because the ROUTE issues it — returning one here would not compile.
    invoice: HubInvoiceCore | null;
    publishReadiness: { ready: boolean; blockingCount: number };
    // The WHOLE helper result: assigned straight from communicationCounts(), so
    // a subset (as this was of `rulesActive`) hides a field without stopping it.
    communication: CommunicationCounts;
    /** The order's deliverables. One order, several reports. */
    reports: ReportListItem[];
};

/**
 * Issue #111 — single aggregate payload for the `/inspections/:id` hub page.
 * The page loader makes ONE round trip and renders six blocks (People,
 * Schedule, Services, Agreement, Invoice, Report status) from this result.
 *
 * Composition only — every block reuses an existing, already-tenant-scoped
 * primitive so the hub never re-derives logic that lives elsewhere:
 *   - `people`            → getPeopleCard (inspector/client/agents)
 *   - `publishReadiness`  → computePublishReadiness (report-status gate)
 *   - `invoice`           → InvoiceService.findByInspectionId (+ its getStatus)
 *
 * Returns `null` when the inspection does not exist OR belongs to another
 * tenant; the route turns that into a 404. Every direct query filters by
 * tenantId. `tenantSlug` is passed through verbatim for building
 * `/report/:tenantSlug/:id` style links on the page.
 */
export async function buildInspectionHub(
    db: ReturnType<typeof drizzle>,
    rawDb: D1Database,
    facade: Pick<InspectionService, 'getPeopleCard'>,
    inspectionId: string,
    tenantId: string,
    tenantSlug: string,
    computeReadiness: (
        inspectionId: string,
        tenantId: string,
        preloaded?: typeof inspections.$inferSelect,
    ) => Promise<PublishReadiness>,
): Promise<InspectionHubPayload | null> {

    // Authority row — gate on existence + tenant ownership first.
    const insp = await db.select().from(inspections)
        .where(and(eq(inspections.id, inspectionId), eq(inspections.tenantId, tenantId)))
        .get();
    if (!insp) return null;

    // ONE WAVE. Everything here depends only on `insp` (already resolved) or
    // on nothing, yet each was its own `await` -- and a sequential await is a
    // round trip. Measured 2026-09-07: 22 statements at DEPTH 11, and depth
    // is what a remote D1 charges for, not the count. Now depth 5. Only the
    // signer tally, which needs the request ids, stays behind this.
    // The services are constructed inline (they take just a D1Database) per
    // the DI guidance: compose the read, no constructor-chain redesign.
    const invoiceSvc = new InvoiceService(rawDb);
    const peopleSvc = new PeopleService({ DB: rawDb });

    const [
        unlockedByName,
        serviceRows,
        agreementRows,
        requestRows,
        people, readiness, invoice, primaryClient, buyerAgentId, listingAgentId,
        communication,
        courtesyTranslationEnabled,
        reportList,
        referredByName,
    ] = await Promise.all([
        // The unlock record is meant to be READ by a person later, so resolve
        // the name here rather than shipping an opaque id to the browser. A
        // deleted teammate leaves it null and the UI says "a teammate" -- the
        // release still happened and the reason still stands.
        insp.unlockedBy
            ? db.select({ name: users.name, email: users.email }).from(users)
                .where(and(eq(users.id, insp.unlockedBy), eq(users.tenantId, tenantId)))
                .get()
                .then((u) => u?.name ?? u?.email ?? null)
            : Promise.resolve(null),

        // Service lines -- effective price = priceOverride ?? priceSnapshot
        // (P-4 authority chain, tier 2). Tenant-scoped on both columns.
        db.select({
            id:            inspectionServices.id,
            serviceId:     inspectionServices.serviceId,
            nameSnapshot:  inspectionServices.nameSnapshot,
            priceSnapshot: inspectionServices.priceSnapshot,
            priceOverride: inspectionServices.priceOverride,
        }).from(inspectionServices)
            .where(and(
                eq(inspectionServices.tenantId, tenantId),
                eq(inspectionServices.inspectionId, inspectionId),
            ))
            .all(),

        // Tenant's agreement templates -- drives a "send agreement" dropdown later.
        db.select({ id: agreements.id, name: agreements.name })
            .from(agreements)
            .where(eq(agreements.tenantId, tenantId))
            .orderBy(desc(agreements.createdAt))
            .all(),

        // Agreement requests for this inspection, newest first. IA-65 -- the hub
        // now owns signer management, so each envelope arrives with the template
        // name it was sent from and its signing progress. Both were previously
        // reachable only from the tenant-wide Library page.
        db.select({
            id:            agreementRequests.id,
            status:        agreementRequests.status,
            clientEmail:   agreementRequests.clientEmail,
            signedAt:      agreementRequests.signedAt,
            createdAt:     agreementRequests.createdAt,
            agreementName: agreements.name,
        }).from(agreementRequests)
            .leftJoin(agreements, eq(agreementRequests.agreementId, agreements.id))
            .where(and(
                eq(agreementRequests.tenantId, tenantId),
                eq(agreementRequests.inspectionId, inspectionId),
            ))
            .orderBy(desc(agreementRequests.createdAt))
            .all(),

        // getPeopleCard/computePublishReadiness throw NotFound when the row is
        // absent -- but existence was confirmed above, so they resolve.
        //
        // Task 9c -- the flat `inspection.*` client/agent fields (kept for the
        // hub page's bare-text client fallback + the /contacts/:id link, and
        // for API-consumer back-compat) are resolved via inspection_people,
        // NOT the legacy inspections.client_name/_email/_phone/_contact_id/
        // referred_by_agent_id/selling_agent_id columns -- those survive GDPR
        // erasure as a stale denormalized cache and would leak an erased
        // subject's PII. `people` (getPeopleCard) already sources the same
        // way; this projection is a separate, intentionally-duplicated read
        // for the flat shape this endpoint has always returned.
        facade.getPeopleCard(inspectionId, tenantId, insp),
        computeReadiness(inspectionId, tenantId, insp),
        invoiceSvc.findByInspectionId(tenantId, inspectionId),
        peopleSvc.getPrimaryClient(tenantId, inspectionId),
        peopleSvc.contactIdForRole(tenantId, inspectionId, 'buyer_agent'),
        peopleSvc.contactIdForRole(tenantId, inspectionId, 'listing_agent'),

        communicationCounts(db, tenantId, inspectionId),

        // #23 -- whether this workspace may PRODUCE a courtesy translation. On
        // the hub because the publish surface needs it and every role that can
        // publish must be able to see the opt-in; the settings endpoint that
        // also answers this is owner/manager only.
        isCourtesyTranslationEnabled(rawDb, tenantId),

        listReportsForHub(db, tenantId, inspectionId),

        // Task 8 -- resolve the referrer's display name for the Order details
        // card. Soft reference: a deleted contact resolves null, and the card
        // renders the unattributed state rather than a dangling id.
        insp.referredByContactId
            ? db.select({ name: contacts.name }).from(contacts)
                .where(and(eq(contacts.id, insp.referredByContactId), eq(contacts.tenantId, tenantId)))
                .get()
                .then((ref) => ref?.name ?? null)
            : Promise.resolve(null),
    ]);

    // The ONLY genuinely dependent read: it needs the request ids above.
    // One round trip over the whole set rather than one per row -- an
    // inspection carries a handful of envelopes at most, and the per-row
    // shape is what invites an N+1.
    const signerRows = requestRows.length > 0
        ? await db.select({ requestId: agreementSigners.requestId, status: agreementSigners.status })
            .from(agreementSigners)
            .where(and(
                eq(agreementSigners.tenantId, tenantId),
                inArray(agreementSigners.requestId, requestRows.map((r) => r.id)),
            ))
            .all()
        : [];
    const signerTally = new Map<string, { total: number; signed: number }>();
    for (const sg of signerRows) {
        const cur = signerTally.get(sg.requestId) ?? { total: 0, signed: 0 };
        cur.total += 1;
        if (sg.status === 'signed') cur.signed += 1;
        signerTally.set(sg.requestId, cur);
    }

    return {
        inspection: {
            id:                insp.id,
            propertyAddress:   insp.propertyAddress,
            clientName:        primaryClient?.name ?? null,
            clientEmail:       primaryClient?.email ?? null,
            clientPhone:       primaryClient?.phone ?? null,
            clientContactId:   primaryClient?.contactId ?? null,
            clientLocale:      primaryClient?.locale ?? null,
            courtesyTranslationEnabled,
            status:            insp.status,
            reportStatus:      insp.reportStatus as string,
            date:              insp.date ?? null,
            inspectorId:       insp.inspectorId ?? null,
            templateId:        insp.templateId ?? null,
            price:             insp.price,
            paymentStatus:     insp.paymentStatus,
            paymentRequired:   insp.paymentRequired === true,
            agreementRequired: insp.agreementRequired === true,
            // #506 — the stored auto-sign flag, for the hub publish
            // dialog's default (same choice the editor's dialog offers).
            autoSignOnPublish: insp.autoSignOnPublish === true,
            unlockedAt:        safeISODate(insp.unlockedAt) ?? null,
            // The NAME, not the id: this record exists to be read by a
            // person later, and an opaque uuid tells them nothing.
            unlockedByName:    unlockedByName,
            unlockReason:      insp.unlockReason ?? null,
            coverPhoto:        insp.coverPhotoId ?? null,
            referredByAgentId: buyerAgentId,
            sellingAgentId:    listingAgentId,
            createdAt:         safeISODate(insp.createdAt),
            // IA-87 / settings-merge — the order facts that used to be
            // editable ONLY from the report editor's settings sheet. They
            // describe the order, not the report, so the hub owns them now
            // and needs them in its own payload.
            closingDate:       insp.closingDate ?? null,
            referenceNumber:   insp.referenceNumber ?? null,
            referralSource:    insp.referralSource ?? null,
            referredByContactId: insp.referredByContactId ?? null,
            referredByName,
        },
        tenantSlug,
        people,
        services: serviceRows.map(s => ({
            id:        s.id,
            serviceId: s.serviceId,
            name:      s.nameSnapshot,
            priceCents: s.priceOverride ?? s.priceSnapshot,
            // The two components of the effective price, so the hub can
            // show "was $X, charging $Y" and offer a revert.
            priceSnapshot: s.priceSnapshot,
            priceOverride: s.priceOverride ?? null,
        })),
        agreements: agreementRows.map(a => ({ id: a.id, name: a.name })),
        agreementRequests: requestRows.map(r => ({
            id:            r.id,
            status:        r.status,
            clientEmail:   r.clientEmail,
            signedAt:      r.signedAt ? safeISODate(r.signedAt) : null,
            createdAt:     safeISODate(r.createdAt),
            agreementName: r.agreementName ?? null,
            signersTotal:  signerTally.get(r.id)?.total ?? 0,
            signersSigned: signerTally.get(r.id)?.signed ?? 0,
        })),
        invoice: invoice
            ? {
                id:         invoice.id,
                status:     invoice.status,
                amountCents: invoice.amountCents,
                amountPaidCents: invoice.amountPaidCents ?? null,
                currency:   invoice.currency,
                sentAt:     invoice.sentAt,
                paidAt:     invoice.paidAt,
            }
            : null,
        publishReadiness: {
            ready:         readiness.ready,
            blockingCount: readiness.blockingDefects.length,
        },
        communication,
        reports: reportList,
    };
}
