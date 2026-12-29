import { z } from '@hono/zod-openapi';
import { createApiResponseSchema } from './shared.schema';

/**
 * Equipment recall check contract. The tenant is never in the body — it
 * comes from the verified JWT — and the library itself is global public
 * data, so the same check answers identically for every workspace.
 */

export const RecallCheckRequestSchema = z.object({
    brand: z.string().trim().min(1).max(120)
        .describe('Brand as printed on the nameplate, e.g. GE or A. O. Smith.'),
    model: z.string().trim().min(1).max(120)
        .describe('Model as printed on the nameplate, separators included or not.'),
    serial: z.string().trim().min(1).max(120).optional()
        .describe('Serial number as printed on the nameplate, when read. Decides notices restricted to a serial range.'),
    equipmentType: z.string().trim().min(1).max(64).optional()
        .describe('Equipment category, e.g. water_heater, furnace, refrigerator, or a plain alias like AC. Unknown values are ignored, not rejected.'),
    manufactureYear: z.number().int().min(1900).max(2100).optional()
        .describe('Manufacture year when known (for example decoded from the serial). Decides notices restricted to a manufacture window.'),
}).openapi('RecallCheckRequest');

const RecallNoticeSchema = z.object({
    id: z.string().describe('Library id of the notice, e.g. cpsc:9770.'),
    number: z.string().nullable().describe('Public recall number at the source, e.g. 24033.'),
    title: z.string().describe('Notice title as published.'),
    date: z.string().nullable().describe('Notice date, YYYY-MM-DD.'),
    hazard: z.string().nullable().describe('Hazard text as published.'),
    remedy: z.string().nullable().describe('Remedy text as published.'),
    url: z.string().nullable().describe('Canonical notice URL at the source.'),
    match: z.enum(['model', 'model_family', 'brand'])
        .describe('How this notice matched: exact model, model family/prefix, or brand only.'),
}).openapi('RecallNotice');

export const RecallCheckResponseSchema = createApiResponseSchema(z.object({
    tier: z.enum(['recall', 'possible', 'none', 'quiet', 'unavailable'])
        .describe('Verdict tier. recall = exact model in scope; possible = family, undecidable scope, or brand on the same equipment type; quiet = brand hits only, off type; none = no matching notice; unavailable = library never synced, no conclusion offered.'),
    dataAsOf: z.string().nullable()
        .describe('ISO timestamp of the last successful sync or seed snapshot the answer is based on; null when unavailable.'),
    stale: z.boolean()
        .describe('True when the library last synced over 3 days ago. Recall/possible still report; a none verdict must not be presented as a clean bill.'),
    notices: z.array(RecallNoticeSchema)
        .describe('Matching notices, strongest first, capped at 10.'),
}).openapi('RecallCheck'));

export const RecallSyncStateSchema = z.object({
    source: z.string().describe('Recall source, currently always cpsc.'),
    lastSuccessAt: z.string().nullable().describe('ISO timestamp of the last successful sync or seed snapshot; null when never synced.'),
    lastPublishCursor: z.string().nullable().describe('ISO timestamp the next incremental window starts from (minus a 2-day overlap).'),
    recordCount: z.number().int().describe('Equipment-relevant notices currently stored.'),
    lastError: z.string().nullable().describe('Most recent sync failure, cleared on success.'),
    syncing: z.boolean().describe('True while a sync chunk holds the lock.'),
    continuation: z.boolean().describe('True while chunked work (backfill, reconciliation, split window) remains.'),
    lastReconciledAt: z.string().nullable().describe('ISO timestamp of the last completed monthly reconciliation.'),
    stale: z.boolean().describe('True when last success is over 3 days old or absent.'),
}).openapi('RecallSyncState');

export const RecallSyncResponseSchema = createApiResponseSchema(RecallSyncStateSchema);

export const RecallSyncRunResponseSchema = createApiResponseSchema(z.object({
    state: RecallSyncStateSchema.describe('Sync state after the triggered chunk.'),
    processed: z.number().int().describe('Notices upserted by this chunk.'),
    examined: z.number().int().describe('Notices read by this chunk, including out-of-scope ones.'),
    elapsedMs: z.number().describe('Wall-clock milliseconds this chunk took, fetch wait included. Not a CPU measurement: Workers timers do not advance during synchronous execution, so read CPU from production CPU profiling.'),
    more: z.boolean().describe('True when another chunk is owed; the cron consumer continues it, or trigger again.'),
    locked: z.boolean().describe('True when a sync was already running and this trigger was a no-op.'),
    error: z.string().nullable().describe('Chunk failure message. Records committed before the failure stay committed and are counted in processed/examined; the cursor and last-success do not move, so a retry resumes the same window and replays idempotently.'),
}).openapi('RecallSyncRun'));
