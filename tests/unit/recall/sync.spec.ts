/**
 * Recall sync chunking, cursor discipline and failure behaviour, with a
 * stubbed fetch. The claims under test are the free-tier ones: a chunk
 * stops starting records when its measured budget is spent, an oversized
 * window is split before it is parsed, and a failed or killed chunk leaves
 * the library and every cursor exactly where they were.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb } from '../db';
import {
    recalls, recallModels, recallManufacturers, recallSyncState,
} from '../../../server/lib/db/schema/recall';
import {
    runRecallSyncChunk, readSyncState,
} from '../../../server/lib/recall/sync';
import type { CpscRecord } from '../../../server/lib/recall/extract';
import type { AppDrizzle } from '../../../server/lib/route-helpers';

const NOW = Date.UTC(2026, 11, 29, 12, 0, 0);
const DAY = 24 * 60 * 60 * 1000;

function record(id: number, overrides: Partial<CpscRecord> = {}): CpscRecord {
    return {
        RecallID: id,
        RecallNumber: String(30000 + id),
        RecallDate: '2026-12-20T00:00:00',
        LastPublishDate: '2026-12-28T00:00:00',
        Title: `Acme Recalls Refrigerators ${id} Due to Fire Hazard`,
        Description: `This recall involves Acme refrigerators with model number ACME${id}.`,
        URL: 'https://example.invalid/recall',
        ConsumerContact: null,
        Products: [{ Name: 'Acme Refrigerators', Model: '', Type: 'Refrigerators' }],
        Manufacturers: [{ Name: 'Acme Appliances Inc., of Nowhere' }],
        Hazards: [{ Name: 'Fire hazard.' }],
        Remedies: [{ Name: 'Stop using.' }],
        Images: [],
        ...overrides,
    };
}

function jsonResponse(body: unknown): Response {
    return new Response(JSON.stringify(body), {
        status: 200, headers: { 'content-type': 'application/json' },
    });
}

describe('recall sync', () => {
    let db: AppDrizzle;
    let urls: string[];

    beforeEach(async () => {
        const test = createTestDb();
        db = test.db as unknown as AppDrizzle;
        await db.delete(recallModels);
        await db.delete(recallManufacturers);
        await db.delete(recalls);
        await db.delete(recallSyncState);
        urls = [];
    });

    async function seedState(opts: {
        lastSuccessAt?: number | null;
        cursor?: number | null;
        lastReconciledAt?: number | null;
        lockToken?: string | null;
        lockExpiresAt?: number | null;
    } = {}) {
        await db.insert(recallSyncState).values({
            source: 'cpsc',
            lastSuccessAt: opts.lastSuccessAt === undefined
                ? new Date(NOW - DAY) : (opts.lastSuccessAt === null ? null : new Date(opts.lastSuccessAt)),
            lastPublishCursor: opts.cursor === undefined
                ? new Date(NOW - DAY) : (opts.cursor === null ? null : new Date(opts.cursor)),
            recordCount: 0,
            lockToken: opts.lockToken ?? null,
            lockExpiresAt: opts.lockExpiresAt ? new Date(opts.lockExpiresAt) : null,
            lastReconciledAt: opts.lastReconciledAt === undefined
                ? new Date(NOW - DAY) : (opts.lastReconciledAt === null ? null : new Date(opts.lastReconciledAt)),
            updatedAt: new Date(NOW),
        });
    }

    const fetchReturning = (body: unknown) => async (url: string) => {
        urls.push(url);
        return jsonResponse(body);
    };

    it('incremental chunk upserts, then advances cursor and last-success', async () => {
        await seedState();
        // budgetMs is raised here: this spec asserts cursor discipline, not
        // the budget (a cold isolate's first extract can spend 6 ms on JIT
        // alone, which the adaptive spec covers with a fake clock).
        const result = await runRecallSyncChunk({
            db, now: () => NOW, budgetMs: 60_000,
            fetchFn: fetchReturning([record(1), record(2)]),
        });
        expect(result.error).toBeNull();
        expect(result.processed).toBe(2);
        expect(result.more).toBe(false);
        const state = await readSyncState(db);
        expect(state?.lastSuccessAt?.getTime()).toBe(NOW);
        expect(state?.lastPublishCursor?.getTime()).toBe(NOW);
        expect(state?.recordCount).toBe(2);
        // Only known parameters, LastPublishDate window with the 2-day overlap.
        const url = new URL(urls[0]);
        expect([...url.searchParams.keys()].sort()).toEqual(
            ['LastPublishDateEnd', 'LastPublishDateStart', 'format']);
        expect(url.searchParams.get('LastPublishDateStart')).toBe('2026-12-26');
    });

    it('replaying the same window is idempotent', async () => {
        await seedState();
        const fetchFn = fetchReturning([record(1)]);
        await runRecallSyncChunk({ db, now: () => NOW, fetchFn });
        await db.update(recallSyncState).set({ lastSuccessAt: new Date(NOW - DAY) });
        await runRecallSyncChunk({ db, now: () => NOW, fetchFn });
        expect(await db.select().from(recalls)).toHaveLength(1);
        expect(await db.select().from(recallModels)).toHaveLength(1);
    });

    it('adaptive budget stops starting records and persists the offset', async () => {
        await seedState();
        let tick = 0;
        const result = await runRecallSyncChunk({
            db, now: () => NOW,
            fetchFn: fetchReturning([record(1), record(2), record(3), record(4)]),
            // Each clock read advances 2 ms. Measured segments: parse (2 ms)
            // + record 1 extract/build (2 ms) + record 2 (2 ms) spends the
            // 6 ms budget, so the chunk must stop before record 3.
            clock: () => (tick++ * 2),
            budgetMs: 6,
        });
        expect(result.examined).toBe(2);
        expect(result.more).toBe(true);
        const state = await readSyncState(db);
        // Cursor and last-success must NOT have moved: the window is unfinished.
        expect(state?.lastPublishCursor?.getTime()).toBe(NOW - DAY);
        expect(state?.lastSuccessAt?.getTime()).toBe(NOW - DAY);
        expect(JSON.parse(state?.continuationJson ?? '{}').offset).toBe(2);

        const resumed = await runRecallSyncChunk({
            db, now: () => NOW,
            fetchFn: fetchReturning([record(1), record(2), record(3), record(4)]),
        });
        expect(resumed.examined).toBe(2);
        expect(resumed.more).toBe(false);
        expect((await readSyncState(db))?.lastPublishCursor?.getTime()).toBe(NOW);
        expect(await db.select().from(recalls)).toHaveLength(4);
    });

    it('record cap bounds a chunk even when the budget is unspent', async () => {
        await seedState();
        const many = Array.from({ length: 10 }, (_, i) => record(i + 1));
        const result = await runRecallSyncChunk({
            db, now: () => NOW, fetchFn: fetchReturning(many), maxRecords: 3,
        });
        expect(result.examined).toBe(3);
        expect(result.more).toBe(true);
    });

    it('an oversized window is split by date before parsing, then completed in halves', async () => {
        await seedState({ lastSuccessAt: NOW - 40 * DAY, cursor: NOW - 40 * DAY });
        const fetchFn = async (url: string) => {
            urls.push(url);
            const params = new URL(url).searchParams;
            const start = Date.parse(params.get('LastPublishDateStart') ?? '');
            const end = Date.parse(params.get('LastPublishDateEnd') ?? '');
            // Wide windows return an unparseable-by-policy body (>256 KB);
            // narrow ones return one record. If the sync parsed the wide
            // body it would fail shape validation instead of splitting.
            if (end - start > 10 * DAY) return new Response('x'.repeat(300 * 1024), { status: 200 });
            return jsonResponse([record(7)]);
        };
        let result = await runRecallSyncChunk({ db, now: () => NOW, fetchFn });
        expect(result.error).toBeNull();
        expect(result.processed).toBe(0);
        expect(result.more).toBe(true);
        expect((await readSyncState(db))?.lastPublishCursor?.getTime()).toBe(NOW - 40 * DAY);

        for (let i = 0; i < 30 && result.more; i++) {
            result = await runRecallSyncChunk({ db, now: () => NOW, fetchFn });
            expect(result.error).toBeNull();
        }
        expect(result.more).toBe(false);
        expect((await readSyncState(db))?.lastPublishCursor?.getTime()).toBe(NOW);
        expect(await db.select().from(recalls)).toHaveLength(1);
    });

    it('the CPSC error record fails the chunk and keeps old data and cursor', async () => {
        await seedState();
        await runRecallSyncChunk({ db, now: () => NOW, fetchFn: fetchReturning([record(1)]) });
        await db.update(recallSyncState).set({
            lastSuccessAt: new Date(NOW - DAY), lastPublishCursor: new Date(NOW - DAY),
        });
        const result = await runRecallSyncChunk({
            db, now: () => NOW,
            fetchFn: fetchReturning([{
                ...record(0), RecallID: 0,
                Title: 'Error retrieving Recalls: The underlying provider failed on Open.',
            }]),
        });
        expect(result.error).toMatch(/malformed or error record/);
        const state = await readSyncState(db);
        expect(state?.lastSuccessAt?.getTime()).toBe(NOW - DAY);
        expect(state?.lastPublishCursor?.getTime()).toBe(NOW - DAY);
        expect(state?.lastError).toMatch(/malformed/);
        expect(await db.select().from(recalls)).toHaveLength(1);
    });

    it('an absurd record count for a window fails without writing', async () => {
        await seedState();
        // Minimal records: the count cap must be what fires, not the
        // payload-byte cap that splits oversized windows first.
        const many = Array.from({ length: 2001 }, (_, i) => ({
            RecallID: i + 1, Title: 'Acme Recalls Refrigerators',
        }));
        const result = await runRecallSyncChunk({
            db, now: () => NOW, fetchFn: fetchReturning(many),
        });
        expect(result.error).toMatch(/refusing to import/);
        expect(await db.select().from(recalls)).toHaveLength(0);
        expect((await readSyncState(db))?.lastPublishCursor?.getTime()).toBe(NOW - DAY);
    });

    it('a held lock makes a concurrent trigger a no-op', async () => {
        await seedState({ lockToken: 'someone-else', lockExpiresAt: NOW + 60_000 });
        let fetched = false;
        const result = await runRecallSyncChunk({
            db, now: () => NOW,
            fetchFn: async () => { fetched = true; return jsonResponse([]); },
        });
        expect(result.locked).toBe(true);
        expect(fetched).toBe(false);
    });

    it('an expired lock is taken over', async () => {
        await seedState({ lockToken: 'killed-invocation', lockExpiresAt: NOW - 1000 });
        const result = await runRecallSyncChunk({
            db, now: () => NOW, fetchFn: fetchReturning([record(1)]),
        });
        expect(result.locked).toBe(false);
        expect(result.processed).toBe(1);
        expect((await readSyncState(db))?.lockToken).toBeNull();
    });

    it('seedless backfill walks RecallDate windows to completion', async () => {
        const fetchFn = async (url: string) => {
            urls.push(url);
            const params = new URL(url).searchParams;
            expect([...params.keys()].sort()).toEqual(
                ['RecallDateEnd', 'RecallDateStart', 'format']);
            const start = params.get('RecallDateStart') ?? '';
            const end = params.get('RecallDateEnd') ?? '';
            return jsonResponse(start <= '2020-06-15' && end >= '2020-06-15'
                ? [record(42, { RecallDate: '2020-06-15T00:00:00' })]
                : []);
        };
        let result = await runRecallSyncChunk({ db, now: () => NOW, fetchFn });
        for (let i = 0; i < 300 && result.more; i++) {
            result = await runRecallSyncChunk({ db, now: () => NOW, fetchFn });
            expect(result.error).toBeNull();
        }
        expect(result.more).toBe(false);
        const state = await readSyncState(db);
        expect(state?.lastSuccessAt?.getTime()).toBe(NOW);
        expect(state?.backfillCursor).toBeNull();
        expect(await db.select().from(recalls)).toHaveLength(1);
        // Adaptive windows: far fewer fetches than one per month since 1973.
        expect(urls.length).toBeLessThan(150);
    });

    it('monthly reconciliation withdraws notices the source no longer lists', async () => {
        await seedState({ lastSuccessAt: NOW - 60_000, lastReconciledAt: NOW - 31 * DAY });
        // Two stored notices: 42 still listed, 43 vanished from the source.
        for (const id of [42, 43]) {
            await db.insert(recalls).values({
                id: `cpsc:${id}`, source: 'cpsc', sourceId: String(id),
                recallNumber: String(30000 + id), recallDate: new Date('2020-06-15'),
                title: `Acme Recalls Refrigerators ${id}`, hazard: null, remedy: null,
                consumerContact: null, url: null, productsJson: '[]',
                manufacturersJson: '[]', serialRangesJson: '{}', rawJson: null,
                isWithdrawn: false, createdAt: new Date(NOW), updatedAt: new Date(NOW),
            });
        }
        const fetchFn = async (url: string) => {
            const params = new URL(url).searchParams;
            const start = params.get('RecallDateStart') ?? '';
            const end = params.get('RecallDateEnd') ?? '';
            return jsonResponse(start <= '2020-06-15' && end >= '2020-06-15'
                ? [record(42, { RecallDate: '2020-06-15T00:00:00' })]
                : []);
        };
        let result = await runRecallSyncChunk({ db, now: () => NOW, fetchFn });
        for (let i = 0; i < 300 && result.more; i++) {
            result = await runRecallSyncChunk({ db, now: () => NOW, fetchFn });
            expect(result.error).toBeNull();
        }
        expect(result.more).toBe(false);
        const rows = await db.select().from(recalls).where(eq(recalls.source, 'cpsc'));
        expect(rows.find((r) => r.sourceId === '42')?.isWithdrawn).toBe(false);
        expect(rows.find((r) => r.sourceId === '43')?.isWithdrawn).toBe(true);
        expect((await readSyncState(db))?.lastReconciledAt?.getTime()).toBe(NOW);
    });
});
