import { eq, and, sql } from 'drizzle-orm';
import { inspections, inspectionResults, inspectionMediaPool } from '../../lib/db/schema';
import { Errors } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { parseFindingKey } from '@core/field-ui/shared/finding-key';
import type { ImagesBinding } from '../../lib/media/strip-exif';
import { sniffedPhotoExt, storePhotoAtKey } from '../../lib/media/store-photo';
import { collectAttachedPhotos } from '../../lib/media/collect-attached';
import type { ScopedDB } from '../../lib/db/scoped';
import { InspectionSubService } from './base';
import { templateSnapshotSectionsOrNone } from './shared';
import type { InspectionService } from '../inspection.service';
import { r2Keys } from '../../lib/r2-keys';
import { loadFrozenFileKeys } from '../../lib/report-snapshot';

/** D1's JSON column comes back as a string (D1) or a parsed object (driver
 *  cache). Normalize either into a record; an empty object when absent. */
export function parseResultData<T = Record<string, never>>(data: unknown): T {
    if (!data) return {} as T;
    return (typeof data === 'string' ? JSON.parse(data) : data) as T;
}

/**
 * Loose-pool + Media Center slice of the inspection photo service.
 *
 * Split out of ./inspection-photo.service.ts so both files stay under the
 * large-file ceiling. The facade (../inspection.service.ts) owns one of
 * each service and delegates: item-photo mutations stay in
 * InspectionPhotoService, pool upload / Media Center aggregation / pool
 * delete live here. Method bodies are byte-identical to the original.
 */
export class InspectionPhotoPoolService extends InspectionSubService {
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

    private async putPhoto(r2: R2Bucket, key: string, file: File): Promise<void> {
        await storePhotoAtKey(r2, this.images, key, file);
    }

    /**
     * Round-2 backlog #9 — Media Center.
     *
     * Aggregates every photo associated with an inspection in two groups:
     *   - `attached` — photos already pinned to a specific item, sourced
     *     from inspection_results.data[itemId].photos[]. Includes the item
     *     label and section title so the drawer card can show provenance.
     *   - `pool`     — loose photos uploaded to the inspection_media_pool
     *     table that have not yet been dragged onto an item.
     *
     * Sections/items come from the inspection's template snapshot when
     * available (so a mid-inspection template edit doesn't break labels);
     * otherwise we fall back to the live template row.
     */
    async getMediaCenter(
        inspectionId: string,
        tenantId: string,
    ): Promise<{
        attached: Array<{
            key: string;
            originalKey: string;
            url: string;
            itemId: string;
            itemLabel: string;
            sectionId: string;
            sectionTitle: string;
            photoIndex: number;
            annotated: boolean;
            defectId?: string; unitId?: string;
        }>;
        pool: Array<{
            id: string;
            key: string;
            url: string;
            uploadedAt: number;
            takenAt: number | null;
        }>;
    }> {
        const db = this.getDrizzle();

        const insp = await db.select().from(inspections)
            .where(and(eq(inspections.id, inspectionId), eq(inspections.tenantId, tenantId)))
            .get();
        if (!insp) throw Errors.NotFound('Inspection not found');

        // Resolve the section/item label map from the inspection's own
        // snapshot, and from nothing else (#307). This used to fall back to the
        // live template row; that made the snapshot optional in practice, and a
        // label map built from today's template can name an item this
        // inspection never had. Without a snapshot the map is empty and each
        // item is its own label, exactly as this code already degraded — but
        // the miss is now LOGGED with the inspection id rather than silent.
        interface SchemaItemLite { id: string; label?: string; title?: string }
        interface SchemaSectionLite { id: string; title?: string; name?: string; items?: SchemaItemLite[] }
        const sections = templateSnapshotSectionsOrNone<SchemaSectionLite>(insp, tenantId);

        const itemMeta = new Map<string, { itemLabel: string; sectionId: string; sectionTitle: string }>();
        for (const sec of sections) {
            const sectionTitle = sec.title || sec.name || 'Section';
            for (const item of (sec.items ?? [])) {
                itemMeta.set(item.id, {
                    itemLabel: item.label || item.title || item.id,
                    sectionId: sec.id,
                    sectionTitle,
                });
            }
        }

        // Pull results — photos live under data[itemId].photos[] plus the
        // canned/custom defect arrays. Mirrors the same shape used by
        // getReportData(). The walk is delegated to the pure
        // collectAttachedPhotos helper so it stays unit-testable.
        //
        // EVERY results row for this inspection, not "whichever one D1 hands
        // back first" (F57). Uniqueness on `inspection_results` is per REPORT —
        // `uq_results_report`, because one order can deliver a standard report
        // and a radon report — so an inspection can own several documents, and a
        // `.get()` over `inspection_id` answered about an arbitrary one of them.
        // That is how the editor's photo drawer said "No photos in this
        // inspection yet" while the item strip beside it showed two and the tab
        // badge said four: the strip and badge read the document that is OPEN,
        // this read a sibling document that happened to be empty. The question
        // the drawer asks is about the inspection, so answer for the inspection.
        //
        // A photo that somehow appears in two documents arrives twice; the
        // callers dedupe by R2 key (`flattenMedia`), which is the only identity
        // a photo has here.
        const resultsRows = await db.select().from(inspectionResults)
            .where(and(eq(inspectionResults.inspectionId, inspectionId), eq(inspectionResults.tenantId, tenantId)))
            .all();

        const attached = resultsRows.flatMap((row) => collectAttachedPhotos(
            parseResultData(row.data),
            itemMeta,
            (key) => `/api/inspections/${inspectionId}/photo?key=${encodeURIComponent(key)}`,
            (k) => { const pk = parseFindingKey(k); return { itemId: pk.itemId, sectionId: pk.sectionId, unitId: pk.unitId }; },
        ));

        // Pool — loose uploads, ordered newest first.
        const poolRows = await db.select().from(inspectionMediaPool)
            .where(and(
                eq(inspectionMediaPool.inspectionId, inspectionId),
                eq(inspectionMediaPool.tenantId, tenantId),
            ))
            .orderBy(sql`${inspectionMediaPool.uploadedAt} desc`)
            .all();

        // A finished video is placed on its item the moment it is added; a video row left in the pool has no picture to show
        // and cannot be attached as a photo, so the loose-photo list never offers one.
        const pool = poolRows.filter(r => r.mediaType !== 'video').map(r => ({
            id:          r.id,
            key:         r.r2Key,
            url:         r.url,
            uploadedAt:  r.uploadedAt.getTime(),
            takenAt:     (r.exifData as { takenAt?: number } | null)?.takenAt ?? null,
        }));

        return { attached, pool };
    }

    /**
     * Round-2 backlog #9 — bulk upload to the loose pool. The photo is not
     * tied to any item until the inspector drags its card onto an item
     * textarea; see {@link attachPoolPhoto}.
     */
    async uploadPoolPhoto(
        inspectionId: string,
        tenantId: string,
        file: File,
        opts?: { takenAt?: number | null | undefined },
    ): Promise<{
        id: string;
        key: string;
        url: string;
        uploadedAt: number;
        takenAt: number | null;
    }> {
        if (!this.r2) throw Errors.BadRequest('Storage not available');
        await this.facade.getInspection(inspectionId, tenantId); // ownership check

        const id = crypto.randomUUID();
        const mediaId = id; // the pool row id serves as the stable mediaId
        const key = r2Keys.inspectionPhoto(tenantId, inspectionId, mediaId, await sniffedPhotoExt(file));
        await this.putPhoto(this.r2, key, file);

        const uploadedAt = Date.now();
        const takenAt = (opts?.takenAt && Number.isFinite(opts.takenAt) && opts.takenAt > 0) ? opts.takenAt : null;
        const url = `/api/inspections/${inspectionId}/photo?key=${encodeURIComponent(key)}`;
        const exifData = takenAt !== null ? { takenAt } : null;

        const db = this.getDrizzle();
        await db.insert(inspectionMediaPool).values({
            id,
            inspectionId,
            tenantId,
            r2Key: key,
            url,
            uploadedAt: new Date(uploadedAt),
            exifData,
        });

        return { id, key, url, uploadedAt, takenAt };
    }

    /**
     * Round-2 backlog #9 — delete a loose pool photo (drag cancel / cleanup).
     * Hard-deletes both the DB row and the R2 object.
     */
    async deletePoolPhoto(
        inspectionId: string,
        tenantId: string,
        poolId: string,
    ): Promise<void> {
        await this.facade.getInspection(inspectionId, tenantId); // ownership check
        const db = this.getDrizzle();

        const row = await db.select().from(inspectionMediaPool)
            .where(and(
                eq(inspectionMediaPool.id, poolId),
                eq(inspectionMediaPool.inspectionId, inspectionId),
                eq(inspectionMediaPool.tenantId, tenantId),
            ))
            .get();
        if (!row) throw Errors.NotFound('Pool photo not found');

        // P8 — block deletion when this pool photo is still wired as the
        // report cover (either the uncropped source or the baked crop), which
        // would orphan the cover. Force the user to clear the cover first.
        const insp = await db.select({ coverPhotoId: inspections.coverPhotoId, coverImageKey: inspections.coverImageKey })
            .from(inspections)
            .where(and(eq(inspections.id, inspectionId), eq(inspections.tenantId, tenantId)))
            .get();
        if (insp && (insp.coverPhotoId === row.r2Key || insp.coverImageKey === row.r2Key)) {
            throw Errors.Conflict('This photo is set as the report cover — clear the cover first.');
        }

        // A photo a published version shows is part of that frozen report (and of its PDFs) however the working copy
        // has changed: deleting the stored file would leave the client's page with a broken picture.
        if ((await loadFrozenFileKeys(this.getDrizzle(), tenantId, inspectionId)).has(row.r2Key)) {
            throw Errors.Conflict('This photo is part of a published version of the report and cannot be deleted.');
        }

        await db.delete(inspectionMediaPool)
            .where(and(
                eq(inspectionMediaPool.id, poolId),
                eq(inspectionMediaPool.tenantId, tenantId),
            ));

        if (this.r2) {
            await this.r2.delete(row.r2Key).catch(err => {
                logger.warn('[media-pool] R2 delete failed', { key: row.r2Key, error: String(err) });
            });
        }
    }
}
