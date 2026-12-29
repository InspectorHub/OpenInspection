/**
 * Persisted state for the recall sync (see `sync.ts` for the sync design):
 * the continuation a chunk hands to the next invocation, the sync-state
 * row, and the compare-and-swap lock that keeps two triggers from writing
 * at once.
 */
import { and, eq, isNull, lt, or, sql } from 'drizzle-orm';
import {
    recalls, recallSyncState, type RecallSyncStateRow,
} from '../db/schema/recall';
import type { AppDrizzle } from '../route-helpers';
import { logger } from '../logger';

export const RECALL_SOURCE = 'cpsc' as const;
const LOCK_TTL_MS = 5 * 60 * 1000;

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

export async function readSyncState(db: AppDrizzle): Promise<RecallSyncStateRow | null> {
    const rows = await db.select().from(recallSyncState)
        .where(eq(recallSyncState.source, RECALL_SOURCE)).limit(1);
    return rows[0] ?? null;
}

export async function ensureState(db: AppDrizzle, nowMs: number): Promise<RecallSyncStateRow> {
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
export async function claimLock(db: AppDrizzle, token: string, nowMs: number): Promise<boolean> {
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

export async function releaseLock(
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

export function parseContinuation(state: RecallSyncStateRow): SyncContinuation | null {
    if (!state.continuationJson) return null;
    try {
        const parsed = JSON.parse(state.continuationJson) as SyncContinuation;
        if (parsed && typeof parsed.startMs === 'number' && typeof parsed.endMs === 'number') return parsed;
    } catch { /* fall through: a corrupt continuation restarts from state, below */ }
    logger.warn('recall sync continuation was unreadable; restarting from sync state', {});
    return null;
}

export async function refreshRecordCount(db: AppDrizzle): Promise<number> {
    const rows = await db.select({ n: sql<number>`count(*)` }).from(recalls)
        .where(and(eq(recalls.source, RECALL_SOURCE), eq(recalls.isWithdrawn, false)));
    return Number(rows[0]?.n ?? 0);
}
