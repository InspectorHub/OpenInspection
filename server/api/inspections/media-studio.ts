// Media Studio sub-router: pluggable video backend (Stream or R2) lifecycle +
// PhotoStudio annotation/crop derivative bakes (annotations, cover crop,
// item/defect photo crop). Split out of media.ts to keep both files under the
// size ceiling. Behavior-preserving extraction from inspections.ts — handler
// bodies + route definitions are byte-identical to the original.
import { createApiRouter } from '../../lib/openapi-router';
import { auditFromContext } from '../../lib/audit';
import { getBaseUrl } from '../../lib/url';
import { Errors } from '../../lib/errors';
import { loadFrozenFileKeys } from '../../lib/report-snapshot';
import { logger } from '../../lib/logger';
import { MediaVideoService } from '../../services/media-video.service';
import { resolveVideoBackend } from '../../services/video/resolve';
import { verifiedPosterRef } from '../../services/video/r2-backend';
import { drizzle } from 'drizzle-orm/d1';
import { inspectionMediaPool, tenantConfigs } from '../../lib/db/schema';
import { eq, and, or } from 'drizzle-orm';
import { CoverCropSchema, PhotoCropSchema } from '../../lib/validations/inspection.schema';
import { registerR2VideoRoutes } from './media-video-r2';
import {
    videoCreateUploadRoute,
    videoFinalizeRoute,
    videoPosterRoute,
    videoDeleteRoute,
    updateMediaAnnotationsRoute,
    saveAnnotationRoute,
    setCoverCropRoute,
    cropItemPhotoRoute,
} from './media-studio-routes';
import { getDrizzle } from '../../lib/route-helpers';

// ── Route handlers ────────────────────────────────────────────────────────────

// Optional `sectionId` multipart field — present only for defect (composite-key)
// photos. Treats empty strings as absent.
function readSectionId(formData: Record<string, unknown>): string | undefined {
    const raw = formData['sectionId'];
    return typeof raw === 'string' && raw.length > 0 ? raw : undefined;
}

// #181 — resolve the tenant's collaborative-editing flag (authoritative server
// read, never a client-supplied field). Tenant-scoped; defaults to false when
// the row is absent or the lookup fails. When ON, the bake endpoints skip the
// inspection_results.data write so the Y.Doc / Durable Object stays the sole
// authoritative writer of that blob (the client mirrors the baked key into the
// doc). Mirrors the read in server/api/session-context.ts.
async function isCollabEditingEnabled(db: D1Database, tenantId: string): Promise<boolean> {
    try {
        const row = await drizzle(db)
            .select({ collabEditing: tenantConfigs.collabEditing })
            .from(tenantConfigs)
            .where(eq(tenantConfigs.tenantId, tenantId))
            .get();
        return row?.collabEditing === true;
    } catch (e) {
        logger.warn('[media-studio] collabEditing resolution failed', { error: (e as Error).message });
        return false;
    }
}

// Parse + validate the JSON-encoded crop transform from a multipart field.
// Throws BadRequest('invalid crop') on malformed JSON or schema mismatch.
function parseCrop<T>(formData: Record<string, unknown>, schema: { safeParse(v: unknown): { success: true; data: T } | { success: false } }): T {
    let rawCrop: unknown;
    try { rawCrop = JSON.parse(String(formData['crop'] ?? '{}')); }
    catch { throw Errors.BadRequest('invalid crop'); }
    const parsed = schema.safeParse(rawCrop);
    if (!parsed.success) throw Errors.BadRequest('invalid crop');
    return parsed.data;
}

const mediaStudioRoutes = createApiRouter();
mediaStudioRoutes.openapi(videoCreateUploadRoute, async (c) => {
    const { id } = c.req.valid('param');
    const tenantId = c.get('tenantId');
    // Ownership check (404 on cross-tenant); tenantId is from the JWT.
    await c.var.services.inspection.getInspection(id, tenantId);

    const { backend, provider } = await resolveVideoBackend(c, id);
    let out: { uploadURL: string; ref: { provider: 'stream'; streamUid: string } | { provider: 'r2'; mediaId: string; r2Key: string } };
    try {
        out = await backend.createUpload(id, { native: c.var.nativeClient === true, userId: c.get('user').sub });
    } catch (err) {
        // Cloudflare Stream rejects the direct-upload mint when the account has
        // no allocated minutes / Stream isn't provisioned (QuotaReachedError),
        // or on a transient Stream API failure. Translate to a typed 503 so the
        // editor can show WHY rather than a generic 500 the client blames on the
        // inspector's connection. The real Stream error is logged for ops.
        const detail = err instanceof Error ? err.message : String(err);
        logger.error('Video create-upload failed', { inspectionId: id, provider }, err instanceof Error ? err : undefined);
        const isQuota = /quota|capacity|allocated|minutes|storage/i.test(detail);
        throw Errors.ServiceUnavailable(
            isQuota
                ? 'Video uploads are unavailable — the video service has no remaining storage quota. Ask your administrator to enable Stream or add minutes.'
                : 'Video uploads are temporarily unavailable. Please try again later, or contact your administrator if it persists.',
        );
    }

    return c.json({
        success: true,
        data: {
            uploadURL: out.uploadURL,
            provider,
            ref: out.ref,
        },
    }, 200);
});
mediaStudioRoutes.openapi(videoFinalizeRoute, async (c) => {
    const { id } = c.req.valid('param');
    const ref = c.req.valid('json');
    const tenantId = c.get('tenantId');
    await c.var.services.inspection.getInspection(id, tenantId);

    // The upload was minted under one backend; finalize it there even if the plan changed since.
    const { backend } = await resolveVideoBackend(c, id, ref.provider);
    const posterRef = verifiedPosterRef(ref, tenantId, id);

    const { poolId } = await backend.finalize(ref, posterRef);
    const details = await backend.getDetails(ref);

    auditFromContext(c, 'inspection.media.video.finalize', 'inspection', {
        entityId: id,
        metadata: { poolId },
    });

    return c.json({
        success: true,
        data: {
            poolId,
            streamUid: ref.provider === 'stream' ? ref.streamUid : null,
            durationSec: details.durationSec ?? null,
            readyToStream: details.readyToStream,
        },
    }, 200);
});
mediaStudioRoutes.openapi(videoPosterRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { streamUid, posterPct } = c.req.valid('json');
    const tenantId = c.get('tenantId');
    await c.var.services.inspection.getInspection(id, tenantId);

    // Poster frame is Stream-only — uses MediaVideoService directly since
    // setPoster is not part of the VideoBackend interface (R2 videos use
    // the r2-upload-poster route to store a JPEG poster image instead).
    if (!c.env.STREAM) throw Errors.ServiceUnavailable('Stream video is not configured (missing STREAM binding).');
    const svc = new MediaVideoService(c.env.STREAM, tenantId, getBaseUrl(c));
    await svc.setPoster(streamUid, posterPct, id);

    // Persist posterPct on the pool row (best-effort; the Stream side is the
    // source of truth for the rendered thumbnail).
    const db = getDrizzle(c);
    await db.update(inspectionMediaPool)
        .set({ posterPct })
        .where(and(eq(inspectionMediaPool.streamUid, streamUid), eq(inspectionMediaPool.inspectionId, id), eq(inspectionMediaPool.tenantId, tenantId)));

    return c.json({ success: true as const }, 200);
});
mediaStudioRoutes.openapi(videoDeleteRoute, async (c) => {
    const { id, streamUid: videoRef } = c.req.valid('param');
    const tenantId = c.get('tenantId');
    await c.var.services.inspection.getInspection(id, tenantId);

    const db = getDrizzle(c);
    // The stored row says where the video lives. The tenant's CURRENT plan only decides where a NEW upload goes,
    // so a video uploaded under another plan is still found and managed here.
    const row = await db
        .select({ provider: inspectionMediaPool.provider, r2Key: inspectionMediaPool.r2Key, streamUid: inspectionMediaPool.streamUid })
        .from(inspectionMediaPool)
        .where(and(
            or(eq(inspectionMediaPool.id, videoRef), eq(inspectionMediaPool.streamUid, videoRef)),
            eq(inspectionMediaPool.inspectionId, id),
            eq(inspectionMediaPool.tenantId, tenantId),
        ))
        .get();
    const { backend, provider } = await resolveVideoBackend(c, id, row?.provider);
    // A video a published version shows is part of that frozen report and stays stored.
    const frozen = await loadFrozenFileKeys(db, tenantId, id);
    const refuseFrozen = (...refs: string[]) => {
        if (refs.some((r) => frozen.has(r))) throw Errors.Conflict('This video is part of a published version of the report and cannot be deleted.');
    };

    if (provider === 'stream') {
        // videoRef may be the pool row id or the Stream uid; Stream is addressed by the uid.
        const streamUid = row?.streamUid ?? videoRef;
        refuseFrozen(videoRef, streamUid);
        await backend.delete({ provider: 'stream', streamUid });
    } else {
        // R2: videoRef is the mediaId; the row gives the r2Key the backend needs to locate the object.
        if (!row || row.provider !== 'r2') throw Errors.NotFound('Video not found');
        refuseFrozen(videoRef, row.r2Key);
        await backend.delete({ provider: 'r2', mediaId: videoRef, r2Key: row.r2Key });
    }

    auditFromContext(c, 'inspection.media.video.delete', 'inspection', {
        entityId: id,
        metadata: { videoRef },
    });

    return c.json({ success: true as const }, 200);
});
mediaStudioRoutes.openapi(updateMediaAnnotationsRoute, async (c) => {
    const { id, mediaId } = c.req.valid('param');
    const { annotations, caption } = c.req.valid('json');

    const out = await c.var.services.inspection.updateMediaAnnotations(
        id,
        mediaId,
        c.get('tenantId'),
        annotations,
        caption,
    );

    if (!out) {
        throw Errors.NotFound('Media not found');
    }

    return c.json({ success: true as const, data: out }, 200);
});
mediaStudioRoutes.openapi(saveAnnotationRoute, async (c) => {
    const { id, itemId, photoIndex } = c.req.valid('param');
    const tenantId = c.get('tenantId');
    const formData = await c.req.parseBody();
    const file = formData['image'] as File | undefined;
    const nodesJson = String(formData['nodes'] ?? '[]');
    const sectionId = readSectionId(formData);
    if (!file) throw Errors.BadRequest('image file required');
    const bytes = await file.arrayBuffer();
    // #181 — under collab the doc owns results.data; bake to R2 + return the
    // key, but skip the metadata write (the client mirrors it into the doc).
    const skipResultsWrite = await isCollabEditingEnabled(c.env.DB, tenantId);
    const reportId = c.req.query('reportId')?.trim() || undefined;
    const result = await c.var.services.inspection.saveAnnotation(
        id, tenantId, itemId, photoIndex, bytes, nodesJson, sectionId, { skipResultsWrite, ...(reportId ? { reportId } : {}) },
    );
    return c.json({ success: true, data: result }, 200);
});
mediaStudioRoutes.openapi(setCoverCropRoute, async (c) => {
    const { id } = c.req.valid('param');
    const tenantId = c.get('tenantId');
    const formData = await c.req.parseBody();
    const file = formData['image'] as File | undefined;
    if (!file) throw Errors.BadRequest('image file required');
    const crop = parseCrop(formData, CoverCropSchema);
    const sourceKey = String(formData['sourceKey'] ?? '');
    const bytes = await file.arrayBuffer();
    const result = await c.var.services.inspection.setCroppedCover(id, tenantId, sourceKey, bytes, crop);
    return c.json({ success: true, data: result }, 200);
});
mediaStudioRoutes.openapi(cropItemPhotoRoute, async (c) => {
    const { id, itemId, photoIndex } = c.req.valid('param');
    const tenantId = c.get('tenantId');
    const formData = await c.req.parseBody();
    const file = formData['image'] as File | undefined;
    if (!file) throw Errors.BadRequest('image file required');
    const crop = parseCrop(formData, PhotoCropSchema);
    const sectionId = readSectionId(formData);
    const bytes = await file.arrayBuffer();
    // #181 — under collab the doc owns results.data; bake to R2 + return the
    // key, but skip the metadata write (the client mirrors it into the doc).
    const skipResultsWrite = await isCollabEditingEnabled(c.env.DB, tenantId);
    const reportId = c.req.query('reportId')?.trim() || undefined;
    const result = await c.var.services.inspection.saveCroppedItemPhoto(
        id, tenantId, itemId, photoIndex, bytes, crop, sectionId, { skipResultsWrite, ...(reportId ? { reportId } : {}) },
    );
    return c.json({ success: true, data: result }, 200);
});
export const mediaStudioRouteConfigs = [videoCreateUploadRoute, videoFinalizeRoute, videoPosterRoute, videoDeleteRoute, updateMediaAnnotationsRoute, saveAnnotationRoute, setCoverCropRoute, cropItemPhotoRoute] as const;

// Register R2 binary routes (upload + Range serve) — split into media-video-r2.ts
// to keep this file under the large-file ceiling.
registerR2VideoRoutes(mediaStudioRoutes);

export default mediaStudioRoutes;
