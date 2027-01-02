/**
 * Health Canada sync: the second source into the same recall library,
 * chunked for the Workers Free 10 ms CPU ceiling. The index is read in
 * byte-range slices (one per invocation), filtered to equipment
 * notices updated since the cursor, and survivors queue as pending
 * detail work; a server ignoring Range is refused rather than parsed
 * whole. Detail pages are fetched a few per invocation; a page that
 * fails is stored brand-only (possible at most) and retried a bounded
 * number of times. The cursor advances only when a full index pass
 * and its detail queue complete; the lock/fence discipline is the
 * shared sync-state machinery, keyed to this source's state row.
 */
import type { RecallSyncStateRow } from '../db/schema/recall';
import type { AppDrizzle } from '../route-helpers';
import { readBoundedResponseBytes } from '../bounded-response';
import { logger } from '../logger';
import { MAX_PAYLOAD_CODE_UNITS } from './cpsc';
import {
    HEALTH_CANADA_OPEN_DATA_URL, HEALTH_CANADA_SOURCE, HEALTH_CANADA_USER_AGENT,
    extractHealthCanada, hcSourceId, isHcCandidate, normalizeHcIndexRecord,
    parseHcDate, parseHcDetailHtml, scanHcIndexObjects,
    type HcIndexRecord,
} from './health-canada';
import { buildRecallRows, upsertRows, withdrawRows } from './sync-rows';
import {
    base64ToBytes, bytesToBase64, parseContinuation, splitUtf8Tail,
    type HcContinuation,
} from './health-canada-continuation';
import {
    claimLock, ensureState, readSyncState, refreshRecordCount, releaseLock,
    renewLock,
} from './sync-state';


/** Index bytes read per invocation (range slice). */
const HC_INDEX_SLICE_BYTES = 256 * 1024;
/** Detail pages fetched per invocation (subrequest headroom). */
export const HC_DETAILS_PER_CHUNK = 5;
/** Pending detail queue cap; beyond it the index scan pauses, not grows. */
const MAX_PENDING = 500;
const OVERLAP_MS = 2 * 24 * 60 * 60 * 1000;
const INCREMENTAL_INTERVAL_MS = 20 * 60 * 60 * 1000;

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
                scanHorizonMs: nowMs,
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
            // 416: the offset is at/past EOF (the final slice filled
            // exactly) — that is the end of the index, not a failure
            // to retry forever at the same offset.
            const pastEnd = response.status === 416;
            if (!response.ok && response.status !== 206 && !pastEnd) {
                throw new Error(`Health Canada open data fetch returned HTTP ${response.status}`);
            }
            // Byte accounting, not code units: a slice of multibyte text
            // is shorter in characters than in bytes, and reading its
            // character length as a short read would end the pass early
            // and advance the cursor past records never scanned.
            // Bound the read: a server ignoring Range answers with the
            // whole index, and consuming it whole is the invocation
            // death the slice exists to prevent. One byte past the
            // slice proves the answer was not the requested range.
            const bounded = pastEnd
                ? { bytes: new Uint8Array(0), truncated: false }
                : await readBoundedResponseBytes(response, sliceBytes + 1);
            if (bounded.truncated || bounded.bytes.byteLength > sliceBytes) {
                throw new Error(
                    'Health Canada open data server ignored the Range request; '
                    + 'refusing to parse the full index in one invocation',
                );
            }
            const slice = bounded.bytes;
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
            const contentRange = response.headers.get('content-range');
            const rangeMatch = contentRange?.match(/bytes\s+(\d+)-(\d+)\/(\d+|\*)/i);
            const atEnd = pastEnd || response.status === 200
                || (rangeMatch && rangeMatch[3] !== '*'
                    ? Number(rangeMatch[2]) + 1 >= Number(rangeMatch[3])
                    : slice.byteLength < sliceBytes);
            const carried = base64ToBytes(work.tailBytes);
            const joined = new Uint8Array(carried.byteLength + slice.byteLength);
            joined.set(carried);
            joined.set(slice, carried.byteLength);
            // A slice boundary can split a multibyte character; the
            // incomplete tail rides to the next slice instead of decoding
            // to a replacement character inside a record.
            const { body, tail: tailBytes } = atEnd
                ? { body: joined, tail: new Uint8Array(0) }
                : splitUtf8Tail(joined);
            work.tailBytes = tailBytes.byteLength > 0
                ? bytesToBase64(tailBytes) : undefined;
            const text = new TextDecoder().decode(body);
            if (text.length > MAX_PAYLOAD_CODE_UNITS && response.status === 200) {
                throw new Error(
                    `Health Canada open data index is ${text.length} code units; `
                    + 'refusing to parse it whole (seed-first: range slices only)',
                );
            }
            const combined = work.tail + text;
            const { records, consumed } = scanHcIndexObjects(combined);
            const pendingById = new Map(work.pending.map((r) => [hcSourceId(r), r]));
            const withdraw = new Set(work.withdraw ?? []);
            const consider = (record: HcIndexRecord) => {
                const updatedMs = parseHcDate(record.lastUpdated) ?? 0;
                if (updatedMs > work.coveredMs) work.coveredMs = updatedMs;
                if (updatedMs < work.floorMs) return;
                const rowId = `${HEALTH_CANADA_SOURCE}:${record.nid || hcSourceId(record)}`;
                if (isHcCandidate(record)) {
                    pendingById.set(hcSourceId(record), record);
                    withdraw.delete(rowId);
                } else if (work.floorMs > 0) {
                    // Archived or reclassified since the last pass: a
                    // stored row must stop matching, not just stop
                    // updating. (First pass has no stored rows to
                    // withdraw, and every food notice in the index
                    // would queue a no-op.)
                    withdraw.add(rowId);
                    pendingById.delete(hcSourceId(record));
                }
            };
            for (const raw of records) {
                examined++;
                const record = normalizeHcIndexRecord(raw);
                if (record) consider(record);
            }
            work.pending = [...pendingById.values()];
            work.withdraw = [...withdraw];
            work.tail = combined.slice(consumed);
            work.offset += slice.byteLength;
            if (atEnd) {
                // Flush any record the tail still completes.
                const tailScan = scanHcIndexObjects(work.tail);
                for (const raw of tailScan.records) {
                    const record = normalizeHcIndexRecord(raw);
                    if (record) consider(record);
                }
                work.pending = [...pendingById.values()];
                work.withdraw = [...withdraw];
                work.tail = '';
                work.tailBytes = undefined;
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
        // Failed details retry in later chunks (bounded attempts)
        // instead of waiting for the index record to change: a
        // transient fetch failure must not leave a brand-only row
        // standing for a definite recall.
        const failedQueue = work.failed ?? [];
        const fromFailed = work.pending.length === 0;
        const batchEntries = fromFailed
            ? failedQueue.slice(0, detailsPerChunk)
                .map((entry) => ({ record: entry.record, attempts: entry.attempts }))
            : work.pending.slice(0, detailsPerChunk)
                .map((record) => ({ record, attempts: 0 }));
        const batch = batchEntries.map((entry) => entry.record);
        const stillFailed: Array<{ record: HcIndexRecord; attempts: number }> = [];
        for (const { record, attempts } of batchEntries) {
            examined++;
            let detail = null;
            try {
                // The URL comes from the index payload: only the
                // Health Canada recalls host over HTTPS is fetched,
                // never an arbitrary address the payload names.
                const detailUrl = new URL(record.url);
                if (detailUrl.protocol !== 'https:'
                    || detailUrl.hostname !== 'recalls-rappels.canada.ca') {
                    throw new Error('detail URL outside the Health Canada recalls host');
                }
                const response = await fetchFn(detailUrl.toString(), {
                    headers: {
                        'user-agent': HEALTH_CANADA_USER_AGENT,
                        accept: 'text/html',
                    },
                });
                if (response.ok) {
                    const { bytes, truncated } = await readBoundedResponseBytes(
                        response, MAX_PAYLOAD_CODE_UNITS * 4,
                    );
                    if (!truncated) {
                        detail = parseHcDetailHtml(new TextDecoder().decode(bytes));
                    }
                }
            } catch {
                detail = null;
            }
            if (!detail && attempts + 1 < 3) {
                stillFailed.push({ record, attempts: attempts + 1 });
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
        if (fromFailed) {
            work.failed = [...failedQueue.slice(batch.length), ...stillFailed];
        } else {
            work.pending = work.pending.slice(batch.length);
            work.failed = [...failedQueue, ...stillFailed];
        }

        // Withdrawals drain in bounded batches under the same lock, so a
        // pass never completes with archived notices still matching.
        if (work.pending.length === 0 && (work.withdraw?.length ?? 0) > 0) {
            const ids = (work.withdraw ?? []).slice(0, 90);
            try {
                await withdrawRows(db, ids, {
                    token, nowMs: now(), source: HEALTH_CANADA_SOURCE,
                });
            } catch (err) {
                const current = await readSyncState(db, HEALTH_CANADA_SOURCE)
                    .catch(() => null);
                if (current && current.lockToken !== token) throw new LockLostError();
                throw err;
            }
            work.withdraw = (work.withdraw ?? []).slice(ids.length);
            processed += ids.length;
        }

        if (work.pending.length > 0 || (work.failed?.length ?? 0) > 0
            || (work.withdraw?.length ?? 0) > 0
            || !work.indexDone) {
            // Queue drained but the index scan paused at the pending cap:
            // resume scanning where it left off.
            if (work.pending.length === 0 && (work.failed?.length ?? 0) === 0
                && (work.withdraw?.length ?? 0) === 0) work.phase = 'index';
            const stateAfter = await persist(work, { lastError: null });
            return {
                processed, examined, elapsedMs: elapsed(), more: true,
                locked: false, error: null, state: stateAfter,
            };
        }

        // Pass complete: only now do cursor and last-success move. The
        // cursor is the newest notice date covered; last-success is
        // when the scan ran (its horizon), so a library whose newest
        // notice is old does not read stale right after a good pass.
        const coveredMs = work.coveredMs > 0 ? work.coveredMs : now();
        const stateAfter = await persist(null, {
            lastError: null,
            lastPublishCursor: new Date(coveredMs),
            lastSuccessAt: new Date(Math.min(work.scanHorizonMs ?? now(), now())),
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
