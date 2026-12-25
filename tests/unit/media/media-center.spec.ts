import { describe, it, expect, beforeEach, vi } from 'vitest';
import { InspectionService } from '../../../server/services/inspection.service';
import { ScopedDB, type DrizzleDB } from '../../../server/lib/db/scoped';
import { createTestDb, setupSchema } from '../db';
import * as schema from '../../../server/lib/db/schema';
import { MAX_PHOTO_BYTES } from '../../../server/lib/media/store-photo';
import { AVIF_BYTES, EXE_BYTES, HEIC_BYTES, HTML_BYTES, JPEG_BYTES, PNG_BYTES, SVG_BYTES, WEBP_BYTES, ZIP_BYTES } from '../helpers/media-bytes';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';

import { lazyD1 } from '../helpers/d1-binding';
const testD1 = lazyD1();

const TENANT = '00000000-0000-0000-0000-000000000099';
const INSPECTION_ID = '11111111-1111-1111-1111-111111111111';

/**
 * Round-2 backlog #9 — Media Center service-level tests.
 *
 * Coverage:
 *   - getMediaCenter aggregates attached photos with section/item labels
 *   - getMediaCenter returns the loose pool sorted newest first
 *   - attachPoolPhoto moves a row from pool to results.data and removes it
 *     from the pool atomically (verified by re-running getMediaCenter)
 *   - deletePoolPhoto removes the pool row and (when r2 binding exists)
 *     deletes the underlying object
 *   - tenant isolation — a pool row owned by a different tenant is invisible
 */
// The 5 sdb-backed cases need a ScopedDB wired over the test db (the methods
// run through this.photo → ScopedDB, provided in production via DI). We build
// one over the same better-sqlite3 fixture the drizzle mock returns.
describe('InspectionService — Media Center (Round-2 backlog #9)', () => {
    let svc: InspectionService;
    let testDb: BetterSQLite3Database<typeof schema>;
    const r2Mock = {
        put:    vi.fn().mockResolvedValue(undefined),
        delete: vi.fn().mockResolvedValue(undefined),
        head:   vi.fn().mockResolvedValue(null),
    };

    beforeEach(async () => {
        const fixture = createTestDb();
        testDb = fixture.db;
        await setupSchema(fixture.sqlite);
        testD1.use(testDb);
        // Wire a ScopedDB over the same fixture db so this.photo's tenant-scoped
        // reads/writes resolve (mirrors the DI-provided sdb in production).
        const sdb = new ScopedDB(testDb as unknown as DrizzleDB, TENANT);
        // Cast r2Mock to the R2Bucket shape we use (put/delete only).
        svc = new InspectionService(testD1.binding, r2Mock as unknown as R2Bucket, sdb);
        r2Mock.put.mockClear();
        r2Mock.delete.mockClear();
        r2Mock.head.mockReset().mockResolvedValue(null);

        await testDb.insert(schema.tenants).values([
            { id: TENANT, slug: 'acme', status: 'active', deploymentMode: 'shared', tier: 'free', createdAt: new Date() },
        ]);

        // Inspection with a frozen template snapshot so getMediaCenter can
        // resolve item label + section title without a templates row.
        const snapshot = {
            schemaVersion: 2,
            sections: [
                {
                    id: 'sec-roof', title: 'Roof', items: [
                        { id: 'item-cover', label: 'Roof Covering' },
                        { id: 'item-flash', label: 'Flashing' },
                    ],
                },
                {
                    id: 'sec-elec', title: 'Electrical', items: [
                        { id: 'item-panel', label: 'Service Panel' },
                    ],
                },
            ],
        };
        await testDb.insert(schema.inspections).values([{
            id:               INSPECTION_ID,
            tenantId:         TENANT,
            propertyAddress:  '1 Main St',
            // clientName/clientEmail were DROPPED from `inspections`.
            date:             '2026-06-01',
            // Was 'in_progress', which is a REPORT status, not an inspection one
            // (INSPECTION_STATUSES = requested|scheduled|confirmed|completed|
            // cancelled). getMediaCenter reads neither, so this row's status is
            // scaffolding — but it has to be a status that can exist.
            status:           'confirmed',
            paymentStatus:    'unpaid',
            price:            0,
            paymentRequired:  false,
            agreementRequired: false,
            createdAt:        new Date(),
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            templateSnapshot: snapshot as any,
        }]);
    });

    it('getMediaCenter returns empty arrays for an inspection with no photos', async () => {
        const out = await svc.getMediaCenter(INSPECTION_ID, TENANT);
        expect(out.attached).toEqual([]);
        expect(out.pool).toEqual([]);
    });

    it('getMediaCenter aggregates attached photos with section/item labels', async () => {
        await testDb.insert(schema.inspectionResults).values({
            id:            'res-1',
            tenantId:      TENANT,
            inspectionId:  INSPECTION_ID,
            data:          {
                'item-cover': {
                    photos: [
                        { key: 'k-cover-1' },
                        { key: 'k-cover-2', annotatedKey: 'k-cover-2-annot' },
                    ],
                },
                'item-panel': { photos: [{ key: 'k-panel-1' }] },
            } as any,
            lastSyncedAt:  new Date(),
        });

        const out = await svc.getMediaCenter(INSPECTION_ID, TENANT);
        expect(out.attached).toHaveLength(3);

        const cover1 = out.attached.find(p => p.key === 'k-cover-1');
        expect(cover1).toMatchObject({
            itemId:       'item-cover',
            itemLabel:    'Roof Covering',
            sectionId:    'sec-roof',
            sectionTitle: 'Roof',
            photoIndex:   0,
            annotated:    false,
        });
        expect(cover1!.url).toContain('/photo?key=k-cover-1');

        // The annotated copy is preferred for display, the photoIndex still
        // points at index 1 of the photos array (so the editor can resolve
        // it back to the original entry).
        const cover2 = out.attached.find(p => p.key === 'k-cover-2-annot');
        expect(cover2).toMatchObject({ photoIndex: 1, annotated: true });

        // Panel item lives in a different section.
        const panel = out.attached.find(p => p.key === 'k-panel-1');
        expect(panel?.sectionTitle).toBe('Electrical');
    });

    it('getMediaCenter says which unit each attached photo belongs to', async () => {
        await testDb.insert(schema.inspectionResults).values({
            id:            'res-units',
            tenantId:      TENANT,
            inspectionId:  INSPECTION_ID,
            data:          {
                'u1:sec-roof:item-cover':       { photos: [{ key: 'k-unit-1' }] },
                'u2:sec-roof:item-cover':       { photos: [{ key: 'k-unit-2' }] },
                '_default:sec-roof:item-panel': { photos: [{ key: 'k-common' }] },
            },
            lastSyncedAt:  new Date(),
        });
        const out = await svc.getMediaCenter(INSPECTION_ID, TENANT);
        expect(out.attached.find(p => p.key === 'k-unit-1')).toMatchObject({ unitId: 'u1', sectionId: 'sec-roof', itemId: 'item-cover' });
        expect(out.attached.find(p => p.key === 'k-unit-2')?.unitId).toBe('u2');
        expect(out.attached.find(p => p.key === 'k-common')?.unitId).toBe('_default');
    });

    it('uploadPoolPhoto persists a row + getMediaCenter returns it (newest first)', async () => {
        const file1 = new File([JPEG_BYTES], 'a.jpg', { type: 'image/jpeg' });
        const file2 = new File([JPEG_BYTES], 'b.jpg', { type: 'image/jpeg' });

        const a = await svc.uploadPoolPhoto(INSPECTION_ID, TENANT, file1, { takenAt: 1700000000000 });
        // Stagger so uploadedAt orders deterministically.
        await new Promise(r => setTimeout(r, 5));
        const b = await svc.uploadPoolPhoto(INSPECTION_ID, TENANT, file2);

        expect(r2Mock.put).toHaveBeenCalledTimes(2);
        expect(a.takenAt).toBe(1700000000000);
        expect(b.takenAt).toBeNull();

        const out = await svc.getMediaCenter(INSPECTION_ID, TENANT);
        expect(out.pool.map(p => p.id)).toEqual([b.id, a.id]); // newest first
        expect(out.pool[0]?.url).toContain('/photo?key=');
    });

    it('attachPoolPhoto moves a pool row into results.data and removes the pool entry', async () => {
        const file = new File([JPEG_BYTES], 'p.jpg', { type: 'image/jpeg' });
        const pool = await svc.uploadPoolPhoto(INSPECTION_ID, TENANT, file);

        const result = await svc.attachPoolPhoto(INSPECTION_ID, TENANT, pool.id, 'item-flash');
        expect(result).toMatchObject({ key: pool.key, itemId: 'item-flash', photoIndex: 0 });

        const after = await svc.getMediaCenter(INSPECTION_ID, TENANT);
        expect(after.pool).toHaveLength(0);
        expect(after.attached).toHaveLength(1);
        expect(after.attached[0]).toMatchObject({
            key:       pool.key,
            itemId:    'item-flash',
            itemLabel: 'Flashing',
        });
    });

    it('attachPoolPhoto appends to an existing photos array (preserves prior shots)', async () => {
        await testDb.insert(schema.inspectionResults).values({
            id:            'res-existing',
            tenantId:      TENANT,
            inspectionId:  INSPECTION_ID,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            data:          { 'item-cover': { photos: [{ key: 'pre-existing' }] } } as any,
            lastSyncedAt:  new Date(),
        });
        const pool = await svc.uploadPoolPhoto(INSPECTION_ID, TENANT, new File([JPEG_BYTES], 'q.jpg', { type: 'image/jpeg' }));

        const out = await svc.attachPoolPhoto(INSPECTION_ID, TENANT, pool.id, 'item-cover');
        expect(out.photoIndex).toBe(1);

        const after = await svc.getMediaCenter(INSPECTION_ID, TENANT);
        expect(after.attached.filter(p => p.itemId === 'item-cover')).toHaveLength(2);
    });

    /**
     * F57 — the editor's photo drawer said "No photos in this inspection yet"
     * on an inspection whose item strip showed two photos and whose tab badge
     * showed four.
     *
     * The two sides were asking different questions. The strip and the badge
     * read the Y.Doc that is OPEN — one document, one report. This read
     * `inspection_results` with `.get()` over `inspection_id`, and uniqueness on
     * that table is per REPORT (`uq_results_report`, so one order can deliver a
     * standard report and a radon report). With more than one row, `.get()`
     * answers about an arbitrary one of them — and an empty sibling document
     * renders as "this inspection has no photos".
     *
     * The discriminating fixture is therefore TWO results rows where the FIRST
     * one inserted is empty: a single-row test passes either way.
     */
    it('getMediaCenter sees photos in every report document, not just the first row', async () => {
        await testDb.insert(schema.inspectionResults).values([
            {
                id:           'res-radon',
                tenantId:     TENANT,
                inspectionId: INSPECTION_ID,
                reportId:     'report-radon',
                // The sibling document, and deliberately first: a radon report
                // carries no photos of the roof.
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                data:         {} as any,
                lastSyncedAt: new Date(),
            },
            {
                id:           'res-standard',
                tenantId:     TENANT,
                inspectionId: INSPECTION_ID,
                reportId:     'report-standard',
                data:         {
                    'item-cover': { photos: [{ key: 'k-cover-1' }, { key: 'k-cover-2' }] },
                    'item-panel': { photos: [{ key: 'k-panel-1' }] },
                } as any,
                lastSyncedAt: new Date(),
            },
        ]);

        const out = await svc.getMediaCenter(INSPECTION_ID, TENANT);

        expect(out.attached.map(p => p.key).sort()).toEqual(['k-cover-1', 'k-cover-2', 'k-panel-1']);
        // And the labels still resolve, so this is the inspection's own media
        // rather than a bag of keys.
        expect(out.attached.find(p => p.key === 'k-panel-1')?.sectionTitle).toBe('Electrical');
    });

    it('getMediaCenter still answers for an inspection whose only document is empty', async () => {
        await testDb.insert(schema.inspectionResults).values({
            id:           'res-only',
            tenantId:     TENANT,
            inspectionId: INSPECTION_ID,
            reportId:     'report-only',
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            data:         {} as any,
            lastSyncedAt: new Date(),
        });

        const out = await svc.getMediaCenter(INSPECTION_ID, TENANT);
        expect(out.attached).toEqual([]);
    });

    it('deletePoolPhoto removes the row and calls r2.delete', async () => {
        const pool = await svc.uploadPoolPhoto(INSPECTION_ID, TENANT, new File([JPEG_BYTES], 'r.jpg', { type: 'image/jpeg' }));
        await svc.deletePoolPhoto(INSPECTION_ID, TENANT, pool.id);
        const after = await svc.getMediaCenter(INSPECTION_ID, TENANT);
        expect(after.pool).toHaveLength(0);
        expect(r2Mock.delete).toHaveBeenCalledWith(pool.key);
    });

    it('deletePoolPhoto refuses a photo a published version shows, and keeps both the row and the file', async () => {
        const pool = await svc.uploadPoolPhoto(INSPECTION_ID, TENANT, new File([JPEG_BYTES], 'r.jpg', { type: 'image/jpeg' }));
        await testDb.insert(schema.reportVersions).values({
            id: 'rv-pool', tenantId: TENANT, inspectionId: INSPECTION_ID, versionNumber: 1, publishedAt: new Date(), publishedBy: 'u',
            snapshotJson: JSON.stringify({ data: { item: { photos: [{ key: pool.key }] } }, units: [] }),
        });
        r2Mock.delete.mockClear();

        await expect(svc.deletePoolPhoto(INSPECTION_ID, TENANT, pool.id)).rejects.toMatchObject({ status: 409 });
        expect((await svc.getMediaCenter(INSPECTION_ID, TENANT)).pool).toHaveLength(1);
        expect(r2Mock.delete).not.toHaveBeenCalled();

        // Control: a pool photo no version names is deleted as before.
        const other = await svc.uploadPoolPhoto(INSPECTION_ID, TENANT, new File([JPEG_BYTES], 'o.jpg', { type: 'image/jpeg' }));
        await svc.deletePoolPhoto(INSPECTION_ID, TENANT, other.id);
        expect(r2Mock.delete).toHaveBeenCalledWith(other.key);
    });

    describe('a finished video is on its item, not in the loose pool', () => {
        const insertVideoRow = () => testDb.insert(schema.inspectionMediaPool).values({
            id: 'vid-pool', inspectionId: INSPECTION_ID, tenantId: TENANT,
            r2Key: `${TENANT}/inspections/${INSPECTION_ID}/videos/vid-pool.mp4`, url: '',
            uploadedAt: new Date(), mediaType: 'video', provider: 'r2',
            posterKey: `${TENANT}/inspections/${INSPECTION_ID}/videos/vid-pool.poster.jpg`,
        });

        it('does not list a video row in the pool (it would show as a photo with no picture)', async () => {
            await insertVideoRow();
            const photo = await svc.uploadPoolPhoto(INSPECTION_ID, TENANT, new File([JPEG_BYTES], 'a.jpg', { type: 'image/jpeg' }));
            const out = await svc.getMediaCenter(INSPECTION_ID, TENANT);
            // Control: the photo row is listed, so the empty video answer is the filter and not an empty pool.
            expect(out.pool.map((p) => p.id)).toEqual([photo.id]);
        });

        it('refuses to attach a video row as a photo, and leaves the row and the results alone', async () => {
            await insertVideoRow();
            await expect(svc.attachPoolPhoto(INSPECTION_ID, TENANT, 'vid-pool', 'item-cover')).rejects.toThrow(/video/i);
            const rows = await testDb.select().from(schema.inspectionMediaPool);
            expect(rows.map((r) => r.id)).toContain('vid-pool');
            expect(await testDb.select().from(schema.inspectionResults)).toHaveLength(0);
        });
    });

    it('the reorder and revert routes answer 400 (not 500) for an order that names a clip, and a revert of a clip leaves it as it was', async () => {
        const clip = { key: '', mediaType: 'video', provider: 'r2', mediaId: 'm1' };
        await testDb.insert(schema.inspectionResults).values({
            id: 'res-clip', tenantId: TENANT, inspectionId: INSPECTION_ID,
            data: { 'item-cover': { photos: [{ key: 'a' }, clip, { key: 'b' }] } } as never, lastSyncedAt: new Date(),
        });
        await expect(svc.reorderItemPhotos(INSPECTION_ID, TENANT, 'item-cover', ['a', 'm:m1'])).rejects.toMatchObject({ status: 400 });
        await expect(svc.revertPhotoEdits(INSPECTION_ID, TENANT, 'item-cover', 1)).rejects.toMatchObject({ status: 400 });
        // Control: a valid reorder of the keyed photos works and the clip keeps its place.
        await svc.reorderItemPhotos(INSPECTION_ID, TENANT, 'item-cover', ['b', 'a']);
        const row = await testDb.select().from(schema.inspectionResults).get();
        // The column is mode:'json', so the stored value reads back as the map itself, never a string.
        expect(typeof row!.data).toBe('object');
        const data = row!.data as Record<string, { photos: Array<{ key: string; mediaId?: string }> }>;
        expect(data['item-cover']!.photos.map(p => p.mediaId ?? p.key)).toEqual(['b', 'm1', 'a']);
    });

    it('photo mutations store the results map itself, and a legacy double-encoded row is read and rewritten as the map', async () => {
        // The shape the old stringify-then-Drizzle write left behind: the JSON column
        // holds a string, so the row reads back as a string holding the map.
        const legacy: Record<string, { photos: Array<{ key: string }> }> = { 'item-cover': { photos: [{ key: 'a' }, { key: 'b' }] }, 'item-panel': { photos: [] } };
        await testDb.insert(schema.inspectionResults).values({
            id: 'res-legacy', tenantId: TENANT, inspectionId: INSPECTION_ID,
            data: JSON.stringify(legacy) as never, lastSyncedAt: new Date(),
        });
        const seeded = await testDb.select().from(schema.inspectionResults).get();
        expect(typeof seeded!.data).toBe('string');

        await svc.reorderItemPhotos(INSPECTION_ID, TENANT, 'item-cover', ['b', 'a']);
        let row = await testDb.select().from(schema.inspectionResults).get();
        expect(typeof row!.data).toBe('object');
        expect((row!.data as typeof legacy)['item-cover'].photos.map(p => p.key)).toEqual(['b', 'a']);

        await svc.moveItemPhoto(INSPECTION_ID, TENANT, 'item-cover', 0, 'item-panel');
        row = await testDb.select().from(schema.inspectionResults).get();
        expect(typeof row!.data).toBe('object');
        const data = row!.data as typeof legacy;
        expect(data['item-cover'].photos.map(p => p.key)).toEqual(['a']);
        expect(data['item-panel'].photos.map(p => p.key)).toEqual(['b']);
    });

    it('tenant isolation — pool rows for another tenant are invisible to attach/list/delete', async () => {
        // Seed a pool row that belongs to a *different* tenant + inspection.
        await testDb.insert(schema.inspectionMediaPool).values({
            id:           'foreign-pool',
            inspectionId: INSPECTION_ID, // same inspection id
            tenantId:     '99999999-9999-9999-9999-999999999999',
            r2Key:        'evil-key',
            url:          '/api/inspections/x/photos/evil-key',
            uploadedAt:   new Date(),
        });

        const out = await svc.getMediaCenter(INSPECTION_ID, TENANT);
        expect(out.pool.find(p => p.id === 'foreign-pool')).toBeUndefined();

        await expect(svc.attachPoolPhoto(INSPECTION_ID, TENANT, 'foreign-pool', 'item-cover'))
            .rejects.toThrow(/not found/i);
    });

    describe('photo uploads accept only jpeg, png and heic, up to the size ceiling', () => {
        const upload = {
            'item photo': (file: File) => svc.uploadPhoto(INSPECTION_ID, TENANT, 'item-cover', file),
            'pool photo': (file: File) => svc.uploadPoolPhoto(INSPECTION_ID, TENANT, file),
        };

        it.each(Object.keys(upload) as (keyof typeof upload)[])('%s: a body that is not a jpeg, png or heic image is a 400 and stores nothing, whatever it is declared as', async (name) => {
            const notImages = [SVG_BYTES, HTML_BYTES, ZIP_BYTES, EXE_BYTES, WEBP_BYTES, AVIF_BYTES, new Uint8Array(0), JPEG_BYTES.subarray(0, 2), HEIC_BYTES.subarray(0, 11)];
            for (const bytes of notImages) {
                for (const type of ['image/jpeg', 'image/svg+xml', '']) {
                    await expect(upload[name](new File([bytes], 'a.jpg', { type }))).rejects.toMatchObject({ status: 400 });
                }
            }
            expect(r2Mock.put).not.toHaveBeenCalled();
            // Control: real jpeg bytes under the same name and declared type are stored.
            await expect(upload[name](new File([JPEG_BYTES], 'a.jpg', { type: 'image/jpeg' }))).resolves.toBeDefined();
            expect(r2Mock.put).toHaveBeenCalledTimes(1);
        });

        // The stored key extension and content type follow the bytes, whatever the client declared.
        it.each(Object.keys(upload) as (keyof typeof upload)[])('%s: the bytes decide the stored type, so a mislabelled or untyped genuine image is accepted', async (name) => {
            const cases: [Uint8Array<ArrayBuffer>, string, string, string][] = [
                [JPEG_BYTES, '', 'image/jpeg', 'jpg'],
                [JPEG_BYTES, 'application/octet-stream', 'image/jpeg', 'jpg'],
                [PNG_BYTES, 'application/octet-stream', 'image/png', 'png'],
                [HEIC_BYTES, '', 'image/heic', 'heic'],
                [PNG_BYTES, 'image/jpeg', 'image/png', 'png'],
                [HEIC_BYTES, 'image/jpeg', 'image/heic', 'heic'],
                [JPEG_BYTES, 'image/png', 'image/jpeg', 'jpg'],
                [JPEG_BYTES, 'IMAGE/JPEG; charset=x', 'image/jpeg', 'jpg'],
            ];
            for (const [bytes, declared, contentType, ext] of cases) {
                r2Mock.put.mockClear();
                await expect(upload[name](new File([bytes], 'IMG_1.weird', { type: declared }))).resolves.toBeDefined();
                const [key, , opts] = r2Mock.put.mock.calls[0] as [string, unknown, { httpMetadata: { contentType: string } }];
                expect(key.endsWith(`.${ext}`), `${declared} -> ${key}`).toBe(true);
                expect(opts.httpMetadata.contentType).toBe(contentType);
            }
        });

        it.each(Object.keys(upload) as (keyof typeof upload)[])('%s: a file over the ceiling is a 413 and stores nothing', async (name) => {
            const big = new File([new Uint8Array(MAX_PHOTO_BYTES + 1)], 'big.jpg', { type: 'image/jpeg' });
            await expect(upload[name](big)).rejects.toMatchObject({ status: 413, code: 'PHOTO_TOO_LARGE' });
            // Control: the unsupported-type refusal keeps its own code, so the two stay distinguishable.
            await expect(upload[name](new File([HTML_BYTES], 'a.jpg', { type: 'image/jpeg' }))).rejects.toMatchObject({ status: 400, code: 'UNSUPPORTED_PHOTO_TYPE' });
            expect(r2Mock.put).not.toHaveBeenCalled();
        });
    });

    // The cover is chosen by the key a photo SHOWS: its cropped or annotated file once it has one. A freshly baked file may
    // not be in the results row yet (it is written late under collaborative editing), so a derivative of a KNOWN photo
    // is accepted when it exists in storage. A key that merely sits under the folder is not enough: the cover must resolve.
    describe('isInspectionPhotoKey', () => {
        const folder = `${TENANT}/inspections/${INSPECTION_ID}/photos/`;
        const exists = () => r2Mock.head.mockResolvedValue({ key: 'present' });
        beforeEach(async () => {
            await testDb.insert(schema.inspectionResults).values({
                id: 'res-guard', tenantId: TENANT, inspectionId: INSPECTION_ID,
                data: { 'item-cover': { photos: [{ key: `${folder}MED.jpg`, croppedKey: 'k-cropped' }] } },
                lastSyncedAt: new Date(),
            });
        });

        it('accepts a key the results name (original, cropped), without asking storage', async () => {
            expect(await svc.isInspectionPhotoKey(INSPECTION_ID, TENANT, `${folder}MED.jpg`)).toBe(true);
            expect(await svc.isInspectionPhotoKey(INSPECTION_ID, TENANT, 'k-cropped')).toBe(true);
            expect(r2Mock.head).not.toHaveBeenCalled();
        });

        it('accepts an existing derivative of a known photo', async () => {
            exists();
            expect(await svc.isInspectionPhotoKey(INSPECTION_ID, TENANT, `${folder}MED.annotated.a1b2c3d4.png`)).toBe(true);
            expect(await svc.isInspectionPhotoKey(INSPECTION_ID, TENANT, `${folder}MED.cropped.a1b2c3d4.jpg`)).toBe(true);
            expect(await svc.isInspectionPhotoKey(INSPECTION_ID, TENANT, `${folder}MED.annotated.png`)).toBe(true); // the older unrevised name
            expect(r2Mock.head).toHaveBeenCalledWith(`${folder}MED.annotated.a1b2c3d4.png`);
        });

        it('refuses a file that does not exist, and fails closed when storage cannot answer', async () => {
            r2Mock.head.mockResolvedValue(null);
            expect(await svc.isInspectionPhotoKey(INSPECTION_ID, TENANT, `${folder}MED.annotated.a1b2c3d4.png`)).toBe(false);
            r2Mock.head.mockRejectedValue(new Error('r2 down'));
            expect(await svc.isInspectionPhotoKey(INSPECTION_ID, TENANT, `${folder}MED.annotated.a1b2c3d4.png`)).toBe(false);
        });

        it('refuses a derivative of a photo this inspection does not have, and names outside the derivative family', async () => {
            exists();
            expect(await svc.isInspectionPhotoKey(INSPECTION_ID, TENANT, `${folder}OTHER.annotated.a1b2c3d4.png`)).toBe(false);
            expect(await svc.isInspectionPhotoKey(INSPECTION_ID, TENANT, `${folder}MED.png`)).toBe(false);
            expect(await svc.isInspectionPhotoKey(INSPECTION_ID, TENANT, `${folder}MED.annotated.a1b2c3d4.gif`)).toBe(false);
            expect(await svc.isInspectionPhotoKey(INSPECTION_ID, TENANT, `${folder}nested/MED.annotated.a1b2c3d4.png`)).toBe(false);
            expect(await svc.isInspectionPhotoKey(INSPECTION_ID, TENANT, `${folder}../MED.annotated.a1b2c3d4.png`)).toBe(false);
        });

        it('refuses another inspection\'s or another tenant\'s folder, and an unknown key', async () => {
            exists();
            expect(await svc.isInspectionPhotoKey(INSPECTION_ID, TENANT, `${TENANT}/inspections/OTHER/photos/MED.annotated.a1b2c3d4.png`)).toBe(false);
            expect(await svc.isInspectionPhotoKey(INSPECTION_ID, TENANT, `OTHER-TENANT/inspections/${INSPECTION_ID}/photos/MED.annotated.a1b2c3d4.png`)).toBe(false);
            expect(await svc.isInspectionPhotoKey(INSPECTION_ID, TENANT, 'unknown-key')).toBe(false);
        });
    });
});
