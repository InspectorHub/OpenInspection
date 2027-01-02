/**
 * Persisted state for the recall sync (see `sync.ts` for the sync design):
 * the continuation a chunk hands to the next invocation, the sync-state
 * row, and the compare-and-swap lock that keeps two triggers from writing
 * at once.
 */
import { and, eq, isNull, lt, or, sql } from 'drizzle-orm';
import {
    recalls, recallSyncState, type RecallSource, type RecallSyncStateRow,
} from '../db/schema/recall';
import type { AppDrizzle } from '../route-helpers';
import { logger } from '../logger';

export const RECALL_SOURCE = 'cpsc' as const;

/** Which source a sync-state helper acts on; CPSC unless named. */
export type SyncSource = RecallSource;

const LOCK_TTL_MS = 5 * 60 * 1000;

export interface SyncContinuation {
    kind: 'incremental' | 'backfill' | 'reconcile';
    /** Current window [startMs, endMs] being read. */
    startMs: number;
    endMs: number;
    /**
     * Records of the current window already processed, by source id. The
     * window is re-fetched per chunk and the source can change between
     * fetches, so resume is by identity, never by array position: a
     * record removed upstream must not shift an unprocessed record
     * behind a stored offset.
     */
    doneIds?: string[] | undefined;
    /** Legacy position count, kept in step with doneIds for observability. */
    offset: number;
    /**
     * Walk only: the fixed completion horizon captured when the walk
     * started. Comparing against a fresh now each chunk would keep
     * minting one more final window and the walk would never complete.
     */
    targetMs?: number | undefined;
    /** Walk window size in months, adapted to payload size (backfill/reconcile). */
    windowMonths: number;
    /** Incremental only: cursor value to store when the whole window completes. */
    finalCursorMs?: number | undefined;
    /** Incremental only: end of the whole window when it was split for size. */
    overallEndMs?: number | undefined;
    /** Reconcile only: source ids the source still lists, accumulated over the walk. */
    seenIds?: string[] | undefined;
}

export async function readSyncState(
    db: AppDrizzle, source: SyncSource = RECALL_SOURCE,
): Promise<RecallSyncStateRow | null> {
    const rows = await db.select().from(recallSyncState)
        .where(eq(recallSyncState.source, source)).limit(1);
    return rows[0] ?? null;
}

export async function ensureState(
    db: AppDrizzle, nowMs: number, source: SyncSource = RECALL_SOURCE,
): Promise<RecallSyncStateRow> {
    await db.insert(recallSyncState).values({
        source, recordCount: 0, updatedAt: new Date(nowMs),
    }).onConflictDoNothing();
    const state = await readSyncState(db, source);
    if (!state) throw new Error('recall sync state row could not be created');
    return state;
}

/**
 * Claim the sync lock by compare-and-swap: the update only lands where the
 * lock is absent, expired, or already ours. Two triggers racing (cron tick
 * plus an admin click) therefore produce one worker and one polite no-op,
 * never two writers interleaving continuation state.
 */
export async function claimLock(
    db: AppDrizzle, token: string, nowMs: number, source: SyncSource = RECALL_SOURCE,
): Promise<boolean> {
    const claimed = await db.update(recallSyncState).set({
        lockToken: token,
        lockExpiresAt: new Date(nowMs + LOCK_TTL_MS),
        updatedAt: new Date(nowMs),
    }).where(and(
        eq(recallSyncState.source, source),
        or(
            isNull(recallSyncState.lockToken),
            lt(recallSyncState.lockExpiresAt, new Date(nowMs)),
            eq(recallSyncState.lockToken, token),
        ),
    )).returning({ source: recallSyncState.source });
    return claimed.length > 0;
}

/**
 * Renew our own lease after a long fetch. Succeeds only while the token
 * is still ours: if the lease expired and another chunk took over, the
 * renewal fails and the caller must not write. If nobody took over, the
 * renewal extends the deadline the write fence checks against.
 */
export async function renewLock(
    db: AppDrizzle, token: string, nowMs: number, source: SyncSource = RECALL_SOURCE,
): Promise<boolean> {
    const renewed = await db.update(recallSyncState).set({
        lockExpiresAt: new Date(nowMs + LOCK_TTL_MS),
        updatedAt: new Date(nowMs),
    }).where(and(
        eq(recallSyncState.source, source),
        eq(recallSyncState.lockToken, token),
    )).returning({ source: recallSyncState.source });
    return renewed.length > 0;
}

/**
 * Persist the work about to be attempted, before the fetch and before
 * any notice write, still under our token. A chunk killed after its
 * first committed notice then resumes the same window; without this, a
 * seedless deployment's partial backfill looks like a populated library
 * and the retry switches to incremental sync.
 */
export async function persistContinuation(
    db: AppDrizzle, token: string, work: SyncContinuation, nowMs: number,
    source: SyncSource = RECALL_SOURCE,
): Promise<boolean> {
    const persisted = await db.update(recallSyncState).set({
        continuationJson: JSON.stringify(work),
        backfillCursor: work.kind === 'backfill'
            ? new Date(work.startMs).toISOString().slice(0, 7) : null,
        updatedAt: new Date(nowMs),
    }).where(and(
        eq(recallSyncState.source, source),
        eq(recallSyncState.lockToken, token),
    )).returning({ source: recallSyncState.source });
    return persisted.length > 0;
}

/**
 * A statement that fails unless `token` currently holds an unexpired
 * lease. Placed first in the same D1 batch as a record's writes, it
 * fences those writes atomically: an owner whose lease expired during
 * the fetch and was taken over cannot overwrite the new owner's rows,
 * because the batch aborts on the primary-key conflict this insert
 * raises exactly when the lease is no longer ours. While the lease is
 * ours the SELECT yields no row and nothing is inserted.
 */
export function lockFenceStatement(
    db: AppDrizzle, token: string, nowMs: number, source: SyncSource = RECALL_SOURCE,
) {
    // An insert-select builder, not db.run: it must stay unexecuted until
    // the batch runs, or the fence would be a separate subrequest and
    // the writes it guards would no longer be atomic with it.
    // Insert-select wants every table column, in table order.
    return db.insert(recallSyncState).select(
        db.select({
            source: sql<SyncSource>`${source}`.as('source'),
            lastSuccessAt: sql<Date | null>`null`.as('last_success_at'),
            lastPublishCursor: sql<Date | null>`null`.as('last_publish_cursor'),
            recordCount: sql<number>`0`.as('record_count'),
            lastError: sql<string | null>`null`.as('last_error'),
            lockToken: sql<string | null>`null`.as('lock_token'),
            lockExpiresAt: sql<Date | null>`null`.as('lock_expires_at'),
            backfillCursor: sql<string | null>`null`.as('backfill_cursor'),
            continuationJson: sql<string | null>`null`.as('continuation_json'),
            lastReconciledAt: sql<Date | null>`null`.as('last_reconciled_at'),
            updatedAt: sql<Date>`${nowMs}`.as('updated_at'),
        }).from(recallSyncState).where(sql`not exists (
            select 1 from recall_sync_state
            where source = ${source}
              and lock_token = ${token}
              and lock_expires_at > ${nowMs}
        )`).limit(1),
    );
}

export async function releaseLock(
    db: AppDrizzle, token: string, patch: Partial<RecallSyncStateRow>, nowMs: number,
    source: SyncSource = RECALL_SOURCE,
): Promise<{ state: RecallSyncStateRow | null; applied: boolean }> {
    const released = await db.update(recallSyncState).set({
        ...patch, lockToken: null, lockExpiresAt: null, updatedAt: new Date(nowMs),
    }).where(and(
        eq(recallSyncState.source, source),
        eq(recallSyncState.lockToken, token),
    )).returning({ source: recallSyncState.source });
    return { state: await readSyncState(db, source), applied: released.length > 0 };
}

export function parseContinuation(state: RecallSyncStateRow): SyncContinuation | null {
    if (!state.continuationJson) return null;
    try {
        const parsed = JSON.parse(state.continuationJson) as SyncContinuation;
        if (parsed && typeof parsed.startMs === 'number' && typeof parsed.endMs === 'number') return parsed;
    } catch { /* fall through: a corrupt continuation restarts from state, below */ }
    logger.warn('recall sync continuation was unreadable; restarting from sync state', {});
    return null;
}

export async function refreshRecordCount(
    db: AppDrizzle, source: SyncSource = RECALL_SOURCE,
): Promise<number> {
    const rows = await db.select({ n: sql<number>`count(*)` }).from(recalls)
        .where(and(eq(recalls.source, source), eq(recalls.isWithdrawn, false)));
    return Number(rows[0]?.n ?? 0);
}
