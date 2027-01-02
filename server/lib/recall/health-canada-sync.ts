/**
 * Health Canada sync: the second source into the same recall library,
 * chunked for the Workers Free 10 ms CPU ceiling.
 *
 * ── Seed-first, then small increments ───────────────────────────────────────
 * The open-data index holds tens of thousands of records. Parsing it whole
 * in one invocation is exactly what the free tier cannot do, and this sync
 * never tries:
 *
 *  - Index phase: the index is read in byte-range slices (one slice per
 *    invocation). Each slice is scanned for complete records
 *    (`scanHcIndexObjects`), filtered to consumer-product equipment
 *    notices updated since the cursor, and the survivors queue as pending
 *    detail work in the continuation. A server that ignores Range and
 *    answers with the whole file is refused when the body is oversized —
 *    the old library keeps serving (seed rows or the last good sync)
 *    rather than the invocation dying mid-parse. That is the seed-first
 *    posture: correctness never depends on one big parse.
 *  - Detail phase: a few detail pages per invocation (subrequest budget),
 *    each parsed for its model table and upserted into the same tables
 *    with source='health_canada'. A page that fails to fetch or parse is
 *    stored brand-only — possible at most, never a definite recall — and
 *    is not retried until its index record next changes.
 *
 * The cursor is the newest "Last updated" the index scan has covered,
 * minus a 2-day overlap at scan time (the CPSC discipline). It advances
 * only when a full index pass AND its detail queue complete; a killed
 * chunk replays idempotently. The lock/fence discipline is the shared
 * sync-state machinery, keyed to this source's own state row.
 */
import type { RecallSyncStateRow } from '../db/schema/recall';
import type { AppDrizzle } from '../route-helpers';
import { logger } from '../logger';
import { MAX_PAYLOAD_CODE_UNITS } from './cpsc';
import {
    HEALTH_CANADA_OPEN_DATA_URL, HEALTH_CANADA_SOURCE, HEALTH_CANADA_USER_AGENT,
    extractHealthCanada, hcSourceId, isHcCandidate, normalizeHcIndexRecord,
    parseHcDate, parseHcDetailHtml, scanHcIndexObjects,
    type HcIndexRecord,
} from './health-canada';
import { buildRecallRows, upsertRows } from './sync-rows';
import {
    claimLock, ensureState, readSyncState, refreshRecordCount, releaseLock,
    renewLock,
} from './sync-state';

export { HEALTH_CANADA_SOURCE };

/** Index bytes read per invocation (range slice). */
export const HC_INDEX_SLICE_BYTES = 256 * 1024;
/** Detail pages fetched per invocation (subrequest headroom). */
export const HC_DETAILS_PER_CHUNK = 5;
/** Pending detail queue cap; beyond it the index scan pauses, not grows. */
const MAX_PENDING = 500;
const OVERLAP_MS = 2 * 24 * 60 * 60 * 1000;
const INCREMENTAL_INTERVAL_MS = 20 * 60 * 60 * 1000;

interface HcContinuation {
    phase: 'index' | 'details';
    /** Next index byte offset to read. */
    offset: number;
    /** Unconsumed tail of the last slice (a record split across slices). */
    tail: string;
    /** Candidates awaiting their detail page. */
    pending: HcIndexRecord[];
    /** Newest Last-updated covered by this pass, epoch ms. */
    coveredMs: number;
    /** Scan floor: records updated before this are not candidates. */
    floorMs: number;
    /** The index scan reached the end; details may still be queued. */
    indexDone: boolean;
}

export interface HcSyncDeps {
    db: AppDrizzle;
    /** Fetch with headers (Range / User-Agent). Defaults to global fetch. */
    fetchFn?: (url: string, init?: RequestInit) => Promise<Response>;
    now?: () => number;
    sliceBytes?: number;
    detailsPerChunk?: number;
}

export interface HcSyncChunkResult {
    processed: number;
    examined: number;
    elapsedMs: number;
    more: boolean;
    locked: boolean;
    error: string | null;
    state: RecallSyncStateRow | null;
}

function parseContinuation(state: RecallSyncStateRow): HcContinuation | null {
    if (!state.continuationJson) return null;
    try {
        const parsed = JSON.parse(state.continuationJson) as Partial<HcContinuation> | null;
        if (parsed && (parsed.phase === 'index' || parsed.phase === 'details')
            && typeof parsed.offset === 'number' && Array.isArray(parsed.pending)
            && typeof parsed.coveredMs === 'number'
            && typeof parsed.floorMs === 'number') {
            return {
                phase: parsed.phase, offset: parsed.offset,
                tail: parsed.tail ?? '', pending: parsed.pending,
                coveredMs: parsed.coveredMs, floorMs: parsed.floorMs,
                indexDone: parsed.indexDone ?? false,
            };
        }
    } catch { /* fall through: restart from state */ }
    logger.warn('health canada sync continuation was unreadable; restarting', {});
    return null;
}

/** Is a Health Canada chunk owed? The cron probe: one state read. */
export async function healthCanadaSyncDue(db: AppDrizzle, nowMs: number): Promise<boolean> {
    const state = await readSyncState(db, HEALTH_CANADA_SOURCE);
    if (!state) return true;
    if (state.continuationJson) return true;
    return state.lastSuccessAt === null
        || nowMs - state.lastSuccessAt.getTime() >= INCREMENTAL_INTERVAL_MS;
}

class LockLostError extends Error {
    constructor() {
        super('health canada sync lock was lost to another chunk');
        this.name = 'LockLostError';
    }
}

/** Run one bounded Health Canada sync chunk. Safe to call concurrently. */
export async function runHealthCanadaSyncChunk(
    deps: HcSyncDeps,
): Promise<HcSyncChunkResult> {
    const db = deps.db;
    const fetchFn = deps.fetchFn
        ?? ((url: string, init?: RequestInit) => fetch(url, init));
    const now = deps.now ?? (() => Date.now());
    const sliceBytes = deps.sliceBytes ?? HC_INDEX_SLICE_BYTES;
    const detailsPerChunk = deps.detailsPerChunk ?? HC_DETAILS_PER_CHUNK;
    const startedAt = performance.now();
    const elapsed = () => performance.now() - startedAt;
    const nowMs = now();
    const token = crypto.randomUUID();
    let processed = 0;
    let examined = 0;

    const initial = await ensureState(db, nowMs, HEALTH_CANADA_SOURCE);
    if (!(await claimLock(db, token, nowMs, HEALTH_CANADA_SOURCE))) {
        return {
            processed: 0, examined: 0, elapsedMs: elapsed(), more: false,
            locked: true, error: null, state: initial,
        };
    }

    try {
        const state = (await readSyncState(db, HEALTH_CANADA_SOURCE)) ?? initial;
        let work = parseContinuation(state);
        if (!work) {
            const due = state.lastSuccessAt === null
                || nowMs - state.lastSuccessAt.getTime() >= INCREMENTAL_INTERVAL_MS;
            if (!due) {
                const released = await releaseLock(db, token, {}, nowMs, HEALTH_CANADA_SOURCE);
                return {
                    processed: 0, examined: 0, elapsedMs: elapsed(), more: false,
                    locked: false, error: null, state: released.state,
                };
            }
            const cursorMs = state.lastPublishCursor?.getTime() ?? null;
            work = {
                phase: 'index',
                offset: 0,
                tail: '',
                pending: [],
                coveredMs: cursorMs ?? 0,
                // First pass (no cursor) covers the whole index in slices;
                // later passes only queue records changed since the cursor.
                floorMs: cursorMs === null ? 0 : cursorMs - OVERLAP_MS,
                indexDone: false,
            };
        }

        const persist = async (next: HcContinuation | null, patch: Partial<RecallSyncStateRow> = {}) => {
            const released = await releaseLock(db, token, {
                ...patch,
                continuationJson: next ? JSON.stringify(next) : null,
            }, now(), HEALTH_CANADA_SOURCE);
            if (!released.applied) throw new LockLostError();
            return released.state;
        };

        if (work.phase === 'index' && work.pending.length < MAX_PENDING) {
            const end = work.offset + sliceBytes - 1;
            const response = await fetchFn(HEALTH_CANADA_OPEN_DATA_URL, {
                headers: {
                    range: `bytes=${work.offset}-${end}`,
                    'user-agent': HEALTH_CANADA_USER_AGENT,
                    accept: 'application/json',
                },
            });
            if (!response.ok && response.status !== 206) {
                throw new Error(`Health Canada open data fetch returned HTTP ${response.status}`);
            }
            const text = await response.text();
            if (!(await renewLock(db, token, now(), HEALTH_CANADA_SOURCE))) {
                throw new LockLostError();
            }
            // Range ignored and the whole index came back: refuse to parse
            // it in this invocation. The previous library (seed or last
            // good sync) keeps serving; the error says why.
            if (response.status === 200 && work.offset > 0) {
                throw new Error(
                    'Health Canada open data server ignored the Range request; '
                    + 'refusing to parse the full index in one invocation',
                );
            }
            if (text.length > MAX_PAYLOAD_CODE_UNITS && response.status === 200) {
                throw new Error(
                    `Health Canada open data index is ${text.length} code units; `
                    + 'refusing to parse it whole (seed-first: range slices only)',
                );
            }
            const combined = work.tail + text;
            const { records, consumed } = scanHcIndexObjects(combined);
            const pendingById = new Map(work.pending.map((r) => [hcSourceId(r), r]));
            for (const raw of records) {
                examined++;
                const record = normalizeHcIndexRecord(raw);
                if (!record) continue;
                const updatedMs = parseHcDate(record.lastUpdated) ?? 0;
                if (updatedMs > work.coveredMs) work.coveredMs = updatedMs;
                if (updatedMs < work.floorMs) continue;
                if (!isHcCandidate(record)) continue;
                pendingById.set(hcSourceId(record), record);
            }
            work.pending = [...pendingById.values()];
            work.tail = combined.slice(consumed);
            // A short read is the end of the index; a full slice means more
            // bytes follow. (A 200 whole-file answer small enough to parse
            // is also the end.)
            const atEnd = response.status === 200 || text.length < sliceBytes;
            work.offset += sliceBytes;
            if (atEnd) {
                // Flush any record the tail still completes.
                const tailScan = scanHcIndexObjects(work.tail);
                for (const raw of tailScan.records) {
                    const record = normalizeHcIndexRecord(raw);
                    if (!record) continue;
                    const updatedMs = parseHcDate(record.lastUpdated) ?? 0;
                    if (updatedMs > work.coveredMs) work.coveredMs = updatedMs;
                    if (updatedMs >= work.floorMs && isHcCandidate(record)) {
                        work.pending = [...new Map(
                            [...work.pending, record].map((r) => [hcSourceId(r), r]),
                        ).values()];
                    }
                }
                work.tail = '';
                work.indexDone = true;
                work.phase = 'details';
            }
            const stateAfter = await persist(work, { lastError: null });
            return {
                processed, examined, elapsedMs: elapsed(), more: true,
                locked: false, error: null, state: stateAfter,
            };
        }

        // Detail phase (or index paused at the pending cap): fetch a few
        // detail pages, parse, upsert. Failures store brand-only.
        work.phase = 'details';
        const batch = work.pending.slice(0, detailsPerChunk);
        for (const record of batch) {
            examined++;
            let detail = null;
            try {
                const response = await fetchFn(record.url, {
                    headers: {
                        'user-agent': HEALTH_CANADA_USER_AGENT,
                        accept: 'text/html',
                    },
                });
                if (response.ok) {
                    const html = await response.text();
                    if (html.length <= MAX_PAYLOAD_CODE_UNITS * 4) {
                        detail = parseHcDetailHtml(html);
                    }
                }
            } catch {
                detail = null; // brand-only row; retried when the record changes
            }
            const extracted = extractHealthCanada(record, detail);
            const rows = buildRecallRows(extracted, now(), HEALTH_CANADA_SOURCE);
            try {
                await upsertRows(db, rows, {
                    token, nowMs: now(), source: HEALTH_CANADA_SOURCE,
                });
            } catch (err) {
                const current = await readSyncState(db, HEALTH_CANADA_SOURCE)
                    .catch(() => null);
                if (current && current.lockToken !== token) throw new LockLostError();
                throw err;
            }
            processed++;
        }
        work.pending = work.pending.slice(batch.length);

        if (work.pending.length > 0 || !work.indexDone) {
            // Queue drained but the index scan paused at the pending cap:
            // resume scanning where it left off.
            if (work.pending.length === 0) work.phase = 'index';
            const stateAfter = await persist(work, { lastError: null });
            return {
                processed, examined, elapsedMs: elapsed(), more: true,
                locked: false, error: null, state: stateAfter,
            };
        }

        // Pass complete: only now do cursor and last-success move, stamping
        // the covered horizon, not the completion time.
        const coveredMs = work.coveredMs > 0 ? work.coveredMs : now();
        const stateAfter = await persist(null, {
            lastError: null,
            lastPublishCursor: new Date(coveredMs),
            lastSuccessAt: new Date(Math.min(coveredMs, now())),
            recordCount: await refreshRecordCount(db, HEALTH_CANADA_SOURCE),
        });
        logger.info('health canada sync pass complete', {
            processed, examined, elapsedMs: Math.round(elapsed()),
        });
        return {
            processed, examined, elapsedMs: elapsed(), more: false,
            locked: false, error: null, state: stateAfter,
        };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const released = await releaseLock(
            db, token, { lastError: message }, now(), HEALTH_CANADA_SOURCE,
        ).catch(() => null);
        logger.warn('health canada sync chunk failed; cursor unchanged', {
            error: message, processed, examined,
        });
        return {
            processed, examined, elapsedMs: elapsed(), more: false,
            locked: false, error: message, state: released?.state ?? null,
        };
    }
}
