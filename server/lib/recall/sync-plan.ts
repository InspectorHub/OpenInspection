/**
 * Sync work planning (see `sync.ts` for the sync design): what work is
 * owed next, in priority order, and the fixed horizons walks complete
 * against. Kept apart from the chunk runner so each file stays focused.
 *
 * Priority is continuation, then seedless backfill, then daily
 * incremental, then monthly reconciliation. That order alone would
 * starve reconciliation: the daily job always finds incremental work
 * due (20 hours) before it ever reaches the reconcile branch. The
 * chunk runner therefore schedules owed follow-up work explicitly
 * when a chunk completes (`followUpWork` below) and reports
 * `more: true`, so the consumer re-enqueues it immediately instead of
 * waiting for a daily tick that would pick incremental again.
 */
import { eq, sql } from 'drizzle-orm';
import { recalls, type RecallSyncStateRow } from '../db/schema/recall';
import type { AppDrizzle } from '../route-helpers';
import {
    RECALL_SOURCE, parseContinuation, readSyncState, type SyncContinuation,
} from './sync-state';

const OVERLAP_MS = 2 * 24 * 60 * 60 * 1000;
const INCREMENTAL_INTERVAL_MS = 20 * 60 * 60 * 1000;
const RECONCILE_INTERVAL_MS = 30 * 24 * 60 * 60 * 1000;
/** CPSC corpus begins 1973; backfill/reconcile walks start there. */
const WALK_START_MS = Date.UTC(1973, 0, 1);

export function addMonths(ms: number, months: number): number {
    const d = new Date(ms);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1);
}

/** Incremental work from a publish cursor (minus the overlap) to now. */
function incrementalWork(cursorMs: number | null, nowMs: number): SyncContinuation {
    const startMs = cursorMs === null ? nowMs - OVERLAP_MS : cursorMs - OVERLAP_MS;
    return {
        kind: 'incremental', startMs, endMs: nowMs, offset: 0, doneIds: [],
        windowMonths: 0, finalCursorMs: nowMs,
    };
}

/** A reconciliation walk against the horizon captured now. */
function reconcileWork(nowMs: number): SyncContinuation {
    return {
        kind: 'reconcile', startMs: WALK_START_MS,
        endMs: addMonths(WALK_START_MS, 3), offset: 0, doneIds: [],
        windowMonths: 3, seenIds: [], targetMs: nowMs,
    };
}

/** Is an incremental window owed, given the covered horizon? */
function incrementalDue(lastSuccessMs: number | null, nowMs: number): boolean {
    return lastSuccessMs === null || nowMs - lastSuccessMs >= INCREMENTAL_INTERVAL_MS;
}

/** Is monthly reconciliation owed? */
function reconcileDue(lastReconciledMs: number | null, nowMs: number): boolean {
    return lastReconciledMs === null
        || nowMs - lastReconciledMs >= RECONCILE_INTERVAL_MS;
}

/**
 * Work owed immediately after a chunk completes, or null. Catch-up
 * incremental comes first (the library's freshness), then overdue
 * reconciliation; the catch-up chunk's own completion re-checks
 * reconciliation, so both run even when both are owed. `coveredMs`
 * is the horizon the completed chunk actually covered — a resumed
 * walk or window can complete days after its horizon, and the gap
 * to now is then owed as catch-up, not papered over by stamping the
 * completion time as the data date.
 */
export function followUpWork(opts: {
    coveredMs: number;
    lastReconciledMs: number | null;
    nowMs: number;
}): SyncContinuation | null {
    if (incrementalDue(opts.coveredMs, opts.nowMs)) {
        return incrementalWork(opts.coveredMs, opts.nowMs);
    }
    if (reconcileDue(opts.lastReconciledMs, opts.nowMs)) {
        return reconcileWork(opts.nowMs);
    }
    return null;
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

    if (incrementalDue(state.lastSuccessAt?.getTime() ?? null, nowMs)) {
        return incrementalWork(state.lastPublishCursor?.getTime() ?? null, nowMs);
    }

    if (reconcileDue(state.lastReconciledAt?.getTime() ?? null, nowMs)
        && state.lastSuccessAt !== null) {
        return reconcileWork(nowMs);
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
    if (incrementalDue(state.lastSuccessAt?.getTime() ?? null, nowMs)) return true;
    return reconcileDue(state.lastReconciledAt?.getTime() ?? null, nowMs);
}
