import { and, eq, getTableColumns, inArray } from 'drizzle-orm';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import { inspections, inspectionTombstones, reportTranslations, reports, videoUploadParts, videoUploads } from '../../lib/db/schema';
import { inspectionScopedTables } from '../../lib/db/scoped-tables';
import { r2Keys } from '../../lib/r2-keys';
import { abortStorage } from '../video/chunked-upload.service';
import { purgeCollabDocs, type CollabPurgeOutcome } from './collab-purge';
import type { CollabNamespaces } from '../../lib/collab/collab-namespaces';

/**
 * Hard-delete an inspection and EVERY row + R2 asset it owns.
 *
 * D1 does not enforce foreign keys at runtime, so the `onDelete:'cascade'`
 * relations declared on child tables are inert — deleting only the inspection
 * row orphans results, services, invoices, agreement requests/signers, media
 * pool, report versions, messages, repair requests, units, tags, and (critically)
 * `inspection_access_tokens` that still resolve `/api/public/*` for the deleted
 * inspection, plus leaks the R2 objects. The child-table set is DERIVED from the
 * schema (every table with an `inspection_id` column) so it cannot drift.
 *
 * The caller MUST have already verified the inspection belongs to `tenantId`.
 *
 * When `collab` (the collab Durable Object namespace) is passed, the storage behind
 * each of the inspection's reports is purged AFTER every row and R2 asset is gone.
 * That purge is best effort and its outcome is returned rather than thrown: see
 * `purgeCollabDocs`. Omitting it leaves collab storage alone (`skipped`). `collab` names the pinned namespace and, when
 * pinning is on, the old one, so objects created before pinning are purged too (see `collabNamespaces`).
 */
export async function deleteInspectionCascade(
    db: DrizzleD1Database,
    r2: R2Bucket,
    tenantId: string,
    inspectionId: string,
    collab?: CollabNamespaces,
): Promise<CollabPurgeOutcome> {
    // 0a. Remember the id first. A failed write stops the delete with nothing removed, which is the safe direction:
    // the delete can be retried; a deleted inspection with no tombstone cannot be repaired. The row is what stops a
    // create replayed later by a device that minted the id from bringing the inspection back.
    await db.insert(inspectionTombstones)
        .values({ tenantId, inspectionId, deletedAt: new Date() })
        .onConflictDoNothing();

    // 0. Rows owned by a REPORT rather than by the inspection.
    //
    // The derived set below is every table carrying `inspection_id`, and it is
    // derived precisely so it cannot drift. What it cannot see is a table one
    // hop further out: `report_translations` is keyed by `report_id`, so the
    // loop deleted the reports and left the translated copy of their text
    // behind under an id nothing resolves. The retention catalogue excludes
    // that table from the calendar sweep on the ground that a translation dies
    // with its report, so this hop is what makes the exclusion true.
    //
    // The join is on `report_id` rather than fixing this by adding an
    // `inspection_id` column, which is what would have put the table in the
    // derived set automatically. A translation's owner is the DOCUMENT, and a
    // key that lies about what owns the row is a worse price than a hand-written
    // hop. The cost is that this hop is hand-written, which is why the
    // schema-shape guard in `inspection-cascade.spec.ts` fails the build if a
    // second `report_id`-keyed table ever appears without being handled here.
    //
    // BEFORE the loop, not after: `reports` is in the derived set, and its ids
    // are the only thing that can name these rows.
    const reportIds = (await db.select({ id: reports.id })
        .from(reports)
        .where(and(eq(reports.tenantId, tenantId), eq(reports.inspectionId, inspectionId))))
        .map((r) => r.id);
    if (reportIds.length > 0) {
        await db.delete(reportTranslations).where(and(
            eq(reportTranslations.tenantId, tenantId),
            inArray(reportTranslations.reportId, reportIds),
        ));
    }

    // 0b. Unfinished chunked video uploads. The ledger rows go with the derived set below, and the part rows carry
    // no `inspection_id`, so both the storage abort and the part rows must be dealt with while the ledger can still
    // name them. The abort is best effort (a failure is logged inside and never stops the delete); a finished
    // upload's object is removed with the rest of the inspection's media under its R2 prefix.
    const uploadScope = and(eq(videoUploads.tenantId, tenantId), eq(videoUploads.inspectionId, inspectionId));
    const uploads = await db.select({ r2Key: videoUploads.r2Key, uploadId: videoUploads.uploadId, state: videoUploads.state })
        .from(videoUploads).where(uploadScope);
    for (const upload of uploads) {
        if (upload.state === 'open' || upload.state === 'completing') await abortStorage(r2, upload);
    }
    if (uploads.length > 0) {
        await db.delete(videoUploadParts).where(and(
            eq(videoUploadParts.tenantId, tenantId),
            inArray(videoUploadParts.mediaId, db.select({ id: videoUploads.mediaId }).from(videoUploads).where(uploadScope)),
        ));
    }

    // 1. Child rows (order irrelevant — D1 does not enforce FKs).
    for (const tbl of inspectionScopedTables()) {
        const col = getTableColumns(tbl).inspectionId as never;
        await db.delete(tbl).where(eq(col, inspectionId));
    }

    // 2. R2 objects — every inspection asset lives under `{tenantId}/inspections/{id}/`, and the files attached to the
    // inspection's messages under `{tenantId}/messages/{id}/` (see messageAttachmentPrefix). Both prefixes end in the
    // inspection id and a slash, so neither can reach another inspection's objects.
    for (const prefix of [`${tenantId}/inspections/${inspectionId}/`, r2Keys.messageAttachmentPrefix(tenantId, inspectionId)]) {
        let cursor: string | undefined;
        do {
            const list = await r2.list({ prefix, limit: 1000, ...(cursor ? { cursor } : {}) });
            if (list.objects.length) await r2.delete(list.objects.map((o) => o.key));
            cursor = list.truncated ? list.cursor : undefined;
        } while (cursor);
    }

    // 3. Finally the inspection row itself (keyed by `id`, not `inspection_id`).
    // Tenant-scoped so a cross-tenant id can never delete another tenant's row.
    await db.delete(inspections).where(and(eq(inspections.id, inspectionId), eq(inspections.tenantId, tenantId)));

    // 4. Collab Durable Objects, last: the ids above were read before their rows went.
    return purgeCollabDocs(collab, tenantId, inspectionId, reportIds);
}
