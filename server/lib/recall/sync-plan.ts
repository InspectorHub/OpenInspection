/**
 * Sync work planning (see `sync.ts` for the sync design): what work is
 * owed next, in priority order, and the fixed horizons walks complete
 * against. Kept apart from the chunk runner so each file stays focused.
 */
import { eq, sql } from 'drizzle-orm';
import { recalls, type RecallSyncStateRow } from '../db/schema/recall';
import type { AppDrizzle } from '../route-helpers';
import {
    RECALL_SOURCE, parseContinuation, readSyncState, type SyncContinuation,
} from './sync-state';

const OVERLAP_MS = 2 * 24 * 60 * 60 * 1000;
const RECONCILE_INTERVAL_MS = 30 * 24 * 60 * 60 * 1000;
/** CPSC corpus begins 1973; backfill/reconcile walks start there. */
const WALK_START_MS = Date.UTC(1973, 0, 1);

export function addMonths(ms: number, months: number): number {
    const d = new Date(ms);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1);
}

/** What work is owed, in priority order: finish what started, seedless backfill, daily incremental, monthly reconcile. */
export async function nextWork(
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
export function normalizeWork(work: SyncContinuation, nowMs: number): SyncContinuation {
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

