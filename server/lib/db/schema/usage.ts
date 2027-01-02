import { sqliteTable, text, integer, primaryKey, index } from 'drizzle-orm/sqlite-core';

/**
 * Per-tenant usage meter (Phase 1, SaaS-only — inert in standalone).
 * On a capped plan the 'inspections' row (period_key 'lifetime') holds this UTC month's count, not a lifetime total.
 * Flows (sms/email/sms_byo/email_byo): period_key = 'YYYY-MM' (UTC calendar
 * month), and the capped `email` allowance is read from the current month's row
 * only. The inspection cap itself counts inspection rows, not that cached value;
 * elsewhere the 'inspections' row (STOCK_PERIOD) is a running total kept for
 * analytics. Stock (r2_bytes): period_key = 'lifetime', overwritten by the daily
 * measurement job.
 * `sms_byo`/`email_byo` count sends made through a tenant's own credentials
 * (bring-your-own), tracked separately from platform-metered `sms`/`email`.
 * `ai_translate`/`ai_assist` carry the same split for AI work, and are two
 * metrics rather than one because their cost profiles differ by an order of
 * magnitude — roughly one translation per report against tens of assist calls
 * per inspection, so a single counter could not govern both.
 *
 * The enum is type-layer only (no DDL), so adding a metric needs no migration —
 * it must nonetheless stay in step with `UsageMetric` in `lib/usage/period.ts`,
 * which `tests/unit/usage/usage-schema.spec.ts` asserts.
 */
export const usageCounters = sqliteTable('usage_counters', {
  tenantId: text('tenant_id').notNull(),
  // Type-layer enum only (see above), so an unlisted string reaches D1 and just
  // opens a separate primary-key bucket nobody reads. Note that `aggregateUsage`
  // recognises six of these: the six `ai_*` metrics are recorded and enforced
  // against AI quota, but never roll up into a TenantUsage summary.
  metric: text('metric', { enum: [
    'sms', 'email', 'r2_bytes', 'inspections', 'sms_byo', 'email_byo',
    'ai_translate', 'ai_translate_byo', 'ai_assist', 'ai_assist_byo',
    'ai_nameplate', 'ai_nameplate_byo',
  ] }).notNull(),
  // Third leg of the primary key, so this alone decides what "the same counter"
  // means: `record()` adds into the bucket, `setGauge()` overwrites it, and
  // `lifetimeTotal()` sums every bucket for a metric and ignores it entirely.
  periodKey: text('period_key').notNull(),
  value: integer('value').notNull().default(0),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
}, (t) => ({
  pk: primaryKey({ columns: [t.tenantId, t.metric, t.periodKey] }),
  byTenant: index('idx_usage_counters_tenant').on(t.tenantId),
}));
