/**
 * Recall sync chunking, cursor discipline and failure behaviour, with a
 * stubbed fetch. The claims under test are the free-tier ones: a chunk
 * stops starting records at deterministic caps (Workers timers do not
 * advance during synchronous execution, so no timed budget), an oversized
 * window is split before it is parsed, resume is by record identity, an
 * expired lease cannot write, and a failed chunk reports the work it
 * completed while leaving every cursor exactly where it was.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb } from '../db';
import {
    recalls, recallModels, recallManufacturers, recallSyncState,
} from '../../../server/lib/db/schema/recall';
import {
    runRecallSyncChunk, readSyncState, buildRecallRows,
} from '../../../server/lib/recall/sync';
import { upsertRows, chunkByParameters } from '../../../server/lib/recall/sync-rows';
import { extractRecall } from '../../../server/lib/recall/extract';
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
    let sqlite: { exec: (sql: string) => unknown };
    let urls: string[];

    beforeEach(async () => {
        const test = createTestDb();
        db = test.db as unknown as AppDrizzle;
        sqlite = test.sqlite;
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
        const result = await runRecallSyncChunk({
            db, now: () => NOW,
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

    it('deterministic text cap stops starting records and persists done ids', async () => {
        await seedState();
        // Each record carries ~600 chars of description; a 1000-char cap
        // admits two records and stops before the third. No clock is
        // consulted: in Workers the timer would not advance during the
        // synchronous extract work, so the cap is on text examined.
        const padded = [1, 2, 3, 4].map((id) => record(id, {
            Description: `This recall involves Acme refrigerators with model number ACME${id}. `
                + 'x'.repeat(600),
        }));
        const result = await runRecallSyncChunk({
            db, now: () => NOW, maxTextChars: 1000,
            fetchFn: fetchReturning(padded),
        });
        expect(result.examined).toBe(2);
        expect(result.more).toBe(true);
        expect(result.elapsedMs).toBeGreaterThanOrEqual(0);
        const state = await readSyncState(db);
        // Cursor and last-success must NOT have moved: the window is unfinished.
        expect(state?.lastPublishCursor?.getTime()).toBe(NOW - DAY);
        expect(state?.lastSuccessAt?.getTime()).toBe(NOW - DAY);
        expect(JSON.parse(state?.continuationJson ?? '{}').doneIds).toEqual(['1', '2']);

        const resumed = await runRecallSyncChunk({
            db, now: () => NOW, maxTextChars: 1000,
            fetchFn: fetchReturning(padded),
        });
        expect(resumed.examined).toBe(2);
        expect(resumed.more).toBe(false);
        expect((await readSyncState(db))?.lastPublishCursor?.getTime()).toBe(NOW);
        expect(await db.select().from(recalls)).toHaveLength(4);
    });

    it('resume is by record identity when the refetched window changes', async () => {
        await seedState();
        const first = await runRecallSyncChunk({
            db, now: () => NOW, maxRecords: 1,
            fetchFn: fetchReturning([record(1), record(2), record(3)]),
        });
        expect(first.processed).toBe(1);
        // Record 1 vanishes upstream before the next chunk. Resuming by
        // array position would skip record 2; identity resume must not.
        const second = await runRecallSyncChunk({
            db, now: () => NOW, maxRecords: 1,
            fetchFn: fetchReturning([record(2), record(3)]),
        });
        expect(second.processed).toBe(1);
        const third = await runRecallSyncChunk({
            db, now: () => NOW, maxRecords: 1,
            fetchFn: fetchReturning([record(2), record(3)]),
        });
        expect(third.processed).toBe(1);
        expect(third.more).toBe(false);
        const stored = await db.select().from(recalls);
        expect(stored.map((r) => r.sourceId).sort()).toEqual(['1', '2', '3']);
        expect((await readSyncState(db))?.lastSuccessAt?.getTime()).toBe(NOW);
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

    it('exact record counts do not depend on wall-clock speed', async () => {
        await seedState();
        // Chunk bounds are deterministic record/text caps, never a timed
        // budget: advancing the clock by a second on every read must not
        // change how many records a chunk examines. (Workers timers do
        // not advance during synchronous execution, so a timed cutoff
        // would measure nothing there and flake here.)
        let tick = NOW;
        const now = () => { tick += 1000; return tick; };
        const padded = [1, 2, 3, 4].map((id) => record(id, {
            Description: `This recall involves Acme refrigerators with model number ACME${id}. `
                + 'x'.repeat(600),
        }));
        const first = await runRecallSyncChunk({
            db, now, maxTextChars: 1000, fetchFn: fetchReturning(padded),
        });
        expect(first.examined).toBe(2);
        expect(first.more).toBe(true);
        const resumed = await runRecallSyncChunk({
            db, now, maxTextChars: 1000, fetchFn: fetchReturning(padded),
        });
        expect(resumed.examined).toBe(2);
        expect(resumed.more).toBe(false);
        expect(await db.select().from(recalls)).toHaveLength(4);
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

    it('overdue reconciliation is scheduled after incremental sync, not starved by it', async () => {
        // Both owed: incremental (a day old) and reconciliation (31 days).
        // The daily planner picks incremental first; completing it must
        // schedule reconciliation as follow-up instead of ending the
        // chain, or tomorrow's tick picks incremental again forever.
        await seedState({ lastReconciledAt: NOW - 31 * DAY });
        const fetchFn = async (url: string) => {
            urls.push(url);
            const params = new URL(url).searchParams;
            if (params.has('LastPublishDateStart')) return jsonResponse([record(1)]);
            const start = params.get('RecallDateStart') ?? '';
            const end = params.get('RecallDateEnd') ?? '';
            return jsonResponse(start <= '2026-12-20' && end >= '2026-12-20'
                ? [record(1)] : []);
        };
        const first = await runRecallSyncChunk({ db, now: () => NOW, fetchFn });
        expect(first.error).toBeNull();
        expect(first.more).toBe(true);
        const midway = await readSyncState(db);
        expect(midway?.lastSuccessAt?.getTime()).toBe(NOW);
        expect(JSON.parse(midway?.continuationJson ?? '{}').kind).toBe('reconcile');
        expect(midway?.lastReconciledAt?.getTime()).toBe(NOW - 31 * DAY);

        let result = first;
        for (let i = 0; i < 300 && result.more; i++) {
            result = await runRecallSyncChunk({ db, now: () => NOW, fetchFn });
            expect(result.error).toBeNull();
        }
        expect(result.more).toBe(false);
        // The follow-up really walked RecallDate windows.
        expect(urls.some((u) => u.includes('RecallDateStart'))).toBe(true);
        expect((await readSyncState(db))?.lastReconciledAt?.getTime()).toBe(NOW);
        expect(await db.select().from(recalls)).toHaveLength(1);
    });

    it('a backfill completing days after its horizon stamps the horizon and catches up', async () => {
        const horizon = NOW - 4 * DAY;
        const fetchFn = async () => jsonResponse([]);
        // The walk starts four days ago and resumes today.
        let result = await runRecallSyncChunk({ db, now: () => horizon, fetchFn });
        let midway: Awaited<ReturnType<typeof readSyncState>> = null;
        for (let i = 0; i < 300 && result.more; i++) {
            result = await runRecallSyncChunk({ db, now: () => NOW, fetchFn });
            expect(result.error).toBeNull();
            const state = await readSyncState(db);
            if (state?.lastSuccessAt && state.continuationJson) midway = state;
        }
        expect(result.more).toBe(false);
        // At walk completion the data date was the covered horizon, with
        // catch-up incremental work scheduled — not a fresh stamp that
        // would claim a current library and suppress catch-up.
        expect(midway?.lastSuccessAt?.getTime()).toBe(horizon);
        expect(midway?.lastPublishCursor?.getTime()).toBe(horizon);
        expect(JSON.parse(midway?.continuationJson ?? '{}').kind).toBe('incremental');
        // After catch-up the library really is current.
        const state = await readSyncState(db);
        expect(state?.lastSuccessAt?.getTime()).toBe(NOW);
        expect(state?.lastPublishCursor?.getTime()).toBe(NOW);
    });

    it('an incremental window resumed after its horizon stamps the horizon and catches up', async () => {
        const horizon = NOW - 4 * DAY;
        await seedState({
            lastSuccessAt: NOW - 5 * DAY, cursor: NOW - 5 * DAY,
            lastReconciledAt: NOW - DAY,
        });
        await db.update(recallSyncState).set({
            continuationJson: JSON.stringify({
                kind: 'incremental', startMs: NOW - 6 * DAY, endMs: horizon,
                offset: 0, doneIds: [], windowMonths: 0, finalCursorMs: horizon,
            }),
        });
        const fetchFn = fetchReturning([]);
        const first = await runRecallSyncChunk({ db, now: () => NOW, fetchFn });
        expect(first.error).toBeNull();
        expect(first.more).toBe(true);
        const midway = await readSyncState(db);
        expect(midway?.lastSuccessAt?.getTime()).toBe(horizon);
        expect(midway?.lastPublishCursor?.getTime()).toBe(horizon);
        expect(JSON.parse(midway?.continuationJson ?? '{}').kind).toBe('incremental');

        const second = await runRecallSyncChunk({ db, now: () => NOW, fetchFn });
        expect(second.more).toBe(false);
        expect((await readSyncState(db))?.lastSuccessAt?.getTime()).toBe(NOW);
    });

    it('a mid-window write failure reports completed counts and keeps the cursor', async () => {
        await seedState();
        sqlite.exec(`CREATE TRIGGER fail_second BEFORE INSERT ON recalls
            WHEN NEW.source_id = '2'
            BEGIN SELECT RAISE(ABORT, 'injected write failure'); END;`);
        const result = await runRecallSyncChunk({
            db, now: () => NOW,
            fetchFn: fetchReturning([record(1), record(2)]),
        });
        expect(result.error).toMatch(/injected write failure/);
        // Record 1 committed before the failure: the counts must say so.
        expect(result.processed).toBe(1);
        expect(result.examined).toBe(2);
        const state = await readSyncState(db);
        expect(state?.lastPublishCursor?.getTime()).toBe(NOW - DAY);
        expect(state?.lastSuccessAt?.getTime()).toBe(NOW - DAY);
        expect(await db.select().from(recalls)).toHaveLength(1);

        sqlite.exec('DROP TRIGGER fail_second');
        const retry = await runRecallSyncChunk({
            db, now: () => NOW,
            fetchFn: fetchReturning([record(1), record(2)]),
        });
        expect(retry.error).toBeNull();
        expect(retry.more).toBe(false);
        expect(await db.select().from(recalls)).toHaveLength(2);
        expect((await readSyncState(db))?.lastPublishCursor?.getTime()).toBe(NOW);
    });

    it('backfill work is persisted before the first notice write', async () => {
        // Seedless: no state row, no notices. The first chunk commits one
        // notice and fails on the second; the retry must resume backfill,
        // not mistake the partial library for a synced one.
        sqlite.exec(`CREATE TRIGGER fail_second BEFORE INSERT ON recalls
            WHEN NEW.source_id = '2'
            BEGIN SELECT RAISE(ABORT, 'injected write failure'); END;`);
        const result = await runRecallSyncChunk({
            db, now: () => NOW,
            fetchFn: fetchReturning([record(1), record(2)]),
        });
        expect(result.error).toMatch(/injected write failure/);
        expect(result.processed).toBe(1);
        const state = await readSyncState(db);
        expect(state?.lastSuccessAt).toBeNull();
        expect(JSON.parse(state?.continuationJson ?? '{}').kind).toBe('backfill');
        expect(state?.backfillCursor).toBe('1973-01');

        sqlite.exec('DROP TRIGGER fail_second');
        const retry = await runRecallSyncChunk({
            db, now: () => NOW,
            fetchFn: async (url: string) => {
                urls.push(url);
                return jsonResponse([]);
            },
        });
        expect(retry.error).toBeNull();
        // Still walking RecallDate windows, not an incremental window.
        expect(urls[urls.length - 1]).toContain('RecallDateStart');
        expect((await readSyncState(db))?.lastSuccessAt).toBeNull();
    });

    it('an expired lease taken over during the fetch cannot overwrite newer rows', async () => {
        await seedState();
        let nowMs = NOW;
        let resolveFetch: (r: Response) => void = () => {};
        const deferred = new Promise<Response>((resolve) => { resolveFetch = resolve; });
        let fetchStarted = false;
        const chunkA = runRecallSyncChunk({
            db, now: () => nowMs,
            fetchFn: async () => { fetchStarted = true; return deferred; },
        });
        for (let i = 0; i < 100 && !fetchStarted; i++) {
            await new Promise((r) => setTimeout(r, 1));
        }
        expect(fetchStarted).toBe(true);
        // A's lease expires while its fetch is in flight; B takes over,
        // stores the updated notice, and completes.
        nowMs = NOW + 6 * 60 * 1000;
        const chunkB = await runRecallSyncChunk({
            db, now: () => nowMs,
            fetchFn: fetchReturning([record(1, { Title: 'Acme Recalls Refrigerators UPDATED' })]),
        });
        expect(chunkB.error).toBeNull();
        expect(chunkB.processed).toBe(1);
        // A resumes with its older response: it must write nothing.
        resolveFetch(jsonResponse([record(1, { Title: 'Acme Recalls Refrigerators OLD' })]));
        const resultA = await chunkA;
        expect(resultA.error).toMatch(/lock was lost/);
        expect(resultA.processed).toBe(0);
        const rows = await db.select().from(recalls);
        expect(rows).toHaveLength(1);
        expect(rows[0].title).toContain('UPDATED');
        // B completed A's persisted window, whose horizon was NOW; the
        // data date is that covered horizon, not B's completion time.
        expect((await readSyncState(db))?.lastSuccessAt?.getTime()).toBe(NOW);
    });

    it('the write fence aborts a record batch when the lease is not ours', async () => {
        await seedState({ lockToken: 'owner-token', lockExpiresAt: NOW + 60_000 });
        const extracted = extractRecall(record(9));
        expect(extracted).not.toBeNull();
        const rows = buildRecallRows(extracted!, NOW);
        await expect(upsertRows(db, rows, { token: 'stale-token', nowMs: NOW }))
            .rejects.toThrow();
        expect(await db.select().from(recalls)).toHaveLength(0);
        await upsertRows(db, rows, { token: 'owner-token', nowMs: NOW });
        expect(await db.select().from(recalls)).toHaveLength(1);
        // An expired lease fences even its own token.
        await expect(upsertRows(db, rows, { token: 'owner-token', nowMs: NOW + 120_000 }))
            .rejects.toThrow();
    });

    it('a walk completes against its fixed horizon while the clock advances', async () => {
        let nowMs = NOW;
        const fetchFn = async () => jsonResponse([]);
        let result = await runRecallSyncChunk({ db, now: () => nowMs, fetchFn });
        for (let i = 0; i < 200 && result.more; i++) {
            nowMs += 1000;
            result = await runRecallSyncChunk({ db, now: () => nowMs, fetchFn });
            expect(result.error).toBeNull();
        }
        expect(result.more).toBe(false);
        const state = await readSyncState(db);
        expect(state?.lastSuccessAt).not.toBeNull();
        // The publish cursor is the horizon captured at walk start.
        expect(state?.lastPublishCursor?.getTime()).toBe(NOW);
        expect(state?.continuationJson).toBeNull();
    });

    it('index inserts split under the D1 parameter limit', async () => {
        expect(chunkByParameters(Array.from({ length: 124 }), 5).map((c) => c.length))
            .toEqual([20, 20, 20, 20, 20, 20, 4]);
        expect(chunkByParameters(Array.from({ length: 70 }), 3).map((c) => c.length))
            .toEqual([33, 33, 4]);
        await seedState();
        const models = Array.from({ length: 30 }, (_, i) => `ACME${1000 + i}`);
        const result = await runRecallSyncChunk({
            db, now: () => NOW,
            fetchFn: fetchReturning([record(5, {
                Description: `This recall involves Acme refrigerators. `
                    + `The affected model numbers are ${models.join(', ')}.`,
            })]),
        });
        expect(result.error).toBeNull();
        expect(result.processed).toBe(1);
        expect(await db.select().from(recallModels)).toHaveLength(30);
    });
});
