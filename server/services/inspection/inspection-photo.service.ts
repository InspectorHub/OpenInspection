import { eq, and } from 'drizzle-orm';
// `templates` is deliberately absent: #307 removed the live-template fallback
// from the photo-drawer label map, so this file never reads the templates row.
import { inspectionResults, inspectionMediaPool } from '../../lib/db/schema';
import { resolveAddressedResultsRow } from '../../lib/inspection/reports';
import { Errors } from '../../lib/errors';
import { findingKey, DEFAULT_UNIT } from '@core/field-ui/shared/finding-key';
import type { ImagesBinding } from '../../lib/media/strip-exif';
import { sniffedPhotoExt, storePhotoAtKey } from '../../lib/media/store-photo';
import { applyReorder, applyDetach, applyRevert, moveEntry } from '../../lib/media/photo-ops';
import type { PhotoEntry } from '../../lib/media/collect-attached';
import type { ScopedDB } from '../../lib/db/scoped';
import { InspectionSubService } from './base';
import type { InspectionService } from '../inspection.service';
import { r2Keys, photoMediaId } from '../../lib/r2-keys';
import { parseResultData } from '../../lib/inspection/results-data';
import { isExistingDerivative } from '../../lib/media/derivative-key';
import { copyPhotoEntries, photoIdentity, type CopiedPhotoKeys } from './copy-report-photos';


/**
 * Photo + media handling: R2 upload (EXIF strip), media center aggregation,
 * loose pool upload/attach/delete, item-photo reorder/detach/revert/move, and
 * the cover-key validation predicate. Ownership checks call back through the
 * facade (getInspection).
 */
export class InspectionPhotoService extends InspectionSubService {
    constructor(
        db: D1Database,
        r2: R2Bucket | undefined,
        sdb: ScopedDB | undefined,
        kv: KVNamespace | undefined,
        images: ImagesBinding | undefined,
        private facade: InspectionService,
    ) {
        super(db, r2, sdb, kv, images);
    }

    /**
     * Validate size, strip GPS/EXIF on ingest, and store the photo bytes at
     * `key`. Shared by the item-photo and pool-photo upload paths.
     *
     * N2 — the EXIF strip is a fallback for any path that skipped the client
     * canvas bake (original-quality uploads, direct API callers, browsers
     * without createImageBitmap); it fails open when env.IMAGES is absent
     * (standalone) — the client bake remains the primary guarantee.
     *
     * A-9 — the original upload filename is preserved in customMetadata so the
     * serve route can set Content-Disposition without parsing it back out of
     * the key (which may carry a sanitized variant).
     */
    /**
     * Persist a results `data` map: UPDATE the located row by id, or INSERT a
     * fresh inspection_results row when none exists. Shared by the photo
     * mutators (which pre-load the row and mutate `data` in place).
     */
    private async upsertResultData(
        tenantId: string,
        inspectionId: string,
        data: object,
        existingId: string | undefined,
        reportId?: string,
    ): Promise<void> {
        const db = this.getDrizzle();
        if (existingId) {
            await db.update(inspectionResults)
                .set({ data: data as unknown as object, lastSyncedAt: new Date() })
                .where(and(eq(inspectionResults.id, existingId), eq(inspectionResults.tenantId, tenantId)));
        } else {
            await db.insert(inspectionResults).values({
                id:           crypto.randomUUID(),
                tenantId,
                inspectionId,
                ...(reportId ? { reportId } : {}),
                data:         data as unknown as object,
                lastSyncedAt: new Date(),
            });
        }
    }

    private async putPhoto(r2: R2Bucket, key: string, file: File): Promise<void> {
        await storePhotoAtKey(r2, this.images, key, file);
    }

    /**
     * Multi-photo upload to R2.
     */
    async uploadPhoto(id: string, tenantId: string, _itemId: string, file: File) {
        if (!this.r2) throw Errors.BadRequest('Storage not available');
        await this.facade.getInspection(id, tenantId); // Ownership check

        const mediaId = crypto.randomUUID();
        const key = r2Keys.inspectionPhoto(tenantId, id, mediaId, await sniffedPhotoExt(file));
        await this.putPhoto(this.r2, key, file);
        return key;
    }

    /**
     * Copy photos already stored under this inspection onto fresh keys in the same inspection,
     * so one shot can be referenced from another item or defect row as an independent file:
     * deleting or re-cropping either copy never touches the other, and the report numbers each
     * copy separately. Only keys directly inside this inspection's own photos folder are read;
     * anything else is refused before any object is touched. Answers one slot per requested
     * entry, in order: the new keys, or null when that entry could not be copied.
     */
    async copyPhotosWithinInspection(
        id: string,
        tenantId: string,
        entries: Array<{ key: string; croppedKey?: string; annotatedKey?: string; mediaId?: string }>,
    ): Promise<Array<CopiedPhotoKeys | null>> {
        if (!this.r2) throw Errors.BadRequest('Storage not available');
        await this.facade.getInspection(id, tenantId); // Ownership check
        const prefix = r2Keys.inspectionPhotosPrefix(tenantId, id);
        for (const entry of entries) {
            for (const key of [entry.key, entry.croppedKey, entry.annotatedKey]) {
                if (key && (!key.startsWith(prefix) || key.slice(prefix.length).includes('/'))) {
                    throw Errors.NotFound('Photo not found');
                }
            }
        }
        const outcome = await copyPhotoEntries(
            this.r2,
            { tenantId, sourceInspectionId: id, targetInspectionId: id, freshIds: true, maxCalls: entries.length * 15 },
            entries,
        );
        return entries.map((entry) => outcome.copies.get(photoIdentity(entry)) ?? null);
    }

    /**
     * Round-2 backlog #9 — atomically attach a pool photo to an item.
     * Moves the photo entry into inspection_results.data[itemId].photos[]
     * and deletes the pool row. The R2 object is preserved (only the
     * pointer moves) so an in-flight drag can be replayed safely.
     */
    async attachPoolPhoto(
        inspectionId: string,
        tenantId: string,
        poolId: string,
        itemId: string,
        sectionId?: string,
        reportId?: string,
    ): Promise<{ key: string; itemId: string; photoIndex: number }> {
        if (!itemId) throw Errors.BadRequest('itemId is required');
        await this.facade.getInspection(inspectionId, tenantId); // ownership check
        const db = this.getDrizzle();

        const poolRow = await db.select().from(inspectionMediaPool)
            .where(and(
                eq(inspectionMediaPool.id, poolId),
                eq(inspectionMediaPool.inspectionId, inspectionId),
                eq(inspectionMediaPool.tenantId, tenantId),
            ))
            .get();
        if (!poolRow) throw Errors.NotFound('Pool photo not found');
        // Attaching writes `{ key: r2Key }` as a photo; for a video that key is the clip, which no image route can serve.
        if (poolRow.mediaType === 'video') throw Errors.BadRequest('A video cannot be attached as a photo');

        // Locate or create the inspection_results row, then append the
        // photo to data[key].photos[].
        interface ResultEntry { photos?: Array<{ key: string }> }
        // Unnamed means the primary report: its row, never a sibling's.
        const { report, row: existing } = await resolveAddressedResultsRow(db, tenantId, inspectionId, reportId);

        const data = parseResultData<Record<string, ResultEntry>>(existing?.data);
        const key = sectionId ? findingKey(DEFAULT_UNIT, sectionId, itemId) : itemId;
        const entry = data[key] ?? data[itemId] ?? {};
        const photos = Array.isArray(entry.photos) ? entry.photos.slice() : [];
        photos.push({ key: poolRow.r2Key });
        data[key] = { ...entry, photos };
        if (key !== itemId) delete data[itemId]; // migrate on write
        const photoIndex = photos.length - 1;

        await this.upsertResultData(tenantId, inspectionId, data, existing?.id, report?.id);

        // The pool row is a staging pointer only; once the photo key is written
        // into results.data the pool row is always removed (the R2 object is
        // preserved). DB-16: the report cover now references an R2 key, not a
        // pool row id, so there is no longer a "cover anchor" reason to keep it.
        await db.delete(inspectionMediaPool)
            .where(and(
                eq(inspectionMediaPool.id, poolId),
                eq(inspectionMediaPool.tenantId, tenantId),
            ));

        return { key: poolRow.r2Key, itemId, photoIndex };
    }

    /** The pure photo ops throw plain errors for an input they cannot honour; say so as a 400, not a 500. */
    private badRequestOnOpError<T>(op: () => T): T {
        try { return op(); } catch (err) { throw Errors.BadRequest(err instanceof Error ? err.message : 'invalid photo operation'); }
    }

    /**
     * Shared read/transform/write for the single-item photo-array ops
     * (reorder / detach / revert). Each loads the primary report's inspection_results
     * row, resolves the item entry (finding-key with legacy itemId fallback),
     * runs `transform` on its photos[], and persists. Ownership is checked
     * first. Throws NotFound when no results row exists and BadRequest when
     * the resolved item has no photos.
     */
    private async mutateItemPhotos(
        inspectionId: string,
        tenantId: string,
        itemId: string,
        sectionId: string | undefined,
        transform: (photos: { key: string }[]) => { key: string }[],
        reportId?: string,
    ): Promise<void> {
        await this.facade.getInspection(inspectionId, tenantId); // ownership check
        const db = this.getDrizzle();
        const { row } = await resolveAddressedResultsRow(db, tenantId, inspectionId, reportId);
        if (!row) throw Errors.NotFound('Results not found');
        const data = parseResultData<Record<string, { photos?: { key: string }[] }>>(row.data);
        const key = sectionId ? findingKey(DEFAULT_UNIT, sectionId, itemId) : itemId;
        const entry = data[key] ?? data[itemId];
        if (!entry?.photos) throw Errors.BadRequest('no photos for item');
        entry.photos = transform(entry.photos);
        data[key] = entry;
        await db.update(inspectionResults)
            .set({ data: data as unknown as object, lastSyncedAt: new Date() })
            .where(and(eq(inspectionResults.id, row.id), eq(inspectionResults.tenantId, tenantId)));
    }

    /**
     * Media Studio (Plan 3, P4) — reorder an item's photos[] so the array
     * order matches the report photo order. Pure permutation: the submitted
     * key set must equal the current one (no add/drop). Reuses the pure
     * {@link applyReorder} op.
     */
    async reorderItemPhotos(
        inspectionId: string,
        tenantId: string,
        itemId: string,
        order: string[],
        sectionId?: string,
        reportId?: string,
    ): Promise<void> {
        await this.mutateItemPhotos(inspectionId, tenantId, itemId, sectionId,
            (photos) => this.badRequestOnOpError(() => applyReorder(photos, order)), reportId);
    }

    /**
     * Media Studio (Plan 3, P4) — detach a photo from an item: drop the
     * array entry, keep the R2 object (it may live in the pool / elsewhere).
     * Reuses the pure {@link applyDetach} op.
     */
    async detachItemPhoto(
        inspectionId: string,
        tenantId: string,
        itemId: string,
        photoIndex: number,
        sectionId?: string,
        reportId?: string,
    ): Promise<void> {
        await this.mutateItemPhotos(inspectionId, tenantId, itemId, sectionId,
            (photos) => applyDetach(photos, photoIndex), reportId);
    }

    /**
     * Media Studio (Plan 3) — revert a photo's edits to the original: drop
     * the annotated derivative (annotatedKey/annotationsJson), keep the
     * source key. Non-destructive editing's "undo". Reuses {@link applyRevert}.
     */
    async revertPhotoEdits(
        inspectionId: string,
        tenantId: string,
        itemId: string,
        photoIndex: number,
        sectionId?: string,
        reportId?: string,
    ): Promise<void> {
        await this.mutateItemPhotos(inspectionId, tenantId, itemId, sectionId,
            (photos) => this.badRequestOnOpError(() => applyRevert(photos, photoIndex)), reportId);
    }

    /**
     * Media Studio (Plan 3, Task 9b) — move a photo from one item to another:
     * detach from the source item's photos[] and append (with all its
     * derivatives) to the target item's photos[]. Both entries live in the same
     * inspection_results.data map, so this is one read/write on the primary report's row.
     * Reuses the pure {@link moveEntry} op.
     */
    async moveItemPhoto(
        inspectionId: string,
        tenantId: string,
        fromItemId: string,
        photoIndex: number,
        toItemId: string,
        fromSectionId?: string,
        toSectionId?: string,
        reportId?: string,
    ): Promise<{ toItemId: string; photoIndex: number }> {
        await this.facade.getInspection(inspectionId, tenantId); // ownership check
        const db = this.getDrizzle();
        const { row: rowSel } = await resolveAddressedResultsRow(db, tenantId, inspectionId, reportId);
        if (!rowSel) throw Errors.NotFound('Results not found');
        const data = parseResultData<Record<string, { photos?: PhotoEntry[] }>>(rowSel.data);
        const fromKey = fromSectionId ? findingKey(DEFAULT_UNIT, fromSectionId, fromItemId) : fromItemId;
        const toKey   = toSectionId   ? findingKey(DEFAULT_UNIT, toSectionId, toItemId)     : toItemId;
        const fromEntry = data[fromKey] ?? data[fromItemId];
        if (!fromEntry?.photos) throw Errors.BadRequest('no photos for source item');
        const toEntry = data[toKey] ?? data[toItemId] ?? {};
        const moved = moveEntry(fromEntry.photos, toEntry.photos ?? [], photoIndex);
        data[fromKey] = { ...fromEntry, photos: moved.from };
        data[toKey]   = { ...toEntry,   photos: moved.to };
        await db.update(inspectionResults)
            .set({ data: data as unknown as object, lastSyncedAt: new Date() })
            .where(and(eq(inspectionResults.id, rowSel.id), eq(inspectionResults.tenantId, tenantId)));
        return { toItemId, photoIndex: moved.to.length - 1 };
    }

    /**
     * DB-16 — is `key` the R2 key of a photo belonging to this inspection? The cover (`inspections.cover_photo_id`) must
     * always resolve. True for an attached item photo (`photos[].key` / `.croppedKey` / `.annotatedKey`) or a pool row's
     * r2Key, else for an EXISTING baked derivative of a photo this inspection has (`isExistingDerivative`). Tenant-scoped.
     */
    async isInspectionPhotoKey(inspectionId: string, tenantId: string, key: string): Promise<boolean> {
        if (!key) return false;
        const db = this.getDrizzle();
        // 1. Loose pool photos.
        const pool = await db.select({ r2Key: inspectionMediaPool.r2Key })
            .from(inspectionMediaPool)
            .where(and(
                eq(inspectionMediaPool.inspectionId, inspectionId),
                eq(inspectionMediaPool.tenantId, tenantId),
            ))
            .all();
        if (pool.some(p => p.r2Key === key)) return true;
        const known = new Set(pool.map(p => photoMediaId(p.r2Key) ?? '')); // the photos this inspection has, by mediaId

        // 2. Attached item photos in inspection_results.data[*].photos[].
        const rows = await db.select({ data: inspectionResults.data })
            .from(inspectionResults)
            .where(and(
                eq(inspectionResults.inspectionId, inspectionId),
                eq(inspectionResults.tenantId, tenantId),
            ))
            .all();
        for (const row of rows) {
            if (!row.data) continue;
            const data = parseResultData<Record<string, { photos?: Array<{ key?: string; croppedKey?: string; annotatedKey?: string }> }>>(row.data);
            for (const entry of Object.values(data)) {
                const photos = Array.isArray(entry?.photos) ? entry.photos : [];
                for (const p of photos) {
                    if (p?.key === key || p?.croppedKey === key || p?.annotatedKey === key) return true;
                    if (p?.key) known.add(photoMediaId(p.key) ?? '');
                }
            }
        }
        return isExistingDerivative(this.r2, r2Keys.inspectionPhotosPrefix(tenantId, inspectionId), key, known);
    }
}
