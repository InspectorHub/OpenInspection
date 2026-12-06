import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ReportPdfService } from '../../../server/services/report-pdf.service';
import { createTestDb, setupSchema } from '../db';
import * as schema from '../../../server/lib/db/schema';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';

vi.mock('drizzle-orm/d1', () => ({ drizzle: vi.fn() }));
import { drizzle as mockDrizzle } from 'drizzle-orm/d1';

vi.mock('../../../server/lib/pdf', () => ({
    generatePdfFromUrl: vi.fn(async () => new ArrayBuffer(1024)),
    generatePdfWithTocPages: vi.fn(async () => new ArrayBuffer(4096)),
    // The service salts the summary cache key with this; the value is the
    // mock's, so the salted-hash expectations below derive from it.
    RENDER_VERSION: 'r11',
}));
import { generatePdfFromUrl, generatePdfWithTocPages } from '../../../server/lib/pdf';
import type { BrowserRun } from '../../../server/types/hono';

const TENANT_A = '00000000-0000-0000-0000-000000000001';
const INSP_1   = '00000000-0000-0000-0000-0000000000b1';

async function seed(testDb: BetterSQLite3Database<typeof schema>) {
    await testDb.insert(schema.tenants).values({
        id: TENANT_A, slug: 'a', status: 'active',
        deploymentMode: 'shared', tier: 'free', createdAt: new Date(),
    });
}

// The binding is a Browser Run Quick Actions handle, not a Fetcher: the
// service only ever hands it to `generatePdfWithTocPages`, which is mocked, so
// `quickAction` is never invoked — but the shape has to be the real one.
const mockBrowser: BrowserRun = { quickAction: vi.fn<BrowserRun['quickAction']>() };
const mockR2 = { put: vi.fn(async () => undefined) } as unknown as R2Bucket;

describe('ReportPdfService', () => {
    let svc: ReportPdfService;
    let testDb: BetterSQLite3Database<typeof schema>;

    beforeEach(async () => {
        const setup = createTestDb();
        testDb = setup.db;
        await setupSchema(setup.sqlite);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (mockDrizzle as any).mockReturnValue(testDb);
        await seed(testDb);
        svc = new ReportPdfService({} as D1Database, mockBrowser, mockR2);
        vi.clearAllMocks();
        // By default every stored file is still in the bucket; a spec that needs a missing one replaces `head`.
        (mockR2 as unknown as { head: unknown }).head = vi.fn(async () => ({ key: 'present' }));
        // The service always renders through generatePdfWithTocPages (it
        // self-short-circuits to a single pass when there are no anchors).
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (generatePdfWithTocPages as any).mockResolvedValue(new ArrayBuffer(2048));
    });

    it('returns null when no PDF record exists', async () => {
        const result = await svc.getPdfRecord(INSP_1, TENANT_A, 'full');
        expect(result).toBeNull();
    });

    it('renderAndStore writes R2 key + DB row + returns ready record', async () => {
        const rec = await svc.renderAndStore(INSP_1, TENANT_A, 'full', {
            reportUrl: 'https://example.com/report/insp-1',
            sourceVersion: 1730000000,
        });
        // PHOTOS+REPORTS consolidated into one bucket (commit 1448871):
        // report PDFs key under a reports/ subpath to avoid colliding with
        // inspection photos in the shared bucket.
        expect(rec.r2Key).toBe(`${TENANT_A}/${INSP_1}/reports/full.pdf`);
        expect(rec.status).toBe('ready');
        expect(rec.sizeBytes).toBe(2048);
        expect(mockR2.put).toHaveBeenCalledWith(rec.r2Key, expect.any(ArrayBuffer));
    });

    it('a translated render and an untranslated one are two different cached files', async () => {
        // The content hash carries the translation identity, so the same report
        // published English-only and then republished with a translation keys
        // to two different R2 objects. Without that the second read is served
        // the first render — and removing a translation serves the translated
        // file back to a reader who no longer has one.
        const english = await svc.renderAndStore(INSP_1, TENANT_A, 'full', {
            reportUrl: 'u', sourceVersion: 1, contentHash: 'hash-english-only',
        });
        const translated = await svc.renderAndStore(INSP_1, TENANT_A, 'full', {
            reportUrl: 'u', sourceVersion: 2, contentHash: 'hash-with-es419',
        });

        expect(english.r2Key).not.toBe(translated.r2Key);
        // Both are real content-addressed keys, not two empty strings — the
        // positive control for the inequality above.
        expect(english.r2Key).toBe(`${TENANT_A}/${INSP_1}/reports/full-hash-english-only.pdf`);
        expect(translated.r2Key).toBe(`${TENANT_A}/${INSP_1}/reports/full-hash-with-es419.pdf`);
        // And each render was actually written to its OWN object, so neither
        // key can serve the other's file.
        expect(mockR2.put).toHaveBeenCalledWith(english.r2Key, expect.any(ArrayBuffer));
        expect(mockR2.put).toHaveBeenCalledWith(translated.r2Key, expect.any(ArrayBuffer));
    });

    it('summary type appends ?summary=1 to render URL', async () => {
        await svc.renderAndStore(INSP_1, TENANT_A, 'summary', {
            reportUrl: 'https://example.com/report/insp-1',
            sourceVersion: 1,
        });
        // No footer passed in this path → third arg is undefined (footer is optional).
        expect(generatePdfWithTocPages).toHaveBeenCalledWith(
            mockBrowser,
            'https://example.com/report/insp-1?summary=1',
            undefined,
        );
    });

    it('renderAndStore is idempotent — re-render replaces existing row', async () => {
        await svc.renderAndStore(INSP_1, TENANT_A, 'full', { reportUrl: 'u1', sourceVersion: 1 });
        await svc.renderAndStore(INSP_1, TENANT_A, 'full', { reportUrl: 'u2', sourceVersion: 2 });
        const rows = await testDb.select().from(schema.reportPdfs).all();
        expect(rows).toHaveLength(1);
        expect(rows[0]!.sourceVersion).toBe(2);
    });

    it('isStale returns true when record predates inspection update', async () => {
        const rec = await svc.renderAndStore(INSP_1, TENANT_A, 'full', { reportUrl: 'u', sourceVersion: 100 });
        expect(svc.isStale(rec, 200)).toBe(true);
        expect(svc.isStale(rec, 100)).toBe(false);
    });

    it('throws when BROWSER binding is absent', async () => {
        const noRender = new ReportPdfService({} as D1Database, undefined, mockR2);
        await expect(
            noRender.renderAndStore(INSP_1, TENANT_A, 'full', { reportUrl: 'u', sourceVersion: 1 })
        ).rejects.toThrow(/BROWSER binding/);
    });

    it('throws when REPORTS bucket binding is absent', async () => {
        const noStore = new ReportPdfService({} as D1Database, mockBrowser, undefined);
        await expect(
            noStore.renderAndStore(INSP_1, TENANT_A, 'full', { reportUrl: 'u', sourceVersion: 1 })
        ).rejects.toThrow(/storage bucket binding not configured/);
    });

    it('Task 19a — renderAndStore always renders through the two-pass TOC path', async () => {
        // generatePdfWithTocPages self-short-circuits to a single pass when the
        // report has no intra-doc anchors, so the service calls it unconditionally
        // and never calls generatePdfFromUrl directly.
        await svc.renderAndStore(INSP_1, TENANT_A, 'full', {
            reportUrl: 'https://example.com/report/insp-1',
            sourceVersion: 1,
        });
        expect(generatePdfWithTocPages).toHaveBeenCalledWith(mockBrowser, 'https://example.com/report/insp-1', undefined);
        expect(generatePdfFromUrl).not.toHaveBeenCalled();
    });

    it('markQueued creates placeholder when no record exists', async () => {
        await svc.markQueued(INSP_1, TENANT_A, 'full');
        const row = await svc.getPdfRecord(INSP_1, TENANT_A, 'full');
        expect(row?.status).toBe('queued');
    });

    it('markQueued updates status when record exists', async () => {
        await svc.renderAndStore(INSP_1, TENANT_A, 'full', { reportUrl: 'u', sourceVersion: 1 });
        await svc.markQueued(INSP_1, TENANT_A, 'full');
        const row = await svc.getPdfRecord(INSP_1, TENANT_A, 'full');
        expect(row?.status).toBe('queued');
        // r2Key preserved across requeue (existing PDF still serveable)
        expect(row?.r2Key).toBe(`${TENANT_A}/${INSP_1}/reports/full.pdf`);
    });

    it('streamPdf returns R2 object body for ready PDF', async () => {
        const fakeBody = { body: 'STREAM' } as unknown as R2ObjectBody;
        const r2WithGet = {
            put: vi.fn(async () => undefined),
            get: vi.fn(async () => fakeBody),
        } as unknown as R2Bucket;
        const s = new ReportPdfService({} as D1Database, mockBrowser, r2WithGet);
        const rec = await s.renderAndStore(INSP_1, TENANT_A, 'full', { reportUrl: 'u', sourceVersion: 1 });
        const obj = await s.streamPdf(rec);
        expect(obj).toBe(fakeBody);
    });

    it('streamPdf throws when record is not ready', async () => {
        await svc.markQueued(INSP_1, TENANT_A, 'full');
        const rec = await svc.getPdfRecord(INSP_1, TENANT_A, 'full');
        await expect(svc.streamPdf(rec!)).rejects.toThrow(/not ready/);
    });

    describe('getOrRender (content-hash cache)', () => {
        const REPORT_URL = 'https://example.com/report/insp-1';
        const HASH_H1 = 'aabbcc1100000000000000000000000000000000000000000000000000000001';
        const HASH_H2 = 'aabbcc2200000000000000000000000000000000000000000000000000000002';

        it('(a) cache HIT — ready row with matching contentHash → returns it, no render', async () => {
            // Seed a ready row with content_hash='H1'.
            await svc.renderAndStore(INSP_1, TENANT_A, 'full', {
                reportUrl: REPORT_URL,
                sourceVersion: 100,
                versionNumber: 1,
                contentHash: HASH_H1,
            });
            vi.clearAllMocks();
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (generatePdfWithTocPages as any).mockResolvedValue(new ArrayBuffer(2048));
            (mockR2 as any).put = vi.fn(async () => undefined);

            const rec = await svc.getOrRender(INSP_1, TENANT_A, 'full', {
                reportUrl: REPORT_URL,
                contentHash: HASH_H1,
                versionNumber: 1,
            });

            expect(generatePdfWithTocPages).toHaveBeenCalledTimes(0);
            expect(rec.status).toBe('ready');
            expect(rec.contentHash).toBe(HASH_H1);
        });

        it('(b) cache MISS — different hash → renders once, stores with new contentHash and content-addressed r2Key', async () => {
            // Seed existing ready row with content_hash='H1'.
            await svc.renderAndStore(INSP_1, TENANT_A, 'full', {
                reportUrl: REPORT_URL,
                sourceVersion: 100,
                versionNumber: 1,
                contentHash: HASH_H1,
            });
            vi.clearAllMocks();
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (generatePdfWithTocPages as any).mockResolvedValue(new ArrayBuffer(2048));
            (mockR2 as any).put = vi.fn(async () => undefined);

            // Call with different hash H2 → must render.
            const rec = await svc.getOrRender(INSP_1, TENANT_A, 'full', {
                reportUrl: REPORT_URL,
                contentHash: HASH_H2,
                versionNumber: 2,
            });

            expect(generatePdfWithTocPages).toHaveBeenCalledTimes(1);
            expect(rec.status).toBe('ready');
            expect(rec.contentHash).toBe(HASH_H2);
            // Content-addressed R2 key must incorporate the hash.
            expect(rec.r2Key).toContain(HASH_H2);
            expect(rec.r2Key).toMatch(/full-.*\.pdf$/);
        });

        it('(d) a ready row whose file is gone from storage is not a cache hit: it renders again and replaces the row', async () => {
            const first = await svc.renderAndStore(INSP_1, TENANT_A, 'full', {
                reportUrl: REPORT_URL, sourceVersion: 100, versionNumber: 1, contentHash: HASH_H1,
            });
            vi.clearAllMocks();
            (generatePdfWithTocPages as unknown as { mockResolvedValue: (v: unknown) => void }).mockResolvedValue(new ArrayBuffer(2048));
            const head = vi.fn(async () => null);
            (mockR2 as unknown as { head: unknown }).head = head;
            (mockR2 as unknown as { put: unknown }).put = vi.fn(async () => undefined);

            const rec = await svc.getOrRender(INSP_1, TENANT_A, 'full', { reportUrl: REPORT_URL, contentHash: HASH_H1, versionNumber: 1 });

            expect(head).toHaveBeenCalledWith(first.r2Key);
            expect(generatePdfWithTocPages).toHaveBeenCalledTimes(1);
            expect((mockR2 as unknown as { put: ReturnType<typeof vi.fn> }).put).toHaveBeenCalledTimes(1);
            expect(rec.id).not.toBe(first.id);
            // The stale row is replaced, not duplicated.
            expect(await testDb.select().from(schema.reportPdfs)).toHaveLength(1);
        });

        it('(e) a ready row whose file is present is still a cache hit and costs one HEAD, no render', async () => {
            const first = await svc.renderAndStore(INSP_1, TENANT_A, 'full', {
                reportUrl: REPORT_URL, sourceVersion: 100, versionNumber: 1, contentHash: HASH_H1,
            });
            vi.clearAllMocks();
            const head = vi.fn(async () => ({ key: first.r2Key }));
            (mockR2 as unknown as { head: unknown }).head = head;

            const rec = await svc.getOrRender(INSP_1, TENANT_A, 'full', { reportUrl: REPORT_URL, contentHash: HASH_H1, versionNumber: 1 });

            expect(head).toHaveBeenCalledTimes(1);
            expect(generatePdfWithTocPages).not.toHaveBeenCalled();
            expect(rec.id).toBe(first.id);
        });

        it('(c) cold miss — no row at all → renders once', async () => {
            const rec = await svc.getOrRender(INSP_1, TENANT_A, 'full', {
                reportUrl: REPORT_URL,
                contentHash: HASH_H1,
                versionNumber: null,
            });

            expect(generatePdfWithTocPages).toHaveBeenCalledTimes(1);
            expect(rec.status).toBe('ready');
            expect(rec.contentHash).toBe(HASH_H1);
        });
    });

    describe('summary cache key (#558 — salted with the render version)', () => {
        // The service reads RENDER_VERSION from server/lib/pdf, which this
        // file mocks: pin the mock to the value the salt is computed from so
        // the expected digest is derived from the same input the service saw.
        // The test proves the SALTING, not the version number.
        const RENDER_SALT = 'r11';

        it('summary renderAndStore stores the salted hash, not the raw input hash', async () => {
            const { sha256Hex } = await import('../../../server/lib/sha256');
            const expected = await sha256Hex(`${RENDER_SALT}:hash-summary`);
            const rec = await svc.renderAndStore(INSP_1, TENANT_A, 'summary', {
                reportUrl: 'u', sourceVersion: 1, contentHash: 'hash-summary',
            });
            expect(rec.contentHash).toBe(expected);
            expect(rec.contentHash).not.toBe('hash-summary');
            expect(rec.r2Key).toBe(`${TENANT_A}/${INSP_1}/reports/summary-${expected}.pdf`);
        });

        it('summary getOrRender does NOT hit a row stored under the raw (pre-change) hash', async () => {
            // A row as the publish pipeline stored it before #558: the raw
            // version hash, holding a full-report render under a summary key.
            await testDb.insert(schema.reportPdfs).values({
                id: 'pre-change-row', tenantId: TENANT_A, inspectionId: INSP_1, type: 'summary',
                r2Key: `${TENANT_A}/${INSP_1}/reports/summary-raw-hash.pdf`,
                renderedAt: new Date(100), sourceVersion: 100, sizeBytes: 2048,
                status: 'ready', error: null, versionNumber: 1, contentHash: 'raw-hash',
            });
            vi.clearAllMocks();
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (generatePdfWithTocPages as any).mockResolvedValue(new ArrayBuffer(2048));
            (mockR2 as any).put = vi.fn(async () => undefined);

            const rec = await svc.getOrRender(INSP_1, TENANT_A, 'summary', {
                reportUrl: 'u', contentHash: 'raw-hash', versionNumber: 1,
            });

            // Cache miss: the salted lookup never sees the raw row.
            expect(generatePdfWithTocPages).toHaveBeenCalledTimes(1);
            expect(rec.contentHash).not.toBe('raw-hash');
            // The stale row is replaced, not duplicated.
            const rows = await testDb.select().from(schema.reportPdfs).all();
            expect(rows).toHaveLength(1);
            expect(rows[0]!.contentHash).toBe(rec.contentHash);
        });

        it('summary and full renders with the same content hash are different cached files', async () => {
            const summary = await svc.renderAndStore(INSP_1, TENANT_A, 'summary', {
                reportUrl: 'u', sourceVersion: 1, contentHash: 'same-hash',
            });
            const full = await svc.renderAndStore(INSP_1, TENANT_A, 'full', {
                reportUrl: 'u', sourceVersion: 1, contentHash: 'same-hash',
            });
            expect(summary.r2Key).not.toBe(full.r2Key);
            expect(full.r2Key).toBe(`${TENANT_A}/${INSP_1}/reports/full-same-hash.pdf`);
            expect(summary.r2Key).toMatch(/summary-[0-9a-f]{64}\.pdf$/);
        });
    });
});
