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
import { and, eq, isNull, lt, or, sql } from 'drizzle-orm';
import {
    recalls, recallModels, recallManufacturers, recallSyncState,
    type RecallSyncStateRow,
} from '../db/schema/recall';
import type { AppDrizzle } from '../route-helpers';
import { logger } from '../logger';
import { extractRecall, type ExtractedRecall } from './extract';
import {
    fetchCpscText, parseCpscText, MAX_PAYLOAD_BYTES, type FetchFn,
} from './cpsc';

const RECALL_SOURCE = 'cpsc' as const;
/** No new record starts after this much measured CPU in one invocation. */
const DEFAULT_BUDGET_MS = 6;
/** Hard record cap per chunk: D1 subrequest headroom under the Free limit. */
export const MAX_RECORDS_PER_CHUNK = 40;
const LOCK_TTL_MS = 5 * 60 * 1000;
const OVERLAP_MS = 2 * 24 * 60 * 60 * 1000;
const RECONCILE_INTERVAL_MS = 30 * 24 * 60 * 60 * 1000;
/** CPSC corpus begins 1973; backfill/reconcile walks start there. */
const WALK_START_MS = Date.UTC(1973, 0, 1);

export interface SyncContinuation {
    kind: 'incremental' | 'backfill' | 'reconcile';
    /** Current window [startMs, endMs] being read. */
    startMs: number;
    endMs: number;
    /** Records of the current window already processed (window is re-fetched per chunk). */
    offset: number;
    /** Walk window size in months, adapted to payload size (backfill/reconcile). */
    windowMonths: number;
    /** Incremental only: cursor value to store when the whole window completes. */
    finalCursorMs?: number | undefined;
    /** Incremental only: end of the whole window when it was split for size. */
    overallEndMs?: number | undefined;
    /** Reconcile only: source ids the source still lists, accumulated over the walk. */
    seenIds?: string[] | undefined;
}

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

/** Deterministic row id shared by seed and sync: `<source>:<source_id>`. */
function recallRowId(sourceId: string): string {
    return `${RECALL_SOURCE}:${sourceId}`;
}

export function buildRecallRows(extracted: ExtractedRecall, nowMs: number) {
    const id = recallRowId(extracted.sourceId);
    return {
        recall: {
            id,
            source: RECALL_SOURCE,
            sourceId: extracted.sourceId,
            recallNumber: extracted.recallNumber,
            recallDate: extracted.recallDateMs === null ? null : new Date(extracted.recallDateMs),
            title: extracted.title,
            hazard: extracted.hazard,
            remedy: extracted.remedy,
            consumerContact: extracted.consumerContact,
            url: extracted.url,
            productsJson: JSON.stringify(extracted.products),
            manufacturersJson: JSON.stringify(extracted.manufacturerNames),
            serialRangesJson: JSON.stringify(extracted.serialScope),
            rawJson: JSON.stringify(extracted.raw),
            withdrawn: false,
            createdAt: new Date(nowMs),
            updatedAt: new Date(nowMs),
        },
        models: extracted.models.map((m) => ({
            id: `${id}:${m.kind}:${m.normalized}`,
            recallId: id,
            modelNormalized: m.normalized,
            modelRaw: m.raw,
            matchKind: m.kind,
        })),
        manufacturers: extracted.manufacturerAliases.map((alias) => ({
            id: `${id}:${alias}`,
            recallId: id,
            manufacturerNormalized: alias,
        })),
    };
}

/**
 * Run statements as one D1 batch when the driver supports it (production),
 * sequentially otherwise (better-sqlite3 in unit tests has no batch). One
 * batch per record keeps a record's recall/models/manufacturers atomic and
 * counts as one D1 subrequest.
 */
async function runBatch(db: AppDrizzle, statements: unknown[]): Promise<void> {
    const maybeBatch = (db as { batch?: (s: unknown[]) => Promise<unknown> }).batch;
    if (typeof maybeBatch === 'function') {
        await maybeBatch.call(db, statements);
        return;
    }
    for (const statement of statements) await statement;
}

async function upsertRows(
    db: AppDrizzle, rows: ReturnType<typeof buildRecallRows>,
): Promise<void> {
    const update: Record<string, unknown> = { ...rows.recall };
    delete update.id;
    delete update.createdAt;
    const statements: unknown[] = [
        db.insert(recalls).values(rows.recall).onConflictDoUpdate({
            target: [recalls.source, recalls.sourceId],
            set: update,
        }),
        db.delete(recallModels).where(eq(recallModels.recallId, rows.recall.id)),
        db.delete(recallManufacturers).where(eq(recallManufacturers.recallId, rows.recall.id)),
    ];
    if (rows.models.length > 0) statements.push(db.insert(recallModels).values(rows.models));
    if (rows.manufacturers.length > 0) statements.push(db.insert(recallManufacturers).values(rows.manufacturers));
    await runBatch(db, statements);
}

export async function readSyncState(db: AppDrizzle): Promise<RecallSyncStateRow | null> {
    const rows = await db.select().from(recallSyncState)
        .where(eq(recallSyncState.source, RECALL_SOURCE)).limit(1);
    return rows[0] ?? null;
}

async function ensureState(db: AppDrizzle, nowMs: number): Promise<RecallSyncStateRow> {
    await db.insert(recallSyncState).values({
        source: RECALL_SOURCE, recordCount: 0, updatedAt: new Date(nowMs),
    }).onConflictDoNothing();
    const state = await readSyncState(db);
    if (!state) throw new Error('recall sync state row could not be created');
    return state;
}

/**
 * Claim the sync lock by compare-and-swap: the update only lands where the
 * lock is absent, expired, or already ours. Two triggers racing (cron tick
 * plus an admin click) therefore produce one worker and one polite no-op,
 * never two writers interleaving continuation state.
 */
async function claimLock(db: AppDrizzle, token: string, nowMs: number): Promise<boolean> {
    const claimed = await db.update(recallSyncState).set({
        lockToken: token,
        lockExpiresAt: new Date(nowMs + LOCK_TTL_MS),
        updatedAt: new Date(nowMs),
    }).where(and(
        eq(recallSyncState.source, RECALL_SOURCE),
        or(
            isNull(recallSyncState.lockToken),
            lt(recallSyncState.lockExpiresAt, new Date(nowMs)),
            eq(recallSyncState.lockToken, token),
        ),
    )).returning({ source: recallSyncState.source });
    return claimed.length > 0;
}

async function releaseLock(
    db: AppDrizzle, token: string, patch: Partial<RecallSyncStateRow>, nowMs: number,
): Promise<RecallSyncStateRow | null> {
    await db.update(recallSyncState).set({
        ...patch, lockToken: null, lockExpiresAt: null, updatedAt: new Date(nowMs),
    }).where(and(
        eq(recallSyncState.source, RECALL_SOURCE),
        eq(recallSyncState.lockToken, token),
    ));
    return readSyncState(db);
}

function parseContinuation(state: RecallSyncStateRow): SyncContinuation | null {
    if (!state.continuationJson) return null;
    try {
        const parsed = JSON.parse(state.continuationJson) as SyncContinuation;
        if (parsed && typeof parsed.startMs === 'number' && typeof parsed.endMs === 'number') return parsed;
    } catch { /* fall through: a corrupt continuation restarts from state, below */ }
    logger.warn('recall sync continuation was unreadable; restarting from sync state', {});
    return null;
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

async function refreshRecordCount(db: AppDrizzle): Promise<number> {
    const rows = await db.select({ n: sql<number>`count(*)` }).from(recalls)
        .where(and(eq(recalls.source, RECALL_SOURCE), eq(recalls.withdrawn, false)));
    return Number(rows[0]?.n ?? 0);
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
                    .where(and(eq(recalls.source, RECALL_SOURCE), eq(recalls.withdrawn, false)));
                const missing = storedRows.map((r) => r.sourceId).filter((id) => !seen.has(id));
                for (const sourceId of missing) {
                    await db.update(recalls).set({ withdrawn: true, updatedAt: new Date(nowMs) })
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
