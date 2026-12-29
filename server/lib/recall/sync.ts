/**
 * Recall library sync: seed-first, then small incremental windows, chunked
 * by deterministic bounds so no single Worker invocation approaches the
 * Free-tier 10 ms CPU ceiling.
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
 * Deterministic bounds only. In deployed Workers `performance.now()` does
 * not advance during synchronous execution (it moves after I/O), so a
 * timer around parse/extract segments measures nothing and cannot be the
 * cutoff; `elapsedMs` is wall-clock time, reported as such, and actual
 * CPU comes from production CPU profiling, not from this code.
 *  1. Payload cap (cpsc.ts): a response body over 256 KB is never parsed;
 *     the window is split by date and re-fetched smaller. JSON.parse is
 *     CPU, and it happens before any record budget could stop it.
 *  2. Record-text cap per chunk: extraction is regex work over notice
 *     text, so a chunk stops starting records once the title+description
 *     characters it has examined pass a fixed cap (the first record always
 *     runs, so a chunk always makes progress).
 *  3. Record cap per chunk (40): bounds D1 subrequests (one batch per
 *     record) under the Free-tier 50-subrequest limit with headroom for
 *     the fetch and state writes.
 * Whatever remains is persisted as continuation state and the cron consumer
 * re-enqueues the job, so the next chunk is a fresh invocation. A chunk
 * killed at any point leaves the cursor un-advanced and the upserts
 * idempotent: replay is always safe.
 *
 * ── Continuation discipline ─────────────────────────────────────────────────
 * The work about to be attempted is persisted before the fetch, so a
 * partial first chunk resumes the same window instead of looking like a
 * populated library. Resume within a window is by record identity
 * (`doneIds`), not array position, because the window is re-fetched and
 * the source may have changed. Walks carry a fixed completion horizon
 * (`targetMs`) captured when they start. Notice writes are fenced
 * against the sync lease inside their own batch, so an owner whose lease
 * expired during the fetch cannot overwrite a newer owner's rows.
 *
 * ── Failure ─────────────────────────────────────────────────────────────────
 * Fetch/shape/count failures keep the old library serving, record
 * `last_error`, and do not advance any cursor. Records committed before
 * a mid-window failure stay committed (upserts are idempotent) and are
 * counted in the result; the retry resumes the same window.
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
    RECALL_SOURCE, claimLock, ensureState, parseContinuation, persistContinuation,
    readSyncState, refreshRecordCount, releaseLock, renewLock,
    type SyncContinuation,
} from './sync-state';

export { buildRecallRows, readSyncState };

/** Hard record cap per chunk: D1 subrequest headroom under the Free limit. */
export const MAX_RECORDS_PER_CHUNK = 40;
/**
 * Record-text cap per chunk: title+description characters examined before
 * no new record starts. Extraction cost scales with text, so this bounds
 * the synchronous work a chunk can take on, deterministically.
 */
export const MAX_TEXT_CHARS_PER_CHUNK = 64 * 1024;
const OVERLAP_MS = 2 * 24 * 60 * 60 * 1000;
const RECONCILE_INTERVAL_MS = 30 * 24 * 60 * 60 * 1000;
/** CPSC corpus begins 1973; backfill/reconcile walks start there. */
const WALK_START_MS = Date.UTC(1973, 0, 1);

export interface SyncChunkResult {
    /** Equipment-relevant notices upserted in this chunk, including before a failure. */
    processed: number;
    /** Notices read (including out-of-scope) in this chunk, including before a failure. */
    examined: number;
    /**
     * Wall-clock milliseconds the chunk took, fetch wait included. Not a
     * CPU measurement: Workers timers do not advance during synchronous
     * execution, so CPU is read from production CPU profiling instead.
     */
    elapsedMs: number;
    /** True when another chunk is owed (continuation persisted). */
    more: boolean;
    /** True when another invocation holds the lock; nothing was attempted. */
    locked: boolean;
    /** Failure message when the chunk failed; counts above still report completed work. */
    error: string | null;
    state: RecallSyncStateRow | null;
}

export interface SyncDeps {
    db: AppDrizzle;
    fetchFn?: FetchFn;
    now?: () => number;
    maxRecords?: number;
    maxTextChars?: number;
}

class LockLostError extends Error {
    constructor() {
        super('recall sync lock was lost to another chunk; this chunk wrote nothing further');
        this.name = 'LockLostError';
    }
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
            endMs: addMonths(WALK_START_MS, 3), offset: 0, doneIds: [],
            windowMonths: 3, targetMs: nowMs,
        };
    }

    const cursorMs = state.lastPublishCursor?.getTime() ?? null;
    const incrementalDue = state.lastSuccessAt === null
        || nowMs - state.lastSuccessAt.getTime() >= 20 * 60 * 60 * 1000;
    if (incrementalDue) {
        const startMs = cursorMs === null ? nowMs - OVERLAP_MS : cursorMs - OVERLAP_MS;
        return {
            kind: 'incremental', startMs, endMs: nowMs, offset: 0, doneIds: [],
            windowMonths: 0, finalCursorMs: nowMs,
        };
    }

    const reconcileDue = state.lastReconciledAt === null
        || nowMs - state.lastReconciledAt.getTime() >= RECONCILE_INTERVAL_MS;
    if (reconcileDue && state.lastSuccessAt !== null) {
        return {
            kind: 'reconcile', startMs: WALK_START_MS,
            endMs: addMonths(WALK_START_MS, 3), offset: 0, doneIds: [],
            windowMonths: 3, seenIds: [], targetMs: nowMs,
        };
    }
    return null;
}

/**
 * Fill in fields a continuation persisted by an older version may lack.
 * A legacy `offset` is deliberately not converted to done ids — the
 * records it counted may no longer be the first ones upstream, and
 * reprocessing is idempotent while skipping is not recoverable.
 */
function normalizeWork(work: SyncContinuation, nowMs: number): SyncContinuation {
    const normalized: SyncContinuation = { ...work, doneIds: work.doneIds ?? [] };
    if (normalized.kind !== 'incremental' && normalized.targetMs === undefined) {
        normalized.targetMs = Math.max(normalized.endMs, nowMs);
    }
    return normalized;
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
    const maxRecords = deps.maxRecords ?? MAX_RECORDS_PER_CHUNK;
    const maxTextChars = deps.maxTextChars ?? MAX_TEXT_CHARS_PER_CHUNK;
    const startedAt = performance.now();
    const elapsed = () => performance.now() - startedAt;
    const nowMs = now();
    const token = crypto.randomUUID();
    // Counters live outside the try: records committed before a failure
    // are completed work and the result must say so.
    let processed = 0;
    let examined = 0;

    const initial = await ensureState(db, nowMs);
    if (!(await claimLock(db, token, nowMs))) {
        return {
            processed: 0, examined: 0, elapsedMs: elapsed(), more: false,
            locked: true, error: null, state: initial,
        };
    }

    try {
        const state = (await readSyncState(db)) ?? initial;
        const found = await nextWork(db, state, nowMs);
        if (!found) {
            const released = await releaseLock(db, token, {}, nowMs);
            return {
                processed: 0, examined: 0, elapsedMs: elapsed(), more: false,
                locked: false, error: null, state: released.state,
            };
        }
        const work = normalizeWork(found, nowMs);

        // Persist the attempt before fetching or writing anything, so a
        // killed or failed first chunk resumes this exact window.
        if (!(await persistContinuation(db, token, work, nowMs))) {
            throw new LockLostError();
        }

        const dateField = work.kind === 'incremental' ? 'LastPublishDate' : 'RecallDate';
        const text = await fetchCpscText(fetchFn, dateField, work.startMs, work.endMs);

        // The fetch may have outlived the lease. Renewing succeeds only
        // while the token is still ours; a takeover fails here, before
        // any write, and the per-record fence covers the remaining race.
        if (!(await renewLock(db, token, now()))) {
            throw new LockLostError();
        }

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
                ...work, endMs: midMs,
                overallEndMs: work.overallEndMs ?? work.endMs,
                windowMonths: Math.max(1, Math.floor(work.windowMonths / 2)),
            };
            const released = await releaseLock(db, token, {
                continuationJson: JSON.stringify(split),
                backfillCursor: split.kind === 'backfill'
                    ? new Date(split.startMs).toISOString().slice(0, 7) : null,
                lastError: null,
            }, now());
            if (!released.applied) throw new LockLostError();
            logger.info('recall sync window split before parse', {
                kind: work.kind, bytes: text.length, elapsedMs: Math.round(elapsed()),
            });
            return {
                processed: 0, examined: 0, elapsedMs: elapsed(), more: true,
                locked: false, error: null, state: released.state,
            };
        }

        const records = parseCpscText(text);
        const doneIds = new Set(work.doneIds ?? []);
        const alreadyDone = new Set(doneIds);
        const seenIds = work.seenIds ? [...work.seenIds] : undefined;
        let textChars = 0;

        for (const record of records) {
            const sourceId = String(record.RecallID);
            if (alreadyDone.has(sourceId)) continue;
            // Deterministic bounds: never START a record past the record
            // or text cap — except the first, so a chunk always makes
            // progress even when one notice is huge.
            if (examined > 0 && (examined >= maxRecords || textChars >= maxTextChars)) break;
            examined++;
            textChars += record.Title.length + (record.Description?.length ?? 0);
            const extracted = extractRecall(record);
            if (extracted) {
                const rows = buildRecallRows(extracted, now());
                try {
                    await upsertRows(db, rows, { token, nowMs: now() });
                } catch (err) {
                    // The fence aborts the batch when the lease is gone;
                    // name that instead of surfacing a constraint error.
                    const current = await readSyncState(db).catch(() => null);
                    if (current && current.lockToken !== token) throw new LockLostError();
                    throw err;
                }
                processed++;
                if (seenIds && !seenIds.includes(extracted.sourceId)) {
                    seenIds.push(extracted.sourceId);
                }
            }
            doneIds.add(sourceId);
        }

        const windowDone = records.every((r) => doneIds.has(String(r.RecallID)));
        let continuation: SyncContinuation | null = null;
        const patch: Partial<RecallSyncStateRow> = { lastError: null };
        const doneList = [...doneIds];

        if (!windowDone) {
            continuation = { ...work, offset: doneList.length, doneIds: doneList, seenIds };
        } else if (work.kind === 'incremental' && work.overallEndMs !== undefined && work.endMs < work.overallEndMs) {
            // First half of a split window is in; the second half is still
            // owed and the cursor must not move yet. Done ids carry over:
            // they name records, not positions.
            continuation = {
                ...work, startMs: work.endMs, endMs: work.overallEndMs,
                offset: doneList.length, doneIds: doneList,
            };
        } else if (work.kind === 'incremental') {
            // The whole incremental window is in: only now may the cursor
            // and last-success move. A killed chunk never reaches this line.
            patch.lastPublishCursor = new Date(work.finalCursorMs ?? work.endMs);
            patch.lastSuccessAt = new Date(now());
            patch.recordCount = await refreshRecordCount(db);
        } else {
            // Walk (backfill/reconcile): advance toward the fixed horizon
            // captured when the walk started, growing the window when this
            // payload was small, shrinking when it was near cap.
            const targetMs = work.targetMs ?? work.endMs;
            const nextStart = work.endMs;
            if (nextStart < targetMs) {
                let windowMonths = work.windowMonths || 3;
                if (text.length < MAX_PAYLOAD_BYTES / 4) windowMonths = Math.min(12, windowMonths * 2);
                else if (text.length > MAX_PAYLOAD_BYTES / 2) windowMonths = Math.max(1, Math.floor(windowMonths / 2));
                continuation = {
                    ...work, startMs: nextStart,
                    endMs: Math.min(targetMs, addMonths(nextStart, windowMonths)),
                    offset: 0, doneIds: [], windowMonths, seenIds,
                };
            } else if (work.kind === 'backfill') {
                patch.lastSuccessAt = new Date(now());
                patch.lastPublishCursor = new Date(targetMs);
                patch.lastReconciledAt = new Date(now());
                patch.recordCount = await refreshRecordCount(db);
            } else {
                // Reconcile walk complete: anything stored that the source no
                // longer lists is withdrawn. Seen rows were upserted (which
                // clears withdrawn) as the walk passed them. Each update is
                // fenced on the lease in its own WHERE clause.
                const seen = new Set(seenIds ?? []);
                const storedRows = await db.select({ sourceId: recalls.sourceId }).from(recalls)
                    .where(and(eq(recalls.source, RECALL_SOURCE), eq(recalls.isWithdrawn, false)));
                const missing = storedRows.map((r) => r.sourceId).filter((id) => !seen.has(id));
                for (const sourceId of missing) {
                    const updated = await db.update(recalls)
                        .set({ isWithdrawn: true, updatedAt: new Date(now()) })
                        .where(and(
                            eq(recalls.source, RECALL_SOURCE),
                            eq(recalls.sourceId, sourceId),
                            sql`exists (select 1 from recall_sync_state
                                where source = ${RECALL_SOURCE}
                                  and lock_token = ${token}
                                  and lock_expires_at > ${now()})`,
                        ))
                        .returning({ sourceId: recalls.sourceId });
                    if (updated.length === 0) throw new LockLostError();
                }
                patch.lastReconciledAt = new Date(now());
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
        const released = await releaseLock(db, token, patch, now());
        if (!released.applied) throw new LockLostError();
        logger.info('recall sync chunk', {
            kind: work.kind, examined, processed,
            elapsedMs: Math.round(elapsed()), more: continuation !== null,
        });
        return {
            processed, examined, elapsedMs: elapsed(), more: continuation !== null,
            locked: false, error: null, state: released.state,
        };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        // Failure keeps every cursor exactly where it was; only last_error
        // moves, and only while the lease is still ours. The persisted
        // continuation is untouched, so the retry resumes the same window
        // and replays idempotently past records already committed.
        const released = await releaseLock(db, token, { lastError: message }, now())
            .catch(() => null);
        logger.warn('recall sync chunk failed; cursor unchanged', {
            error: message, processed, examined,
        });
        return {
            processed, examined, elapsedMs: elapsed(), more: false,
            locked: false, error: message, state: released?.state ?? null,
        };
    }
}
