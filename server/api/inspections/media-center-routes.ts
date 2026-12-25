// Media Center route definitions (GET /media, POST /media/upload,
// POST /media/attach, DELETE /media/pool/:poolId). Split out of
// `./media.ts` for line-count reasons; the handlers stay there and the
// route objects are unchanged.
import { createRoute, z } from '@hono/zod-openapi';
import { requireRole } from '../../lib/middleware/rbac';
import { createApiResponseSchema, SuccessResponseSchema } from '../../lib/validations/shared.schema';
import {
    MediaCenterResponseSchema,
    MediaPoolUploadResponseSchema,
    MediaAttachRequestSchema,
    MediaAttachResponseSchema,
} from '../../lib/validations/inspection.schema';
import { withMcpMetadata } from '../../lib/route-metadata-standards';
import { addressedReportQuery } from '../../lib/validations/inspection/addressed-report.schema';

/* ── Round-2 backlog #9 — Media Center ─────────────────────
 *
 * Three endpoints powering the editor's centralized photo library drawer:
 *   GET  /api/inspections/:id/media          — aggregate {attached, pool}
 *   POST /api/inspections/:id/media/upload   — bulk upload to loose pool
 *   POST /api/inspections/:id/media/attach   — attach pool photo to an item
 *   DELETE /api/inspections/:id/media/pool/:poolId — discard pool photo
 */
export const mediaCenterRoute = createRoute(withMcpMetadata({
    method: 'get',
    path:   '/{id}/media',
    tags: ["inspections"],
    summary: 'Media Center — all attached + pool photos',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: { params: z.object({ id: z.string().trim().min(1).describe('Id of the inspection whose photos to list.') }) },
    responses: {
        200: {
            content: { 'application/json': { schema: createApiResponseSchema(MediaCenterResponseSchema) } },
            description: 'Aggregated photos',
        },
    },
    operationId: "listInspectionMedia",
    description: "Returns the photo library of one inspection in two lists. attached holds photos already placed on checklist items or defects, each with its item and section labels (taken from the inspection's own template snapshot, falling back to the item id when there is none), photoIndex, an annotated flag and the original key to revert to. pool holds loose photos uploaded to the inspection but not yet attached to any item, with upload time and optional taken-at time. Not paginated. Returns 404 when the inspection is not in this company. Read-only. Available to owner, manager and inspector roles."
}, { scopes: ['read'], tier: 'extended' }));

export const mediaUploadRoute = createRoute(withMcpMetadata({
    method: 'post',
    path:   '/{id}/media/upload',
    tags: ["inspections"],
    summary: 'Upload a photo to the inspection media pool (loose, unattached)',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: {
        params: z.object({ id: z.string().trim().min(1).describe('Inspection the photo is uploaded to.') }),
        body: {
            content: {
                'multipart/form-data': {
                    schema: z.object({
                        file:    z.unknown().openapi({ type: 'string', format: 'binary' }).describe('The photo to add to the media pool.'),
                        // Optional EXIF take-time as epoch milliseconds — the
                        // client-side photo picker extracts this when the
                        // browser exposes File.lastModified or an EXIF parser
                        // is available.
                        takenAt: z.coerce.number().int().nonnegative().optional().describe('When the photo was taken, as Unix milliseconds, if the client can read it from the image. Stored with the pool entry; a missing or non-positive value is treated as unknown.'),
                    }).describe('Multipart form with the photo file and an optional time it was taken.'),
                },
            },
        },
    },
    responses: {
        200: {
            content: { 'application/json': { schema: createApiResponseSchema(MediaPoolUploadResponseSchema) } },
            description: 'Pool photo created',
        },
    },
    operationId: "uploadInspectionMedia",
    description: "Uploads one photo to the inspection's media pool, the holding area for photos not yet attached to a checklist item, and returns the pool entry with an authenticated URL to view it. The file is stored in photo storage (location data stripped where the image service is available) and a pool row is created; attach it to an item later with the attach route. Each call creates a new entry. A file over 10 MiB is refused with 413, and a file whose bytes are not a jpeg, png or heic image with 400 (the declared type is ignored: the stored type and key extension follow the bytes, and an empty declared type is fine). Responds 400 when storage is unavailable or the file is missing. Available to owner, manager and inspector roles."
}, { scopes: ['write'], tier: 'excluded' }));

export const mediaAttachRoute = createRoute(withMcpMetadata({
    method: 'post',
    path:   '/{id}/media/attach',
    tags: ["inspections"],
    summary: 'Attach a pool photo to an inspection item',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: {
        params: z.object({ id: z.string().trim().min(1).describe('Inspection the pool photo and the item belong to.') }),
        query: addressedReportQuery('Which report of the inspection the photo belongs to; absent means the primary report.'),
        body: { content: { 'application/json': { schema: MediaAttachRequestSchema.describe('Which pool photo to attach and which item, optionally within a section, to attach it to.') } } },
    },
    responses: {
        200: {
            content: { 'application/json': { schema: createApiResponseSchema(MediaAttachResponseSchema) } },
            description: 'Photo attached',
        },
    },
    operationId: "attachInspection",
    description: "Attaches a media pool photo to a checklist item (or to an item within a section), appending it to that item's photo list in the inspection's results. The pool entry is removed as part of the attach, but the stored image file is kept, so the photo then lives only on the item. A results row is created if none exists. Returns the storage key and the new position of the photo in the item's list. Records an inspection.media.attach audit entry. Not idempotent: a repeat fails with 404 because the pool entry is gone. Available to owner, manager and inspector roles."
}, { scopes: ['write'], tier: 'extended' }));

export const mediaPoolDeleteRoute = createRoute(withMcpMetadata({
    method: 'delete',
    path:   '/{id}/media/pool/{poolId}',
    tags: ["inspections"],
    summary: 'Delete a pool photo (cancel an upload)',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: {
        params: z.object({ id: z.string().trim().min(1).describe('Inspection the pool photo belongs to.'), poolId: z.string().min(1).describe('Id of the media pool entry to delete.') }),
    },
    responses: {
        200: {
            content: { 'application/json': { schema: SuccessResponseSchema } },
            description: 'Pool photo deleted',
        },
    },
    operationId: "deleteInspectionMediaPool",
    description: "Permanently deletes a photo from the inspection's media pool: both the pool entry and the stored image file (a failed file deletion is logged and ignored). Only unattached pool photos are addressed here; photos already attached to items are removed with the detach route or the item photo delete route. Refused with 409 while the photo is the report cover, so clear the cover first. Responds 404 if the pool entry is not found. Cannot be undone. Available to owner, manager and inspector roles."
}, { scopes: ['write'], tier: 'extended' }));

