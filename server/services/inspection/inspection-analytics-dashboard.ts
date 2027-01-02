// Dashboard bucket aggregation for the inspection analytics service. Split out of
// ./inspection-analytics.service.ts at the 400-line ceiling: getDashboardBuckets
// lives here as buildDashboardBuckets; the service class delegates to it, passing
// its getDefectStatsBatch as a callback so the batch read stays on the class.
// Behavior-preserving move: no logic changed, only the module boundary.
import { eq, and, inArray } from 'drizzle-orm';
import type { drizzle } from 'drizzle-orm/d1';
import { inspections, users, inspectionPeople, contactRoleProfiles } from '../../lib/db/schema';
import { contacts } from '../../lib/db/schema/contact';
import { getEffectivePriceCents } from '../../lib/effective-price';
import { INSPECTION_STATUS } from '../../../packages/domain/src/status/inspection-status';
import { REPORT_STATUS, isReportPublished } from '../../../packages/domain/src/status/report-status';
import type { InspectionScope } from '../../lib/inspection/visibility';
import { chunkIds } from '../../lib/id-chunks';
import { readDashboardInputs } from './dashboard-reads';
import { withUnplacedActive } from './dashboard-unplaced';
import { loadPublishedStates, NOT_PUBLISHED } from '../../lib/inspection/published-state';
import { zeroCounts, type DefectCounts } from './inspection-analytics-defects';

/**
 * Returns bucketed inspection lists for the dashboard view.
 * All filtering is done in-process from a single tenant query.
 * Note: uses the `date` column (TEXT "YYYY-MM-DD") for scheduling logic.
 */
export async function buildDashboardBuckets(
db: ReturnType<typeof drizzle>,
tenantId: string,
scope: InspectionScope,
getDefectStatsBatch: (
    tenantId: string,
    inspectionIds: string[],
    snapshots?: ReadonlyMap<string, unknown>,
) => Promise<Map<string, DefectCounts>>,
) {
    const [all, cfg, signedRows, invoiceRows, serviceRows] = await readDashboardInputs(db, tenantId, scope);

    const thresholds = cfg[0]?.thresholds ?? null;
    const reportUnpublishedH  = thresholds?.report_unpublished_h ?? 24;
    const agreementUnsignedH  = thresholds?.agreement_unsigned_h ?? 72;
    const invoiceOverdueH     = thresholds?.invoice_overdue_h    ?? 72;

    const now           = Date.now();
    // Use UTC boundaries to match the `date` column which stores "YYYY-MM-DD" (UTC midnight when parsed).
    const startOfToday  = new Date(); startOfToday.setUTCHours(0, 0, 0, 0);
    const endOfToday    = new Date(); endOfToday.setUTCHours(23, 59, 59, 999);
    const in48h         = new Date(now + 48 * 3600 * 1000);
    const in7days = new Date(now + 7 * 86400 * 1000), minus30days = new Date(now - 30 * 86400 * 1000);
    const reportStaleAt    = new Date(now - reportUnpublishedH * 3600 * 1000);
    const agreementStaleAt = new Date(now - agreementUnsignedH * 3600 * 1000);
    const invoiceStaleAt   = new Date(now - invoiceOverdueH    * 3600 * 1000);

    const signedSet = new Set(signedRows.map(r => r.inspectionId as string));
    const overdueSet = new Set(
        invoiceRows
            .filter(r => {
                // Unpaid only; voided ones were left out by the read.
                if (r.paidAt != null) return false;
                if (!r.dueDate || !r.inspectionId) return false;
                return new Date(r.dueDate as string) <= invoiceStaleAt;
            })
            .map(r => r.inspectionId as string)
    );

    // Parse the text `date` column ("YYYY-MM-DD") to a Date at midnight UTC.
    const insDate = (i: typeof inspections.$inferSelect) =>
        i.date ? new Date(i.date) : null;

    const isToday = (i: typeof inspections.$inferSelect) => {
        const d = insDate(i);
        return d !== null && d >= startOfToday && d <= endOfToday;
    };

    // Needs attention (handoff §1):
    //  - scheduled within 48h, OR
    //  - in_progress past the report-unpublished threshold, OR
    //  - active inspection with no signed agreement past the agreement threshold, OR
    //  - active inspection with an overdue invoice past the invoice threshold.
    const needsAttentionRules = all.filter(i => {
        const d = insDate(i);
        if (i.status === INSPECTION_STATUS.SCHEDULED && d && d <= in48h) return true;
        // Report not yet published past threshold (completed but reportStatus still in_progress/submitted)
        if (i.status === INSPECTION_STATUS.COMPLETED && !isReportPublished(i.reportStatus) && new Date(i.createdAt) <= reportStaleAt) return true;
        // Submitted reports awaiting manager review
        if (i.reportStatus === REPORT_STATUS.SUBMITTED) return true;
        if (i.status !== INSPECTION_STATUS.CANCELLED && new Date(i.createdAt) <= agreementStaleAt && !signedSet.has(i.id as string)) return true;
        if (i.status !== INSPECTION_STATUS.CANCELLED && overdueSet.has(i.id as string)) return true;
        return false;
    });

    const today = all.filter(i => isToday(i) && i.status !== INSPECTION_STATUS.CANCELLED);

    const thisWeek = all.filter(i => {
        const d = insDate(i);
        return d !== null && d > endOfToday && d <= in7days && i.status !== INSPECTION_STATUS.CANCELLED;
    });

    const laterAll = all.filter(i => {
        const d = insDate(i);
        return d !== null && d > in7days && i.status !== INSPECTION_STATUS.CANCELLED;
    });
    const later = laterAll.slice(0, 50), laterTotal = laterAll.length;

    const publishedReports = all.filter(i =>
        i.status === INSPECTION_STATUS.COMPLETED && isReportPublished(i.reportStatus)
    );

    // Cancelled within last 30 days (no updatedAt on inspections — use createdAt as fallback proxy).
    const cancelled = all.filter(i =>
        i.status === INSPECTION_STATUS.CANCELLED && new Date(i.createdAt) >= minus30days
    ).slice(0, 20);

    const { needsAttention, recentReports } = withUnplacedActive(all, needsAttentionRules, publishedReports, [today, thisWeek, laterAll]);
    // Spec 5B P2B — annotate every surfaced inspection with defect counts
    // so the dashboard cards can render colored chips. Only fetch stats
    // for the IDs that actually appear in the rendered buckets to keep
    // the query small.
    const allBucketIds = [
        ...needsAttention, ...today, ...thisWeek, ...later, ...recentReports, ...cancelled,
    ].map(i => i.id as string);
    const uniqueIds = Array.from(new Set(allBucketIds));

    // Sub-spec B Task 7 (B-6) — list row metadata: agent name lookup. We surface:
    //   agentName  → from inspection_people (listing_agent, else buyer_agent)
    //
    // Task 9c-X3 — replaces the legacy inspections.sellingAgentId /
    // .referredByAgentId column reads (frozen cache, dropped Task 13).
    // A batch query (role-scoped, tenant-scoped) resolves both roles for every
    // rendered inspection — listing_agent = the selling agent, buyer_agent = the
    // referred/buyer's agent — mirroring the priority the legacy code gave
    // sellingAgentId over referredByAgentId.
    // Scope to `uniqueIds` (rendered bucket ids), NOT every inspection in
    // `all` — only bucket rows are decorate()'d — and chunk under D1's ~100
    // bound-param cap. The pre-fix code bound the full per-tenant inspection
    // set and threw past ~95 inspections, breaking the dashboard (#258 review).
    const listingAgentNameByInspection = new Map<string, string>();
    const buyerAgentNameByInspection   = new Map<string, string>();
    const clientNameByInspection       = new Map<string, string>();

    // Round-2 backlog #2 — Inspector name lookup so the "Inspector" column
    // (Customize Columns) can render the assigned inspector without a
    // second round-trip. Self-assigned (inspectorId NULL) renders blank.
    const inspectorIdSet = new Set<string>();
    for (const i of all) {
        if (i.inspectorId) inspectorIdSet.add(i.inspectorId as string);
    }
    const inspectorNameMap = new Map<string, string>();

    // The second group of reads: everything that needs the inspection set. Defect counts take the
    // template snapshots from `all` instead of reading them again.
    const snapshotById = new Map<string, unknown>(all.map(i => [i.id as string, i.templateSnapshot]));
    const [statsMap, agentRoleChunks, clientChunks, inspectorChunks, publishedStates] = await Promise.all([
        getDefectStatsBatch(tenantId, uniqueIds, snapshotById),
        Promise.all(chunkIds(uniqueIds).map((chunk) => db.select({
            inspectionId: inspectionPeople.inspectionId,
            roleKey:      contactRoleProfiles.key,
            contactName:  contacts.name,
        })
            .from(inspectionPeople)
            .innerJoin(contactRoleProfiles, and(
                eq(contactRoleProfiles.id, inspectionPeople.roleProfileId),
                eq(contactRoleProfiles.tenantId, tenantId),
                eq(contactRoleProfiles.active, true),
                inArray(contactRoleProfiles.key, ['listing_agent', 'buyer_agent']),
            ))
            .leftJoin(contacts, and(
                eq(contacts.id, inspectionPeople.contactId),
                eq(contacts.tenantId, tenantId),
            ))
            .where(and(
                eq(inspectionPeople.tenantId, tenantId),
                inArray(inspectionPeople.inspectionId, chunk),
            )))),
        // The primary client, resolved the way PeopleService.getPrimaryClient
        // resolves it — the `client` role profile, with no active-profile
        // filter — batched over the rendered rows. The list renders this name
        // and the list search matches on it; without it every row read
        // "No client" and searching a client's name found nothing, because
        // the legacy inspections.client_name column is long dropped.
        Promise.all(chunkIds(uniqueIds).map((chunk) => db.select({
            inspectionId: inspectionPeople.inspectionId,
            contactName:  contacts.name,
        })
            .from(inspectionPeople)
            .innerJoin(contactRoleProfiles, and(
                eq(contactRoleProfiles.id, inspectionPeople.roleProfileId),
                eq(contactRoleProfiles.tenantId, tenantId),
                eq(contactRoleProfiles.key, 'client'),
            ))
            .innerJoin(contacts, and(
                eq(contacts.id, inspectionPeople.contactId),
                eq(contacts.tenantId, tenantId),
            ))
            .where(and(
                eq(inspectionPeople.tenantId, tenantId),
                inArray(inspectionPeople.inspectionId, chunk),
            )))),
        Promise.all(chunkIds(Array.from(inspectorIdSet)).map((chunk) => db
            .select({ id: users.id, name: users.name, email: users.email })
            .from(users)
            .where(and(eq(users.tenantId, tenantId), inArray(users.id, chunk))))),
        // Where each rendered report stands (derived): ONE bounded read in the same wave, no extra round trip depth.
        loadPublishedStates(db, tenantId, uniqueIds),
    ]);
    for (const r of agentRoleChunks.flat()) {
        if (!r.contactName) continue;
        const map = r.roleKey === 'listing_agent' ? listingAgentNameByInspection : buyerAgentNameByInspection;
        map.set(r.inspectionId as string, r.contactName as string);
    }
    for (const r of clientChunks.flat()) {
        if (r.contactName) clientNameByInspection.set(r.inspectionId as string, r.contactName as string);
    }
    for (const r of inspectorChunks.flat()) {
        // Recorded names only; a nameless account is left out of the map.
        const nice = (r.name as string | null) ?? '';
        if (nice) inspectorNameMap.set(r.id as string, nice);
    }

    // IA-131 — the dashboard used to render `inspections.price` straight from
    // the row. That is tier 3 of the P-4 authority chain, the denormalized
    // cache, and on seeded production-shaped data it read 0 for inspections
    // whose invoices said $450 and $380 — so the busiest list in the app
    // announced "$0" for jobs that had been billed. `insp.price != null`
    // could not save it either: the cache holds 0, not NULL, so there was no
    // "unknown" to fall back to.
    //
    // The invoices and service lines were read with the first group (same
    // shape and scale: the row set is already fully in memory here), so the
    // chain can be resolved per row without an N+1.
    const invoiceAmountByInspection = new Map<string, number>();
    for (const r of invoiceRows) {
        // Earliest non-voided invoice wins — same tie-break as
        // effective-price.sql.ts and contact.service.ts.
        if (r.inspectionId && !invoiceAmountByInspection.has(r.inspectionId as string)) {
            invoiceAmountByInspection.set(r.inspectionId as string, r.amountCents ?? 0);
        }
    }

    const serviceLinesByInspection = new Map<string, Array<{ priceSnapshot: number; priceOverride: number | null }>>();
    for (const r of serviceRows) {
        const key = r.inspectionId as string;
        const list = serviceLinesByInspection.get(key);
        const line = { priceSnapshot: r.priceSnapshot ?? 0, priceOverride: r.priceOverride ?? null };
        if (list) list.push(line);
        else serviceLinesByInspection.set(key, [line]);
    }

    // Sprint 2 S2-2 — count sibling inspections per request_id so list rows
    // can show a "(2 inspections)" hint when the inspection belongs to a
    // multi-service booking. Built once for the entire bucket sweep.
    const requestSiblingCounts = new Map<string, number>();
    for (const i of all) {
        const rid = (i as typeof inspections.$inferSelect).requestId;
        if (rid) requestSiblingCounts.set(rid, (requestSiblingCounts.get(rid) ?? 0) + 1);
    }

    const decorate = <T extends { id: unknown; status?: unknown; inspectorId?: unknown; price?: unknown; priceSet?: unknown; requestId?: unknown }>(rows: T[]): Array<Omit<T, 'priceSet'> & {
        defectStats:    DefectCounts;
        // These are ALWAYS PRESENT, null when they do not apply — NOT
        // optional. Why that is load-bearing rather than a style choice is
        // written on `InspectionListItemSchema` in validations/inspection/read.ts.
        agentName:      string | null;
        clientName:     string | null;
        price:          number | null;
        inspectorName:  string | null;
        requestId:      string | null;
        siblingCount:   number | null;
        publishedVersionNumber: number | null;
        editingAgain:   boolean;
    }> =>
        rows.map(r => {
            const id = r.id as string;
            const agentName = listingAgentNameByInspection.get(id) || buyerAgentNameByInspection.get(id) || undefined;
            const reqId = (r as { requestId?: unknown }).requestId as string | null | undefined;
            const siblingCount = reqId ? (requestSiblingCounts.get(reqId) ?? 1) : 1;
            const inspectorId = r.inspectorId as string | null;
            const inspectorName = inspectorId ? inspectorNameMap.get(inspectorId) : undefined;
            // No invoice, no service lines and a cached price of 0 (or none)
            // that nobody explicitly set means no price has been set yet —
            // not a free job. Reporting 0 there rendered "$0" beside every
            // freshly created inspection whose services were not chosen
            // yet. Null is the "unknown" the row already knows how to skip.
            // A zero-value INVOICE (or a service bundle that sums to zero)
            // is a price somebody set, so it stays 0 and renders "$0" — and
            // so is an explicit $0 order price, which `is_price_set` is
            // what distinguishes from the cache's untouched 0 default.
            const invoiceAmount = invoiceAmountByInspection.get(id);
            const serviceLines  = serviceLinesByInspection.get(id);
            const cachedPrice   = (r.price as number | null) ?? null;
            const price = invoiceAmount === undefined
                && (serviceLines === undefined || serviceLines.length === 0)
                && (cachedPrice === null || cachedPrice === 0)
                && r.priceSet !== true
                ? null
                : getEffectivePriceCents({
                    invoiceAmountCents:   invoiceAmount ?? null,
                    serviceLines:         serviceLines ?? null,
                    inspectionPriceCents: cachedPrice,
                });
            // The marker has done its work above; it is not part of the
            // row the dashboard renders (and money redaction, which keys
            // off `*Cents` names, would not withhold it).
            const { priceSet: _priceSet, ...row } = r;
            void _priceSet;
            return {
                ...row,
                // IA-131 — overrides the row's cached `price` with the
                // authority chain. Placed after the spread so it wins.
                price,
                defectStats: statsMap.get(id) ?? zeroCounts(),
                agentName:     agentName ?? null,
                clientName:    clientNameByInspection.get(id) ?? null,
                inspectorName: inspectorName ?? null,
                // null, not 1: an inspection in no request has no sibling group.
                requestId:    reqId ?? null,
                siblingCount: reqId ? siblingCount : null,
                ...(publishedStates.get(id) ?? NOT_PUBLISHED),
            };
        });

    // Sub-spec B Task 5 (B-4) — portfolio defect aggregation per top card.
    // Sums per-bucket safety / recommendation / maintenance counts so the
    // top 4 dashboard cards can render colored chips alongside the count.
    const aggregate = (rows: Array<{ id: unknown }>): DefectCounts =>
        rows.reduce((acc, r) => {
            const s = statsMap.get(r.id as string) ?? zeroCounts();
            acc.safety         += s.safety;
            acc.recommendation += s.recommendation;
            acc.maintenance    += s.maintenance;
            return acc;
        }, zeroCounts());

    const defectAggregate = {
        // Maps to the 4 top cards on /inspections.
        //   later          → "Upcoming"
        //   thisWeek       → "In Progress"
        //   needsAttention → "Needs Attention"
        //   recentReports  → "Recent Reports"
        later:          aggregate(later),
        thisWeek:       aggregate(thisWeek),
        needsAttention: aggregate(needsAttention),
        recentReports:  aggregate(recentReports),
    };

    return {
        needsAttention: decorate(needsAttention),
        today:          decorate(today),
        thisWeek:       decorate(thisWeek),
        later:          decorate(later),
        laterTotal,
        recentReports:  decorate(recentReports),
        cancelled:      decorate(cancelled),
        defectAggregate,
    };
}
