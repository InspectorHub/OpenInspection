/**
 * The progress and retry reporting a watcher (and a resume) needs (#516):
 * every progress event carries what has settled so far — the ids, the
 * held-back rows, the refused writes, the applied/skipped counts — plus how
 * many requests have gone out and how long the run has been going, and a part
 * that fails reports its retry before it waits.
 */
import { describe, it, expect } from 'vitest';
import {
    estimateSubrequests, readPackageSummary, runImport,
    type ImportProgressEvent, type PartRetryInfo,
} from '@core/offline-package';
import { makeCase } from '../helpers/offline-package-cases';
import { confirmedFor, harness, refusal } from '../helpers/offline-package-harness';

const package5 = makeCase({ inspections: 5, creates: [2], photos: { 0: 1, 3: 2 }, updates: { 1: 1, 2: 1 } });

describe('runImport progress events (#516)', () => {
    it('the final event carries everything a resume needs: settled ids and rows, requests, elapsed time', async () => {
        const h = harness((_n, ids, bytes) => (ids.includes('insp-1')
            ? refusal(404, 'NOT_FOUND', { inspectionId: 'insp-1' })
            : confirmedFor(bytes, { skipped: 1 })));
        const events: ImportProgressEvent[] = [];
        const report = await runImport(package5.zip, h.send, {
            ...h.options,
            onProgress: (p) => events.push(p),
        });
        expect(report.imported).toEqual(['insp-0', 'insp-2', 'insp-3', 'insp-4']);
        expect(report.heldBack).toEqual([{ id: 'insp-1', reason: 'not_found', status: 404, code: 'NOT_FOUND' }]);
        const last = events.at(-1)!;
        expect(last.importedIds).toEqual(report.imported);
        expect(last.heldBackRows).toEqual(report.heldBack);
        expect(last.imported).toBe(4);
        expect(last.heldBack).toBe(1);
        expect(last.imported + last.heldBack).toBe(5);
        // Two units settled: the refused whole package, then the rest without insp-1.
        expect(last.settled).toBe(2);
        expect(last.pending).toBe(0);
        expect(last.requests).toBe(report.requests);
        expect(last.applied).toBe(report.applied);
        expect(last.skipped).toBe(report.skipped);
        expect(last.needsAttention).toEqual([]);
        expect(last.elapsedMs).toBeGreaterThanOrEqual(0);
        // Every event is monotone: nothing settles twice.
        for (let i = 1; i < events.length; i++) {
            expect(events[i]!.settled).toBeGreaterThanOrEqual(events[i - 1]!.settled);
        }
    });

    it('a refused queued write reaches the progress event as needsAttention', async () => {
        const failed = [{ idempotencyKey: 'k-update-insp-1-0', op: 'inspection.update', inspectionId: 'insp-1', status: 422 }];
        const h = harness((_n, _ids, bytes) => confirmedFor(bytes, { failed }));
        const events: ImportProgressEvent[] = [];
        const report = await runImport(package5.zip, h.send, { ...h.options, onProgress: (p) => events.push(p) });
        expect(report.needsAttention).toHaveLength(1);
        expect(events.at(-1)!.needsAttention).toEqual(report.needsAttention);
    });

    it('a part that fails reports its retry, with the attempt and the max, before it waits', async () => {
        let calls = 0;
        const h = harness((_n, _ids, bytes) => {
            calls++;
            return calls === 1 ? 'throw' : confirmedFor(bytes);
        });
        const retries: PartRetryInfo[] = [];
        await runImport(package5.zip, h.send, { ...h.options, onPartRetry: (info) => retries.push(info) });
        expect(retries).toHaveLength(1);
        expect(retries[0]).toEqual({ attempt: 1, maxAttempts: 5, waitingForKey: false, delayMs: 1000 });
    });

    it('a 409 key conflict reports a retry that waits for the other import, not a plain backoff', async () => {
        const h = harness((n, _ids, bytes) => (n === 1
            ? refusal(409, 'CONFLICT', { reason: 'idempotency_in_flight' })
            : confirmedFor(bytes)));
        const retries: PartRetryInfo[] = [];
        await runImport(package5.zip, h.send, { ...h.options, onPartRetry: (info) => retries.push(info) });
        expect(retries).toHaveLength(1);
        expect(retries[0]!.waitingForKey).toBe(true);
        expect(retries[0]!.delayMs).toBe(1000);
    });
});

describe('readPackageSummary sizes and the estimate (#516)', () => {
    it('reports the unpacked and photo sizes without inflating the package', () => {
        const summary = readPackageSummary(package5.zip);
        // The fixture's photos are tiny and random, so the zip (headers
        // included) is larger than the unpacked bytes; the invariant is that
        // the sizes are read from the directory, not guessed from the file.
        expect(summary.uncompressedBytes).toBeGreaterThan(0);
        expect(summary.photoBytes).toBeGreaterThan(0);
        expect(summary.photoBytes).toBeLessThan(summary.uncompressedBytes);
        expect(summary.counts.photos).toBe(3);
    });

    it('estimates the server work from the counts, matching the budget formula', () => {
        // 70 + 22 per inspection + 20 per outbox write + 3 per photo.
        expect(estimateSubrequests({ inspections: 8, outbox: 20, photos: 50 })).toBe(70 + 22 * 8 + 20 * 20 + 3 * 50);
        expect(estimateSubrequests({ inspections: 0, outbox: 0, photos: 0 })).toBe(70);
        const summary = readPackageSummary(package5.zip);
        // 5 inspections, 3 outbox writes (1 create + 2 updates), 3 photos.
        expect(estimateSubrequests({ inspections: summary.counts.inspections, outbox: summary.counts.writes, photos: summary.counts.photos })).toBe(70 + 22 * 5 + 20 * 3 + 3 * 3);
    });
});
