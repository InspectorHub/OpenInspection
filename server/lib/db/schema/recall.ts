import { sqliteTable, text, integer, index, uniqueIndex } from 'drizzle-orm/sqlite-core';

/**
 * Equipment recall library — public safety notices (CPSC first) replicated
 * into every deployment so matching runs locally, with a data date, instead
 * of calling the source API per check.
 *
 * ── Why these tables carry no tenant_id ─────────────────────────────────────
 * The Schema Rules require tenantId on every table holding tenant data.
 * These hold none: a CPSC recall notice is public reference data, byte-for-
 * byte identical for every tenant, and there is no per-tenant row to isolate
 * or leak. The precedent is `statutory_form_versions` /
 * `statutory_form_sightings` — platform-supplied, tenant read-only. A
 * tenant_id here would force one copy of the library per tenant and a sync
 * per tenant, for data that cannot differ. Writes happen only from the sync
 * job and the seed migration; no request handler writes these tables except
 * the admin sync trigger, which writes through the same sync path.
 *
 * ── Why the library is seeded by migration ──────────────────────────────────
 * The full CPSC corpus is ~10k notices / ~28 MB of JSON. Parsing that in a
 * Worker invocation is far beyond the Workers Free 10 ms CPU ceiling, so a
 * fresh deployment must not start by fetching it. The equipment-relevant
 * subset ships as seed INSERTs in a migration (zero Worker CPU; applied by
 * `wrangler d1 migrations apply` like every other migration), and the sync
 * job only ever fetches small incremental windows afterwards. The
 * month-chunked backfill in the sync service exists only for a deployment
 * whose seed rows were removed.
 *
 * No `.references()` per Schema Rules: `recall_id` is a soft reference to
 * `recalls.id`, and delete ordering (models/manufacturers before the recall
 * row, if a row is ever removed) is the sync service's responsibility.
 * Withdrawn notices are marked, never deleted, so a report comment that
 * cited one stays traceable.
 */

export const RECALL_SOURCES = ['cpsc'] as const;
export type RecallSource = typeof RECALL_SOURCES[number];

/**
 * How a stored model string matches a nameplate model.
 * `exact` — the notice names this model. `prefix` — the notice names a model
 * family by its opening characters ("model number beginning with PB"), so a
 * nameplate model starting with it is a family hit, never an exact one.
 */
export const RECALL_MODEL_KINDS = ['exact', 'prefix'] as const;
export type RecallModelKind = typeof RECALL_MODEL_KINDS[number];

export const recalls = sqliteTable('recalls', {
    /** Deterministic: `<source>:<source_id>`, so seed and sync upserts agree. */
    id: text('id').primaryKey(),
    source: text('source', { enum: RECALL_SOURCES }).notNull(),
    /** The source's own id (CPSC RecallID), as text — sources do not share an id space. */
    sourceId: text('source_id').notNull(),
    /** The source's public notice number (CPSC RecallNumber), shown to inspectors. */
    recallNumber: text('recall_number'),
    /** Notice date. Calendar-semantic in the source; stored as timestamp_ms like every other date here. */
    recallDate: integer('recall_date', { mode: 'timestamp_ms' }),
    title: text('title').notNull(),
    hazard: text('hazard'),
    remedy: text('remedy'),
    consumerContact: text('consumer_contact'),
    /** Canonical notice URL at the source, linked from the report comment. */
    url: text('url'),
    /**
     * JSON: the notice's products as stored by the extractor
     * ({name, type, equipmentTypes[]}). `equipmentTypes` is our derived
     * category list (refrigerator, furnace, …) — brand-only matching reads it
     * to decide possible-vs-quiet without re-running the keyword filter.
     */
    productsJson: text('products_json').notNull(),
    /** JSON: manufacturer names as published, verbatim. Normalized forms live in recall_manufacturers. */
    manufacturersJson: text('manufacturers_json').notNull(),
    /**
     * JSON: the parsed serial/manufacture-date scope
     * ({serialRanges, serialPrefixes, serialPrefixRanges?,
     * manufactureFrom, manufactureTo, manufactureWindows?,
     * statedManufactureWindowCount?, unrestricted,
     * unparsedSerialScope}). Parsed conservatively from the
     * notice text; anything not clearly parseable sets unparsedSerialScope
     * and matching downgrades to possible rather than guessing.
     */
    serialRangesJson: text('serial_ranges_json').notNull(),
    /**
     * JSON: the source record, slimmed of fields matching never reads
     * (images, injuries, retailers). Kept so extraction can be re-run over
     * history when the parser improves, without refetching the corpus.
     * Nullable because a future source may not offer a raw record.
     */
    rawJson: text('raw_json'),
    /** The source no longer lists this notice (monthly reconciliation). Excluded from matching, kept for traceability. */
    isWithdrawn: integer('is_withdrawn', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
}, (t) => [
    // The idempotency key: one row per source notice, however often sync or
    // seed replays it.
    uniqueIndex('uq_recalls_source').on(t.source, t.sourceId),
    index('idx_recalls_recall_date').on(t.recallDate),
]);

export const recallModels = sqliteTable('recall_models', {
    /** Deterministic: `<recall_id>:<kind>:<model_normalized>`. */
    id: text('id').primaryKey(),
    recallId: text('recall_id').notNull(),
    /** Uppercase alphanumerics only — separators and case stripped, suffix kept. The matching index. */
    modelNormalized: text('model_normalized').notNull(),
    /** The model string as the notice printed it. */
    modelRaw: text('model_raw').notNull(),
    matchKind: text('match_kind', { enum: RECALL_MODEL_KINDS }).notNull().default('exact'),
}, (t) => [
    index('idx_recall_models_normalized').on(t.modelNormalized),
    index('idx_recall_models_recall').on(t.recallId),
]);

export const recallManufacturers = sqliteTable('recall_manufacturers', {
    /** Deterministic: `<recall_id>:<manufacturer_normalized>`. */
    id: text('id').primaryKey(),
    recallId: text('recall_id').notNull(),
    /**
     * Normalized manufacturer/brand alias (lowercase alphanumerics). Several
     * rows per recall: the full published name and its leading-token aliases,
     * because a nameplate says "GE" where the notice says "GE Appliances, a
     * Haier Company". The matching index for brand-only checks.
     */
    manufacturerNormalized: text('manufacturer_normalized').notNull(),
}, (t) => [
    index('idx_recall_manufacturers_normalized').on(t.manufacturerNormalized),
    index('idx_recall_manufacturers_recall').on(t.recallId),
]);

export const recallSyncState = sqliteTable('recall_sync_state', {
    source: text('source', { enum: RECALL_SOURCES }).primaryKey(),
    /** Last fully successful sync (or the seed snapshot date). Null = never synced; matching answers unavailable. */
    lastSuccessAt: integer('last_success_at', { mode: 'timestamp_ms' }),
    /**
     * Incremental cursor: the LastPublishDate the next window starts from
     * (minus a 2-day overlap at fetch time). Advances only when a window
     * completes — a killed or failed invocation leaves it where it was, and
     * idempotent upserts make the replay harmless.
     */
    lastPublishCursor: integer('last_publish_cursor', { mode: 'timestamp_ms' }),
    /** Equipment-relevant notices currently stored for this source. */
    recordCount: integer('record_count').notNull().default(0),
    /** Most recent sync failure, for the admin status read. Cleared on success. */
    lastError: text('last_error'),
    /**
     * Concurrency lock, held by CAS on this row: a sync chunk claims the lock
     * by writing its token where the previous lock is absent or expired.
     * `lock_expires_at` bounds the damage of an invocation killed mid-chunk —
     * the next trigger takes over after expiry instead of waiting forever.
     */
    lockToken: text('lock_token'),
    lockExpiresAt: integer('lock_expires_at', { mode: 'timestamp_ms' }),
    /**
     * Backfill cursor for the no-seed fallback: the next month
     * (`YYYY-MM`) still to fetch, or null when no backfill is owed. Also
     * carries the in-flight incremental window position between chunks —
     * see the sync service for the state machine.
     */
    backfillCursor: text('backfill_cursor'),
    /** JSON: continuation state for a chunked window (window bounds + offset + seen ids for reconciliation). */
    continuationJson: text('continuation_json'),
    /** When the last monthly full-window reconciliation completed. */
    lastReconciledAt: integer('last_reconciled_at', { mode: 'timestamp_ms' }),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
});

export type RecallRow = typeof recalls.$inferSelect;
export type NewRecallRow = typeof recalls.$inferInsert;
export type RecallModelRow = typeof recallModels.$inferSelect;
export type RecallManufacturerRow = typeof recallManufacturers.$inferSelect;
export type RecallSyncStateRow = typeof recallSyncState.$inferSelect;

/**
 * "Not a match" reports from inspectors who were shown a notice that does
 * not apply to the unit in front of them. Unlike the library tables above
 * this IS tenant data — it records what a workspace's inspector checked —
 * so it carries tenant_id and never leaves the deployment: the feedback
 * improves matching locally (admin count first, aggregation later), it is
 * not sent to the platform. The notice id is a soft reference like every
 * other recall_id here; brand/model/serial are copied as recorded so the
 * report stays readable if the notice is later withdrawn.
 */
export const recallMatchFeedback = sqliteTable('recall_match_feedback', {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id').notNull(),
    /** The inspector who reported it (soft reference to users.id). */
    userId: text('user_id').notNull(),
    noticeId: text('notice_id').notNull(),
    brand: text('brand').notNull(),
    model: text('model').notNull(),
    serial: text('serial'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
}, (t) => [
    index('idx_recall_match_feedback_tenant').on(t.tenantId),
    index('idx_recall_match_feedback_notice').on(t.noticeId),
]);

export type RecallMatchFeedbackRow = typeof recallMatchFeedback.$inferSelect;
