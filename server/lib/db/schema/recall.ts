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

export const RECALL_SOURCES = ['cpsc', 'health_canada'] as const;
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
    index('idx_recall_match_feedback_tenant_id').on(t.tenantId, t.id),
    index('idx_recall_match_feedback_notice').on(t.noticeId),
]);

export type RecallMatchFeedbackRow = typeof recallMatchFeedback.$inferSelect;

/**
 * ── Tenant-owned recall state (phase 3) ─────────────────────────────────────
 * Unlike the library above, the tables below DO hold tenant data, so each
 * carries `tenant_id` and every read/write is tenant-scoped. No
 * `.references()` per Schema Rules; ids are soft references and delete
 * ordering is the service layer's responsibility.
 *
 * The standing rule they all respect: a recall CONCLUSION is never stored.
 * What is stored is check metadata (which tier, as of which data date, for
 * which input hash), and monitor alert bookkeeping (inspector
 * not-a-match feedback lives in `recall_match_feedback` above) —
 * enough to prompt, dedupe and aggregate, never enough to replay a verdict
 * as if it were current.
 */

/** Tiers a stored check may record; `unavailable` records nothing. */
export const RECALL_CHECK_TIERS = ['recall', 'possible', 'none', 'quiet'] as const;
export type RecallCheckTier = typeof RECALL_CHECK_TIERS[number];

/**
 * One row per equipment item: the metadata of its most recent recall check.
 * `input_hash` is a hash of the normalized brand/model/serial the check ran
 * against — editing any of those changes the hash and the row stops counting
 * as "checked" (publish readiness reads it that way). The tier is recorded
 * so the UI can say "checked <date>, data as of <date>" without re-querying;
 * it must always be shown with those dates, never as a standing verdict.
 */
export const recallCheckMetadata = sqliteTable('recall_check_metadata', {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id').notNull(),
    inspectionId: text('inspection_id').notNull(),
    /** Report the equipment sits in; '' for rows recorded before report identity. */
    reportId: text('report_id').notNull().default(''),
    /** Unit scope findings are keyed by; `_default` is the common scope. */
    unitId: text('unit_id').notNull().default('_default'),
    sectionId: text('section_id').notNull(),
    itemId: text('item_id').notNull(),
    /** Equipment unit group within the item ("condenser"), lowercased; '' for unprefixed fields. */
    groupKey: text('group_key').notNull().default(''),
    tier: text('tier', { enum: RECALL_CHECK_TIERS }).notNull(),
    /** Library data date the check answered from. */
    dataAsOf: integer('data_as_of', { mode: 'timestamp_ms' }),
    /** SHA-256 hex of the canonical brand/model/serial input (see check-metadata.ts). */
    inputHash: text('input_hash').notNull(),
    checkedAt: integer('checked_at', { mode: 'timestamp_ms' }).notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
}, (t) => [
    uniqueIndex('uq_recall_check_metadata_item')
        .on(t.tenantId, t.inspectionId, t.reportId, t.unitId, t.sectionId, t.itemId, t.groupKey),
    index('idx_recall_check_metadata_tenant_inspection').on(t.tenantId, t.inspectionId),
    index('idx_recall_check_metadata_tenant_id').on(t.tenantId, t.id),
]);

/**
 * Continuous-monitoring bookkeeping: one row per (delivered equipment item,
 * notice) the monitor has raised. The unique key is the dedupe — a notice
 * alerts a company about a given item once, however many monitor sweeps
 * re-match it. `notified_at` is null while a possible-level alert waits for
 * the weekly digest; recall-level alerts notify immediately and stamp it.
 */
export const recallMonitorAlerts = sqliteTable('recall_monitor_alerts', {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id').notNull(),
    inspectionId: text('inspection_id').notNull(),
    unitId: text('unit_id').notNull().default('_default'),
    sectionId: text('section_id').notNull(),
    itemId: text('item_id').notNull(),
    /** Equipment unit group within the item ("condenser"), lowercased; '' for unprefixed fields. */
    groupKey: text('group_key').notNull().default(''),
    itemLabel: text('item_label').notNull(),
    recallId: text('recall_id').notNull(),
    level: text('level', { enum: ['recall', 'possible'] }).notNull(),
    notifiedAt: integer('notified_at', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    /** Report the equipment was delivered in; '' for legacy rows. Appended for D1 rebuild safety. */
    reportId: text('report_id').notNull().default(''),
}, (t) => [
    uniqueIndex('uq_recall_monitor_alert_item_notice')
        .on(t.tenantId, t.inspectionId, t.reportId, t.unitId, t.sectionId, t.itemId, t.groupKey, t.recallId),
    index('idx_recall_monitor_alerts_pending').on(t.level, t.notifiedAt),
    index('idx_recall_monitor_alerts_tenant').on(t.tenantId, t.createdAt),
    index('idx_recall_monitor_alerts_tenant_id').on(t.tenantId, t.id),
]);

/**
 * Monitor sweep state (singleton row, id `default`): where the chunked scan
 * of published inspections left off, and when the possible-level digest last
 * went out. Deployment-wide, not tenant data — the sweep serves every
 * workspace on the deployment, like the library sync.
 */
export const recallMonitorState = sqliteTable('recall_monitor_state', {
    id: text('id').primaryKey(),
    /** Last published-inspection id scanned; null restarts from the beginning. */
    cursorInspectionId: text('cursor_inspection_id'),
    /**
     * Equipment identity (JSON `[unit, section, item, group]`) last scanned inside
     * `cursorInspectionId` when a chunk's item budget ran out mid-inspection;
     * null resumes at the next inspection.
     */
    cursorEquipmentKey: text('cursor_equipment_key'),
    /**
     * Newest library sync success the current/last sweep started from. A
     * later sync success makes a fresh sweep due, so monitoring follows the
     * library instead of a fixed clock time.
     */
    librarySyncedAt: integer('library_synced_at', { mode: 'timestamp_ms' }),
    lastRunAt: integer('last_run_at', { mode: 'timestamp_ms' }),
    lastDigestAt: integer('last_digest_at', { mode: 'timestamp_ms' }),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
    /** Report last scanned inside `cursorInspectionId`; null at inspection grain. Appended for D1 rebuild safety. */
    cursorReportId: text('cursor_report_id'),
});

export type RecallCheckMetadataRow = typeof recallCheckMetadata.$inferSelect;
export type RecallMonitorAlertRow = typeof recallMonitorAlerts.$inferSelect;
export type RecallMonitorStateRow = typeof recallMonitorState.$inferSelect;
