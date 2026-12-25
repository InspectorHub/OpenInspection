// Media Studio route definitions for ./media-studio.ts. Kept in their own file
// so media-studio.ts stays under its size cap; the handlers, the registration
// order and the R2 binary routes are in media-studio.ts / ./media-video-r2.ts.
import { createRoute, z } from '@hono/zod-openapi';
import { requireRole } from '../../lib/middleware/rbac';
import { createApiResponseSchema, SuccessResponseSchema } from '../../lib/validations/shared.schema';
import {
    UpdateMediaAnnotationsSchema,
    CreateVideoUploadSchema,
    FinalizeVideoSchema,
    SetPosterSchema,
} from '../../lib/validations/media.schema';
import { withMcpMetadata } from '../../lib/route-metadata-standards';
import { addressedReportQuery } from '../../lib/validations/inspection/addressed-report.schema';
/* ── Plan 7 — video walk-through (pluggable backend) ───────────────────────
 *
 * The router now delegates to a VideoBackend resolved per request. Two
 * concrete implementations exist: StreamVideoBackend (Cloudflare Stream, paid
 * plans) and R2VideoBackend (PHOTOS bucket, free / self-host). Resolution is
 * handled by resolveVideoBackend(c) which reads the deployment mode and tenant
 * plan tier.
 *
 *   POST   /{id}/media/video/create-upload          — mint uploadURL + ref
 *   POST   /{id}/media/video/finalize               — insert the pool row (idempotent)
 *   POST   /{id}/media/video/poster                 — set poster (Stream-only: thumbnailTimestampPct)
 *   DELETE /{id}/media/video/{streamUid}            — delete from backend + drop pool row
 *   POST   /{id}/media/video/r2-upload              — token-gated file PUT to R2 (→ media-video-r2.ts)
 *   POST   /{id}/media/video/r2-upload-poster       — token-gated poster JPEG PUT to R2 (→ media-video-r2.ts)
 *   GET    /{id}/media/video/r2-object/:mediaId     — serve R2 video with Range support (→ media-video-r2.ts)
 *   GET    /{id}/media/video/r2-object/:mediaId/poster — serve R2 poster JPEG (→ media-video-r2.ts)
 *
 * tenantId always comes from the JWT (c.get('tenantId')); the body never
 * carries it.
 */

// ── OpenAPI response schemas ─────────────────────────────────────────────────

const VideoCreateUploadResponseSchema = z.object({
    uploadURL: z.string().describe('One-shot upload URL (Cloudflare Stream or worker r2-upload endpoint)'),
    provider: z.enum(['stream', 'r2']).describe('Video backend provider selected for this tenant'),
    ref: z.union([
        z.object({ provider: z.literal('stream'), streamUid: z.string() }),
        z.object({ provider: z.literal('r2'), mediaId: z.string(), r2Key: z.string() }),
    ]).describe('Backend-specific video reference — echo this back to finalize'),
}).openapi('VideoCreateUploadResponse');

const VideoFinalizeResponseSchema = z.object({
    poolId:      z.string().describe('inspection_media_pool row id'),
    streamUid:   z.string().nullable().describe('Cloudflare Stream UID (null for R2 videos)'),
    durationSec: z.number().nullable().describe('Video duration in seconds (null if not yet known)'),
    readyToStream: z.boolean().describe('Whether the video is ready for playback'),
}).openapi('VideoFinalizeResponse');

// ── OpenAPI route definitions ────────────────────────────────────────────────

export const videoCreateUploadRoute = createRoute(withMcpMetadata({
    method: 'post',
    path:   '/{id}/media/video/create-upload',
    tags: ["inspections"],
    summary: 'Mint a video upload URL (Stream or R2 backend)',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: {
        params: z.object({ id: z.string().trim().min(1).describe('Inspection id') }).describe('Path params'),
        body: { content: { 'application/json': { schema: CreateVideoUploadSchema } } },
    },
    responses: {
        200: {
            content: { 'application/json': { schema: createApiResponseSchema(VideoCreateUploadResponseSchema) } },
            description: 'Upload URL minted',
        },
    },
    operationId: "createInspectionVideoUpload",
    description: "Mint a one-shot video upload URL. For paid tenants (SaaS) or stream-mode self-host, returns a Cloudflare Stream direct-creator-upload URL; otherwise returns a worker-proxied R2 upload URL."
}, { scopes: ['write'], tier: 'extended' }));

export const videoFinalizeRoute = createRoute(withMcpMetadata({
    method: 'post',
    path:   '/{id}/media/video/finalize',
    tags: ["inspections"],
    summary: 'Finalize a video upload — insert the media-pool row (idempotent)',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: {
        params: z.object({ id: z.string().trim().min(1).describe('Inspection id') }).describe('Path params'),
        body: { content: { 'application/json': { schema: FinalizeVideoSchema } } },
    },
    responses: {
        200: {
            content: { 'application/json': { schema: createApiResponseSchema(VideoFinalizeResponseSchema) } },
            description: 'Pool video row created',
        },
    },
    operationId: "finalizeInspectionVideo",
    description: "Insert an inspection_media_pool video row after the upload completes. Idempotent. Body is a discriminated VideoRef (stream or r2)."
}, { scopes: ['write'], tier: 'extended' }));

export const videoPosterRoute = createRoute(withMcpMetadata({
    method: 'post',
    path:   '/{id}/media/video/poster',
    tags: ["inspections"],
    summary: 'Set a video poster frame (Stream-only: thumbnailTimestampPct as a 0..1 fraction)',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: {
        params: z.object({ id: z.string().trim().min(1).describe('Inspection id') }).describe('Path params'),
        body: { content: { 'application/json': { schema: SetPosterSchema } } },
    },
    responses: {
        200: {
            content: { 'application/json': { schema: SuccessResponseSchema } },
            description: 'Poster set',
        },
    },
    operationId: "setInspectionVideoPoster",
    description: "Set the Cloudflare Stream poster frame and persist posterPct on the pool row. Stream-only — R2 videos use the r2-upload-poster route."
}, { scopes: ['write'], tier: 'extended' }));

export const videoDeleteRoute = createRoute(withMcpMetadata({
    method: 'delete',
    path:   '/{id}/media/video/{streamUid}',
    tags: ["inspections"],
    summary: 'Delete a walk-through video from the backend + drop the pool row',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: {
        params: z.object({
            id:        z.string().trim().min(1).describe('Inspection id'),
            streamUid: z.string().min(1).describe('Stream UID (Stream) or mediaId (R2)'),
        }).describe('Path params'),
    },
    responses: {
        200: {
            content: { 'application/json': { schema: SuccessResponseSchema } },
            description: 'Video deleted',
        },
    },
    operationId: "deleteInspectionVideo",
    description: "Delete a video from the active backend (Cloudflare Stream or R2) and remove its media-pool row. Pass the Stream UID for Stream videos or the mediaId for R2 videos."
}, { scopes: ['write'], tier: 'extended' }));

// Design System 0520 M14 — PhotoStudio annotation save (subsystem A, phase 4).
// Opaque JSON-encoded shape array (≤8 KB) + caption (≤200 chars). Tenant-
// isolated via ScopedDB; 404 on cross-tenant access (no enumeration leak).
export const updateMediaAnnotationsRoute = createRoute(withMcpMetadata({
    method:     'put',
    path:       '/{id}/media/{mediaId}/annotations',
    tags: ["inspections"],
    summary:    'Save PhotoStudio annotation overlay + caption',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: {
        params: z.object({ id: z.string().trim().min(1).describe('Inspection the media item belongs to.'), mediaId: z.string().min(1).describe('Id of the media pool item to annotate.') }),
        body: {
            content: {
                'application/json': {
                    schema: UpdateMediaAnnotationsSchema.describe('The annotation overlay and caption to store, replacing the previous values.'),
                },
            },
        },
    },
    responses: {
        200: {
            description: 'Annotations saved',
            content: {
                'application/json': {
                    schema: z.object({
                        success: z.literal(true),
                        data: z.object({
                            id:          z.string(),
                            annotations: z.string().nullable(),
                            caption:     z.string().nullable(),
                            updatedAt:   z.number(),
                        }),
                    }),
                },
            },
        },
        404: { description: 'Media not found in this tenant' },
    },
    operationId: "updateInspectionMediaAnnotation",
    description: "Saves the annotation overlay and caption of one item in the inspection's media pool. This is a full replace: both annotations and caption are required and overwrite what was stored, so send an empty string for a value you want blank. The overlay is stored as opaque text and not interpreted by the server, and the caption is shown in published reports. Responds 404 if the media item is not in this inspection. Does not touch the image file. updatedAt in the response is the time of the call and is not stored. Available to owner, manager and inspector roles."
}, { scopes: ['write'], tier: 'extended' }));

// ── Phase T (T12): Photo annotation save ────────────────────────────────────────
export const saveAnnotationRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/{id}/items/{itemId}/photos/{photoIndex}/annotation',
    tags: ["inspections"],
    summary: 'Save photo annotation (composite PNG + Konva nodes JSON)',
    request: {
        params: z.object({
            id: z.string().describe('Inspection the photo belongs to.'),
            itemId: z.string().describe('Id of the checklist item whose photo is annotated.'),
            photoIndex: z.coerce.number().int().min(0).describe('Zero-based position of the photo within the item photo list.'),
        }),
        query: addressedReportQuery('Which report of the inspection the photo belongs to; absent means the primary report.'),

        body: {
            content: {
                'multipart/form-data': {
                    schema: z.object({
                        image: z.unknown().openapi({ type: 'string', format: 'binary' }).describe('Flattened PNG rendering of the photo with its annotations drawn on.'),
                        nodes: z.string().describe('JSON text of the annotation shapes, stored so the annotation can be re-edited.'),
                        sectionId: z.string().optional().describe('Section ID for composite finding key'),
                    }).describe('Multipart form carrying the annotated image, the shapes JSON and an optional section id.'),
                },
            },
        },
    },
    middleware: [requireRole('owner', 'manager', 'inspector')],
    responses: {
        200: {
            content: { 'application/json': { schema: createApiResponseSchema(z.object({ annotatedKey: z.string() })) } },
            description: 'Annotation saved',
        },
    },
    operationId: "createInspectionItemsPhotosAnnotation",
    description: "Saves an annotated version of a checklist item photo from a multipart upload: image is the flattened PNG rendering and nodes is the JSON describing the drawn shapes, kept so the annotation can be edited again. The PNG is written to photo storage next to the original, which is kept untouched, and a repeat save overwrites the previous annotated image. Unless the company edits live in the collaborative editor, the photo entry in the report results also gains the annotated image key and the shapes JSON; with the collaborative editor on, only the image is stored and the returned key must be recorded by the client. Responds 400 when the image is missing or storage is unavailable, and 404 when there is no photo at that index. An image over 10 MiB is refused with 413. Available to owner, manager and inspector roles."
}, { scopes: ['write'], tier: 'excluded' }));

// ── Media Studio (cover crop): POST /api/inspections/:id/cover ───────────────
// Bakes a cropped JPEG derivative of the chosen cover source photo to R2 and
// records the re-editable crop transform. Mirrors the annotation save shape.
export const setCoverCropRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/{id}/cover',
    tags: ["inspections"],
    summary: 'Set cropped report cover (baked JPEG derivative + crop transform)',
    request: {
        params: z.object({
            id: z.string().describe('Inspection id'),
        }).describe('Cover crop path params'),
        body: {
            content: {
                'multipart/form-data': {
                    schema: z.object({
                        image: z.unknown().openapi({ type: 'string', format: 'binary' }).describe('Baked cropped JPEG (2048px long edge)'),
                        sourceKey: z.string().describe('R2 key of the cover source photo this crop applies to'),
                        crop: z.string().describe('JSON-encoded CoverCrop transform (source-pixel coords)'),
                    }).describe('Cover crop multipart body'),
                },
            },
        },
    },
    middleware: [requireRole('owner', 'manager', 'inspector')],
    responses: {
        200: {
            content: { 'application/json': { schema: createApiResponseSchema(z.object({ coverImageKey: z.string().describe('R2 key of the baked cropped cover derivative') })) } },
            description: 'Cropped cover saved',
        },
    },
    operationId: "setInspectionCover",
    description: "Bake and store a cropped report-cover JPEG derivative for an inspection and record its re-editable crop transform (POST /{id}/cover, inspections domain). Responds 400 when the image is missing, storage is unavailable or sourceKey does not reference a photo of this inspection, and 404 when the inspection is not in this company. An image over 10 MiB is refused with 413."
}, { scopes: ['write'], tier: 'excluded' }));

// ── Media Studio (Plan 4): crop an item/defect photo ─────────────────────────
export const cropItemPhotoRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/{id}/items/{itemId}/photos/{photoIndex}/crop',
    tags: ["inspections"],
    summary: 'Bake and store a cropped derivative for an inspection-item or defect photo',
    request: {
        params: z.object({
            id: z.string().describe('Inspection id'),
            itemId: z.string().describe('Inspection item id'),
            photoIndex: z.coerce.number().int().min(0).describe('Index into the item/defect photos array'),
        }).describe('Crop item-photo path params'),
        query: addressedReportQuery('Which report of the inspection the photo belongs to; absent means the primary report.'),

        body: {
            content: {
                'multipart/form-data': {
                    schema: z.object({
                        image: z.unknown().openapi({ type: 'string', format: 'binary' }).describe('Baked cropped JPEG (2048px long edge)'),
                        crop: z.string().describe('JSON-encoded PhotoCrop transform (source-pixel coords)'),
                        sectionId: z.string().optional().describe('Section id for composite finding key (defect photos)'),
                    }).describe('Crop item-photo multipart body'),
                },
            },
        },
    },
    middleware: [requireRole('owner', 'manager', 'inspector')],
    responses: {
        200: {
            content: { 'application/json': { schema: createApiResponseSchema(z.object({ croppedKey: z.string().describe('R2 key of the baked cropped derivative') })) } },
            description: 'Cropped item photo saved',
        },
    },
    operationId: "cropInspectionItemPhoto",
    description: "Bake and store a cropped derivative for an inspection-item or per-defect photo and record its re-editable crop transform (POST /{id}/items/{itemId}/photos/{photoIndex}/crop, inspections domain). An image over 10 MiB is refused with 413.",
}, { scopes: ['write'], tier: 'excluded' }));
