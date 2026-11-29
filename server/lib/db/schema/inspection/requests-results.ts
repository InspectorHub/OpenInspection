// Booking-request + results tables, split out of `./core.ts` for line-count
// reasons. `inspectionResults` references `inspections` (which stays in
// `./core.ts`); both names are re-exported from `./index.ts` as before.
import { sqliteTable, text, integer, blob, uniqueIndex, index } from 'drizzle-orm/sqlite-core';
import { tenants } from '../tenant';
import { inspections } from './core';

// Sprint 2 S2-2 — A single customer booking can spawn multiple inspections
// (e.g. Residential + Radon + Termite at the same address). All inspections
// in a request share the schedule + property metadata.
export const inspectionRequests = sqliteTable('inspection_requests', {
    id:               text('id').primaryKey(),
    tenantId:         text('tenant_id').notNull().references(() => tenants.id),
    clientName:       text('client_name').notNull(),
    clientEmail:      text('client_email'),
    // The one place a phone is a column of its own, which is why the DSAR
    // assembler widens its match to (email OR phone) here and on no other table.
    // Erasure NULLs it in place while the row survives (anonymize-pii.ts).
    clientPhone:      text('client_phone'),
    // Copied verbatim onto every inspection this request spawns, by both create
    // and addSubInspection — the children never read back through the request.
    // Retained through erasure alongside the inspection addresses.
    propertyAddress:  text('property_address').notNull(),
    // Resolved from the Places pick when a public booking is fulfilled, or
    // patched through the request API. Nothing branches on them: they ride the
    // request read projection out to the API/MCP contract and stop there.
    propertyCity:     text('property_city'),
    propertyState:    text('property_state'),   // filled with city/zip from the Places pick; nothing branches on it
    propertyZip:      text('property_zip'),   // not the coverage input — booking-admission uses the submitted zip
    scheduledAt:      integer('scheduled_at', { mode: 'timestamp_ms' }).notNull(),
    status:           text('status', {
        enum: ['pending', 'confirmed', 'in_progress', 'completed', 'cancelled'],
    }).notNull().default('pending'),
    notes:            text('notes'),
    // `total_amount_cents` and `payment_status` were here, and money on a
    // request row is a tempting thing to re-add, so: both were WRITE-ONLY.
    //
    // The total was a booking-time sum of the sub-service prices whose only
    // reader was its own accumulator; no first-party client, no billing path
    // and no test ever consulted it, and it did not follow a reprice, an
    // override or an invoice, so it could not have been trusted if one had.
    // What an order costs is `getEffectivePriceCents()` — invoice, then the sum
    // of `inspection_services` snapshots, then the `inspections.price` cache.
    //
    // The payment status had no reader at all. Payment state anyone acts on
    // lives on the ORDER (`inspections.payment_status`) and in `order_payments`.
    //
    // Both were published in the OpenAPI/MCP contract, which is the only reason
    // they survived the first sweep; removing them is a contract change, taken
    // deliberately rather than a column drop.
    createdAt:        integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt:        integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
}, (t) => [
    index('idx_inspection_requests_tenant').on(t.tenantId, t.status, t.scheduledAt),
    index('idx_inspection_requests_email').on(t.tenantId, t.clientEmail),
    index('idx_inspection_requests_tenant_id').on(t.tenantId, t.id),
]);

export const inspectionResults = sqliteTable('inspection_results', {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id').notNull().references(() => tenants.id),
    inspectionId: text('inspection_id').notNull().references(() => inspections.id),
    // Item id -> { rating, value, photos[], customComments, ... }, plus reserved
    // `_`-prefixed keys (`_inspector_signature`). The Durable Object writes
    // projectResults(doc) here on every persist; the photo, annotation and
    // offline-sync paths patch the same map directly, but only when no doc owns
    // it — with collab on they skip the write so the next persist cannot clobber.
    data: text('data', { mode: 'json' }).notNull(),
    // Authoritative Yjs CRDT state for collaborative results editing (#181). The
    // Durable Object persists Y.encodeStateAsUpdate here; `data` above is the
    // materialized JSON projection of this doc that all readers consume. Nullable:
    // inspections created before collab editing have no doc yet. This is the only
    // BLOB column in the schema.
    ydocState: blob('ydoc_state'),
    lastSyncedAt: integer('last_synced_at', { mode: 'timestamp_ms' }).notNull(),
    // Sprint 2 S2-1 — denormalized rating system reference and a frozen
    // snapshot of the levels array at inspection creation. Editing the
    // source rating system afterwards never mutates an existing inspection.
    ratingSystemId:       text('rating_system_id'),
    ratingSystemSnapshot: text('rating_system_snapshot', { mode: 'json' }),
    // The report this document belongs to. One order can now deliver several —
    // a standard report and a radon report — so the uniqueness that used to be
    // per INSPECTION is per REPORT. Nullable only so the backfill can run in
    // order; every row carries one afterwards.
    // Appended at table end for D1 rebuild safety.
    reportId:             text('report_id'),
}, (t) => [
    index('idx_results_inspection').on(t.inspectionId),
    // Was uq_results_inspection. A second report on one order is the whole
    // point of the reports entity; the old index made it impossible.
    uniqueIndex('uq_results_report').on(t.reportId),
    index('idx_inspection_results_tenant_id').on(t.tenantId, t.id),
]);
