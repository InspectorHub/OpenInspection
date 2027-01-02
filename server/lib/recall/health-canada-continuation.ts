/**
 * Health Canada sync continuation state: the resumable chunk cursor
 * persisted between invocations, plus the byte helpers that carry a
 * UTF-8 sequence split across index slices. Split from
 * `health-canada-sync.ts`, which owns the chunk itself.
 */
import type { RecallSyncStateRow } from '../db/schema/recall';
import { logger } from '../logger';
import type { HcIndexRecord } from './health-canada';

export interface HcContinuation {
    phase: 'index' | 'details';
    /** Next index byte offset to read. */
    offset: number;
    /** Unconsumed tail of the last slice (a record split across slices). */
    tail: string;
    /** Base64 of an incomplete UTF-8 sequence split across slices. */
    tailBytes?: string | undefined;
    /** Stored notice ids to withdraw (archived/reclassified records). */
    withdraw?: string[];
    /** Candidates awaiting their detail page. */
    pending: HcIndexRecord[];
    /** Newest Last-updated covered by this pass, epoch ms. */
    coveredMs: number;
    /** Scan floor: records updated before this are not candidates. */
    floorMs: number;
    /** The index scan reached the end; details may still be queued. */
    indexDone: boolean;
    /** When this pass started scanning; last-success stamps this horizon. */
    scanHorizonMs?: number;
    /** Detail fetches that failed, with attempts so far (bounded retry). */
    failed?: Array<{ record: HcIndexRecord; attempts: number }>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isIndexRecord(value: unknown): value is HcIndexRecord {
    if (!isRecord(value)) return false;
    return ['nid', 'title', 'url', 'organization', 'product', 'issue',
        'whatYouShouldDo', 'category', 'recallClass', 'lastUpdated']
        .every((key) => typeof value[key] === 'string')
        && typeof value.archived === 'boolean';
}

function isFiniteNonNegative(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}


export function parseContinuation(state: RecallSyncStateRow): HcContinuation | null {
    if (!state.continuationJson) return null;
    try {
        const parsed = JSON.parse(state.continuationJson) as Partial<HcContinuation> | null;
        // Every field is validated: a malformed continuation restarts
        // the pass instead of resuming at a nonsense offset or
        // dropping queued detail work silently.
        if (parsed && (parsed.phase === 'index' || parsed.phase === 'details')
            && isFiniteNonNegative(parsed.offset)
            && Number.isInteger(parsed.offset)
            && typeof parsed.tail === 'string'
            && Array.isArray(parsed.pending)
            && parsed.pending.every(isIndexRecord)
            && isFiniteNonNegative(parsed.coveredMs)
            && isFiniteNonNegative(parsed.floorMs)
            && typeof parsed.indexDone === 'boolean'
            && (parsed.tailBytes === undefined
                || (typeof parsed.tailBytes === 'string'
                    && /^[A-Za-z0-9+/]*={0,2}$/.test(parsed.tailBytes)))
            && (parsed.withdraw === undefined
                || (Array.isArray(parsed.withdraw)
                    && parsed.withdraw.every((id) => typeof id === 'string')))
            && (parsed.scanHorizonMs === undefined
                || isFiniteNonNegative(parsed.scanHorizonMs))
            && (parsed.failed === undefined
                || (Array.isArray(parsed.failed)
                    && parsed.failed.every((entry) => isRecord(entry)
                        && isIndexRecord(entry.record)
                        && isFiniteNonNegative(entry.attempts)
                        && Number.isInteger(entry.attempts))))) {
            return {
                phase: parsed.phase, offset: parsed.offset,
                tail: parsed.tail, pending: parsed.pending,
                ...(typeof parsed.tailBytes === 'string'
                    ? { tailBytes: parsed.tailBytes } : {}),
                withdraw: parsed.withdraw ?? [],
                coveredMs: parsed.coveredMs, floorMs: parsed.floorMs,
                indexDone: parsed.indexDone,
                ...(parsed.scanHorizonMs !== undefined
                    ? { scanHorizonMs: parsed.scanHorizonMs } : {}),
                ...(parsed.failed !== undefined ? { failed: parsed.failed } : {}),
            };
        }
    } catch { /* fall through: restart from state */ }
    logger.warn('health canada sync continuation was unreadable; restarting', {});
    return null;
}


/** Split off an incomplete trailing UTF-8 sequence, if the slice ends in one. */
export function splitUtf8Tail(bytes: Uint8Array): { body: Uint8Array; tail: Uint8Array } {
    for (let i = bytes.length - 1; i >= 0 && i >= bytes.length - 4; i--) {
        const b = bytes[i];
        if (b < 0x80) break;
        if (b >= 0xc0) {
            const need = b >= 0xf0 ? 4 : b >= 0xe0 ? 3 : 2;
            if (bytes.length - i < need) {
                return { body: bytes.slice(0, i), tail: bytes.slice(i) };
            }
            break;
        }
    }
    return { body: bytes, tail: new Uint8Array(0) };
}

export function bytesToBase64(bytes: Uint8Array): string {
    let binary = '';
    for (const b of bytes) binary += String.fromCharCode(b);
    return btoa(binary);
}

export function base64ToBytes(text: string | undefined): Uint8Array {
    if (!text) return new Uint8Array(0);
    try {
        return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
    } catch {
        return new Uint8Array(0);
    }
}

