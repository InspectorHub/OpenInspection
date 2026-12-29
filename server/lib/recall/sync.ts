/**
 * Recall library sync: seed-first, then small incremental windows, chunked
 * adaptively so no single Worker invocation approaches the Free-tier 10 ms
 * CPU ceiling.
 *
 * ── Why it is shaped this way ───────────────────────────────────────────────
 * A fresh deployment starts populated from the seed migration — zero Worker
 * CPU. This service therefore never has to import the corpus; it only keeps
 * a seeded library current:
 *
 *  - Incremental: one LastPublishDate window from (cursor − 2 days) to now.
 *    A normal day is a handful of notices. The 2-day overlap re-reads a few
 *    notices so a boundary publish cannot fall between windows; upserts are
 *    idempotent, so the overlap is free.
 *  - Backfill (fallback only): if the seed rows are absent, walk RecallDate
 *    windows from 1973 forward. Adaptive window sizing keeps every fetch
 *    small; this path exists so a seedless deployment still converges, not
 *    as the normal first load.
 *  - Reconciliation (monthly): the same walk, collecting the source ids the
 *    source still lists; stored notices it no longer lists are marked
 *    withdrawn (never deleted). Incremental windows cannot see a withdrawal
 *    — a deleted notice simply stops appearing.
 *
 * ── The CPU budget ──────────────────────────────────────────────────────────
 * Three independent bounds, because each covers a cost the others cannot:
 *  1. Payload cap (cpsc.ts): a response body over 256 KB is never parsed;
 *     the window is split by date and re-fetched smaller. JSON.parse is
 *     CPU, and it happens before any record budget could stop it.
 *  2. Adaptive record budget: synchronous CPU segments (parse, extract,
 *     row building) are timed inside the invocation and no new record is
 *     started once the budget (default 6 ms of the 10 ms ceiling) is
 *     spent. A fixed record count alone cannot promise this — records vary
 *     in size and parse cost. Segments, not wall time: in Workers the
 *     clock advances across I/O waits, so wall elapsed would charge the
 *     fetch's network time against the CPU budget and reduce every chunk
 *     to one record.
 *  3. Record cap per chunk (40): bounds D1 subrequests (one batch per
 *     record) under the Free-tier 50-subrequest limit with headroom for
 *     the fetch and state writes.
 * Whatever remains is persisted as continuation state and the cron consumer
 * re-enqueues the job, so the next chunk is a fresh invocation with a fresh
 * budget. A chunk killed at any point leaves the cursor un-advanced and the
 * upserts idempotent: replay is always safe.
 *
 * ── Failure ─────────────────────────────────────────────────────────────────
 * Fetch/shape/count failures write nothing, keep the old library serving,
 * record `last_error`, and do not advance any cursor. The next daily tick
 * (or an admin trigger) retries from the same place.
 */
import { and, eq, sql } from 'drizzle-orm';
import { recalls, type RecallSyncStateRow } from '../db/schema/recall';
import type { AppDrizzle } from '../route-helpers';
import { logger } from '../logger';
import { extractRecall } from './extract';
import {
    fetchCpscText, parseCpscText, MAX_PAYLOAD_BYTES, type FetchFn,
} from './cpsc';
import { buildRecallRows, upsertRows } from './sync-rows';
import {
    RECALL_SOURCE, claimLock, ensureState, parseContinuation, readSyncState,
    refreshRecordCount, releaseLock, type SyncContinuation,
} from './sync-state';

export { buildRecallRows, readSyncState };
export type { SyncContinuation };

/** No new record starts after this much measured CPU in one invocation. */
const DEFAULT_BUDGET_MS = 6;
/** Hard record cap per chunk: D1 subrequest headroom under the Free limit. */
export const MAX_RECORDS_PER_CHUNK = 40;
const OVERLAP_MS = 2 * 24 * 60 * 60 * 1000;
const RECONCILE_INTERVAL_MS = 30 * 24 * 60 * 60 * 1000;
/** CPSC corpus begins 1973; backfill/reconcile walks start there. */
const WALK_START_MS = Date.UTC(1973, 0, 1);

export interface SyncChunkResult {
    /** Equipment-relevant notices upserted in this chunk. */
    processed: number;
    /** Notices read (including out-of-scope) in this chunk. */
    examined: number;
    /** Measured synchronous CPU ms inside the invocation (parse + extract + row building). */
    elapsedMs: number;
    /** True when another chunk is owed (continuation persisted). */
    more: boolean;
    /** True when another invocation holds the lock; nothing was attempted. */
    locked: boolean;
    /** Failure message when the chunk failed without writing. */
    error: string | null;
    state: RecallSyncStateRow | null;
}

export interface SyncDeps {
    db: AppDrizzle;
    fetchFn?: FetchFn;
    now?: () => number;
    /** Monotonic clock for the CPU budget; injectable for tests. */
    clock?: () => number;
    budgetMs?: number;
    maxRecords?: number;
}

function addMonths(ms: number, months: number): number {
    const d = new Date(ms);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1);
}

/** What work is owed, in priority order: finish what started, seedless backfill, daily incremental, monthly reconcile. */
async function nextWork(
    db: AppDrizzle, state: RecallSyncStateRow, nowMs: number,
): Promise<SyncContinuation | null> {
    const continuation = parseContinuation(state);
    if (continuation) return continuation;

    const countRows = await db.select({ n: sql<number>`count(*)` }).from(recalls)
        .where(eq(recalls.source, RECALL_SOURCE));
    const stored = Number(countRows[0]?.n ?? 0);

    if (stored === 0 && state.lastSuccessAt === null) {
        // No seed rows and never synced: the fallback walk. A seeded
        // deployment never takes this path.
        return {
            kind: 'backfill', startMs: WALK_START_MS,
            endMs: addMonths(WALK_START_MS, 3), offset: 0, windowMonths: 3,
        };
    }

    const cursorMs = state.lastPublishCursor?.getTime() ?? null;
    const incrementalDue = state.lastSuccessAt === null
        || nowMs - state.lastSuccessAt.getTime() >= 20 * 60 * 60 * 1000;
    if (incrementalDue) {
        const startMs = cursorMs === null ? nowMs - OVERLAP_MS : cursorMs - OVERLAP_MS;
        return {
            kind: 'incremental', startMs, endMs: nowMs, offset: 0,
            windowMonths: 0, finalCursorMs: nowMs,
        };
    }

    const reconcileDue = state.lastReconciledAt === null
        || nowMs - state.lastReconciledAt.getTime() >= RECONCILE_INTERVAL_MS;
    if (reconcileDue && state.lastSuccessAt !== null) {
        return {
            kind: 'reconcile', startMs: WALK_START_MS,
            endMs: addMonths(WALK_START_MS, 3), offset: 0, windowMonths: 3, seenIds: [],
        };
    }
    return null;
}

/** Is a sync chunk owed right now? The cron probe: one state read, no fetch. */
export async function recallSyncDue(db: AppDrizzle, nowMs: number): Promise<boolean> {
    const state = await readSyncState(db);
    if (!state) return true;
    if (state.continuationJson || state.backfillCursor) return true;
    if (state.lastSuccessAt === null) return true;
    if (nowMs - state.lastSuccessAt.getTime() >= 20 * 60 * 60 * 1000) return true;
    return state.lastReconciledAt === null
        || nowMs - state.lastReconciledAt.getTime() >= RECONCILE_INTERVAL_MS;
}

/**
 * Run one bounded sync chunk. Safe to call from cron, from the admin
 * trigger, and concurrently with itself (the lock makes losers no-op).
 */
export async function runRecallSyncChunk(deps: SyncDeps): Promise<SyncChunkResult> {
    const db = deps.db;
    const fetchFn = deps.fetchFn ?? ((url: string) => fetch(url));
    const now = deps.now ?? (() => Date.now());
    const clock = deps.clock ?? (() => performance.now());
    const budgetMs = deps.budgetMs ?? DEFAULT_BUDGET_MS;
    const maxRecords = deps.maxRecords ?? MAX_RECORDS_PER_CHUNK;
    // Synchronous-segment CPU accounting (see header): begin/end bracket
    // the parse/extract/build work; awaits in between are I/O, not CPU.
    let spentMs = 0;
    let segmentStart = 0;
    const beginSegment = () => { segmentStart = clock(); };
    const endSegment = () => { spentMs += clock() - segmentStart; };
    const elapsed = () => spentMs;
    const nowMs = now();
    const token = crypto.randomUUID();

    const initial = await ensureState(db, nowMs);
    if (!(await claimLock(db, token, nowMs))) {
        return {
            processed: 0, examined: 0, elapsedMs: elapsed(), more: false,
            locked: true, error: null, state: initial,
        };
    }

    try {
        const state = (await readSyncState(db)) ?? initial;
        const work = await nextWork(db, state, nowMs);
        if (!work) {
            const released = await releaseLock(db, token, {}, nowMs);
            return {
                processed: 0, examined: 0, elapsedMs: elapsed(), more: false,
                locked: false, error: null, state: released,
            };
        }

        const dateField = work.kind === 'incremental' ? 'LastPublishDate' : 'RecallDate';
        const text = await fetchCpscText(fetchFn, dateField, work.startMs, work.endMs);

        if (text.length > MAX_PAYLOAD_BYTES) {
            // Too big to parse inside the budget: split the window by date
            // and let the next invocation fetch the first half. Nothing was
            // parsed or written. A one-day window that is still oversized
            // cannot be split further — fail loudly instead of looping.
            const midMs = Math.floor((work.startMs + work.endMs) / 2);
            if (work.endMs - work.startMs <= 24 * 60 * 60 * 1000 || midMs <= work.startMs) {
                throw new Error(
                    `CPSC window ${new Date(work.startMs).toISOString()}..${new Date(work.endMs).toISOString()} `
                    + `returned ${text.length} bytes and cannot be split further`,
                );
            }
            const split: SyncContinuation = {
                ...work, endMs: midMs, offset: 0,
                overallEndMs: work.overallEndMs ?? work.endMs,
                windowMonths: Math.max(1, Math.floor(work.windowMonths / 2)),
            };
            const released = await releaseLock(db, token, {
                continuationJson: JSON.stringify(split),
                backfillCursor: work.kind === 'backfill' ? new Date(split.startMs).toISOString().slice(0, 7) : state.backfillCursor,
                lastError: null,
            }, nowMs);
            logger.info('recall sync window split before parse', {
                kind: work.kind, bytes: text.length, elapsedMs: Math.round(elapsed()),
            });
            return {
                processed: 0, examined: 0, elapsedMs: elapsed(), more: true,
                locked: false, error: null, state: released,
            };
        }

        beginSegment();
        const records = parseCpscText(text);
        endSegment();
        let processed = 0;
        let examined = 0;
        let offset = work.offset;
        const seenIds = work.seenIds ? [...work.seenIds] : undefined;

        while (offset < records.length) {
            // Adaptive budget: never START a record once the measured budget
            // is spent — except the first, so a chunk always makes progress
            // even when fetch+parse alone ate the budget.
            if (examined > 0 && (examined >= maxRecords || elapsed() >= budgetMs)) break;
            const record = records[offset];
            offset++;
            examined++;
            beginSegment();
            const extracted = extractRecall(record);
            const rows = extracted ? buildRecallRows(extracted, nowMs) : null;
            endSegment();
            if (!extracted || !rows) continue;
            await upsertRows(db, rows);
            processed++;
            if (seenIds && !seenIds.includes(extracted.sourceId)) seenIds.push(extracted.sourceId);
        }

        const windowDone = offset >= records.length;
        let continuation: SyncContinuation | null = null;
        const patch: Partial<RecallSyncStateRow> = { lastError: null };

        if (!windowDone) {
            continuation = { ...work, offset, seenIds };
        } else if (work.kind === 'incremental' && work.overallEndMs !== undefined && work.endMs < work.overallEndMs) {
            // First half of a split window is in; the second half is still
            // owed and the cursor must not move yet.
            continuation = { ...work, startMs: work.endMs, endMs: work.overallEndMs, offset: 0 };
        } else if (work.kind === 'incremental') {
            // The whole incremental window is in: only now may the cursor
            // and last-success move. A killed chunk never reaches this line.
            patch.lastPublishCursor = new Date(work.finalCursorMs ?? work.endMs);
            patch.lastSuccessAt = new Date(nowMs);
            patch.recordCount = await refreshRecordCount(db);
        } else {
            // Walk (backfill/reconcile): advance to the next window, growing
            // it when this payload was small, shrinking when it was near cap.
            const nextStart = work.endMs;
            if (nextStart < nowMs) {
                let windowMonths = work.windowMonths || 3;
                if (text.length < MAX_PAYLOAD_BYTES / 4) windowMonths = Math.min(12, windowMonths * 2);
                else if (text.length > MAX_PAYLOAD_BYTES / 2) windowMonths = Math.max(1, Math.floor(windowMonths / 2));
                continuation = {
                    ...work, startMs: nextStart,
                    endMs: Math.min(nowMs, addMonths(nextStart, windowMonths)),
                    offset: 0, windowMonths, seenIds,
                };
            } else if (work.kind === 'backfill') {
                patch.lastSuccessAt = new Date(nowMs);
                patch.lastPublishCursor = new Date(nowMs);
                patch.lastReconciledAt = new Date(nowMs);
                patch.recordCount = await refreshRecordCount(db);
            } else {
                // Reconcile walk complete: anything stored that the source no
                // longer lists is withdrawn. Seen rows were upserted (which
                // clears withdrawn) as the walk passed them.
                const seen = new Set(seenIds ?? []);
                const storedRows = await db.select({ sourceId: recalls.sourceId }).from(recalls)
                    .where(and(eq(recalls.source, RECALL_SOURCE), eq(recalls.isWithdrawn, false)));
                const missing = storedRows.map((r) => r.sourceId).filter((id) => !seen.has(id));
                for (const sourceId of missing) {
                    await db.update(recalls).set({ isWithdrawn: true, updatedAt: new Date(nowMs) })
                        .where(and(eq(recalls.source, RECALL_SOURCE), eq(recalls.sourceId, sourceId)));
                }
                patch.lastReconciledAt = new Date(nowMs);
                patch.recordCount = await refreshRecordCount(db);
                logger.info('recall reconciliation complete', {
                    seen: seen.size, withdrawn: missing.length,
                });
            }
        }

        patch.continuationJson = continuation ? JSON.stringify(continuation) : null;
        patch.backfillCursor = continuation?.kind === 'backfill'
            ? new Date(continuation.startMs).toISOString().slice(0, 7)
            : null;
        const released = await releaseLock(db, token, patch, nowMs);
        logger.info('recall sync chunk', {
            kind: work.kind, examined, processed,
            elapsedMs: Math.round(elapsed()), more: continuation !== null,
        });
        return {
            processed, examined, elapsedMs: elapsed(), more: continuation !== null,
            locked: false, error: null, state: released,
        };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        // Failure keeps the old library and every cursor exactly where they
        // were; only last_error moves. Continuation is untouched, so the
        // retry resumes the same window.
        const released = await releaseLock(db, token, { lastError: message }, nowMs)
            .catch(() => null);
        logger.warn('recall sync chunk failed; library and cursor unchanged', { error: message });
        return {
            processed: 0, examined: 0, elapsedMs: elapsed(), more: false,
            locked: false, error: message, state: released,
        };
    }
}
