// Photo upload/serve + media-pool (attach/delete/reorder/detach/revert/move) +
// concierge-approve sub-router. The Cloudflare Stream video lifecycle and the
// crop/annotation derivative bakes live alongside in ./media-studio.ts.
// Behavior-preserving extraction from inspections.ts — handler bodies + route
// definitions are byte-identical to the original (only their location changed).
import { createRoute, z } from '@hono/zod-openapi';
import { createApiRouter } from '../../lib/openapi-router';
import { requireRole } from '../../lib/middleware/rbac';
import { auditFromContext } from '../../lib/audit';
import { Errors } from '../../lib/errors';
import { servePhotoObject, imagesBinding } from '../../lib/media/serve-photo';
import { createApiResponseSchema, SuccessResponseSchema } from '../../lib/validations/shared.schema';
import {
    ReorderPhotosSchema,
    ItemPhotoMutationSchema,
    MovePhotoSchema,
} from '../../lib/validations/inspection.schema';
import { withMcpMetadata } from '../../lib/route-metadata-standards';
import { addressedReportQuery } from '../../lib/validations/inspection/addressed-report.schema';
import { resolveAddressedReport } from '../../lib/inspection/reports';
import { getDrizzle } from '../../lib/route-helpers';
/**
 * Photo Upload
 *
 * Sprint 1 A-7: accepts optional `targetType` ('item' | 'defect') and
 * `customId` so a photo can be bound to a specific custom defect row
 * instead of the item as a whole. R2 upload + storage logic is unchanged;
 * the response echoes the target so the client can attach the key to the
 * right custom row.
 */
const uploadPhotoRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/{id}/upload',
    tags: ["inspections"],
    summary: "Upload inspection for current tenant",
    request: {
        params: z.object({ id: z.string().trim().min(1).describe('Inspection the photo is stored under.') }),
        query: addressedReportQuery('Which report of the inspection the photo belongs to; absent means the primary report.'),
        body: {
            content: {
                'multipart/form-data': {
                    schema: z.object({
                        file: z.unknown().openapi({ type: 'string', format: 'binary' }).describe('The photo to upload.'),
                        itemId: z.string().describe('Id of the checklist item the photo is for. Required and echoed back, but not used to place the file.'),
                        targetType: z.enum(['item', 'defect']).optional().describe('Whether the photo is for the item itself or for one of its custom defect rows.'),
                        customId: z.string().optional().describe('Id of the custom defect row the photo is for. Required when targetType is defect and echoed back.'),
                    }).describe('Multipart form with the photo file and the item it is meant for.'),
                },
            },
        },
    },
    middleware: [requireRole('owner', 'manager', 'inspector')],
    responses: {
        200: {
            content: {
                'application/json': {
                    schema: createApiResponseSchema(z.object({
                        key: z.string(),
                        targetType: z.enum(['item', 'defect']),
                        itemId: z.string(),
                        customId: z.string().nullable(),
                    })),
                },
            },
            description: 'Success',
        },
    },
    operationId: "uploadInspection",
    description: "Uploads one photo file (multipart) to the inspection's photo storage and returns its storage key. This route only stores the file: it does not add the photo to any checklist item or to the media pool, so the client must record the returned key itself. itemId must be present but is not used to place the file, and targetType and customId are only validated and echoed back (customId is required when targetType is defect). Location data is stripped from the image where the image service is available. Each call stores a new file. A file over 10 MiB is refused with 413, and a file whose bytes are not a jpeg, png or heic image with 400 (the declared type is ignored: the stored type and key extension follow the bytes, and an empty declared type is fine). Responds 400 when storage is unavailable or file or itemId is missing. Available to owner, manager and inspector roles."
}, { scopes: ['write'], tier: 'excluded' }));

/* ── A-9 — Inspection photo serve ─────────────────────────────────────────
 * Item + pool photos are referenced across the editor (SideRail, PhotoStudio)
 * and media center, but no handler existed (every such <img> 404'd). This
 * authenticated route streams the R2 object scoped to the caller's tenant +
 * inspection (via the key prefix) and sets Content-Disposition from the stored
 * original filename (`?download=1` forces an attachment). The R2 key — which
 * contains '/' — travels as a query param to avoid path-segment splitting.
 * The public report viewer has its own token-scoped twin in public-report.ts.
 */
const servePhotoRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/{id}/photo',
    tags: ["inspections"],
    summary: 'Serve an inspection photo (tenant-scoped)',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: {
        params: z.object({ id: z.string().trim().min(1).describe('Inspection id that scopes the photo.') }),
        query: z.object({
            key: z.string().describe('R2 object key (`${tenantId}/${inspectionId}/...`).'),
            download: z.string().optional().describe('Set to "1" to force an attachment download named after the original file.'),
            w: z.string().optional().describe('Optional width in pixels, clamped to 16-2000 (a value that is not a number counts as 16). Omitted serves the original. With an image service the response is a webp of that width; without one, or when the conversion fails, it is the original bytes (up to the upload limit, possibly a HEIC file). Read the response Content-Type to know which.'),
        }),
    },
    responses: {
        200: { content: { 'image/*': { schema: z.any() } }, description: 'Photo bytes' },
        404: { description: 'Not found' },
    },
    operationId: "serveInspectionPhoto",
    description: "Streams an inspection item/pool photo from R2, scoped to the caller's tenant + inspection via the key prefix. Sets Content-Disposition from the stored original filename; ?download=1 forces an attachment.",
}, { scopes: ['read'], tier: 'extended' }));

import { mediaCenterRoute, mediaUploadRoute, mediaAttachRoute, mediaPoolDeleteRoute } from './media-center-routes';
// Media Studio (Plan 3, P4) — reorder an item's photos[] (array order ==
// report photo order). Pure permutation; the submitted key set must match.
const itemPhotosReorderRoute = createRoute(withMcpMetadata({
    method: 'post',
    path:   '/{id}/items/{itemId}/photos/reorder',
    tags: ["inspections"],
    summary: 'Reorder an item\'s photos (array order = report order)',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: {
        params: z.object({
            id:     z.string().trim().min(1).describe('Inspection the item belongs to.'),
            itemId: z.string().min(1).describe('Id of the checklist item whose photos are reordered.'),
        }),
        query: addressedReportQuery('Which report of the inspection the photo belongs to; absent means the primary report.'),
        body: { content: { 'application/json': { schema: ReorderPhotosSchema.describe('The full list of the item photo keys in the desired order, plus an optional section id.') } } },
    },
    responses: {
        200: {
            content: { 'application/json': { schema: SuccessResponseSchema } },
            description: 'Photos reordered',
        },
    },
    operationId: "reorderInspectionItemPhotos",
    description: "Sets the order of one checklist item's photos, which is also their order in the report. Send the complete list of the item's current photo keys in the new order: the list must contain exactly the same keys, so photos cannot be added or dropped through it, and a mismatch is rejected. Only the order in the stored results changes. Responds 404 if the inspection has no results yet and 400 if the item has no photos. Available to owner, manager and inspector roles."
}, { scopes: ['write'], tier: 'extended' }));

// Media Studio (Plan 3, P4) — detach a photo from an item (drop the array
// entry; the R2 object is preserved).
const itemPhotoDetachRoute = createRoute(withMcpMetadata({
    method: 'post',
    path:   '/{id}/items/{itemId}/photos/{photoIndex}/detach',
    tags: ["inspections"],
    summary: 'Detach a photo from an inspection item (keeps the R2 object)',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: {
        params: z.object({
            id:         z.string().trim().min(1).describe('Inspection the item belongs to.'),
            itemId:     z.string().min(1).describe('Id of the checklist item the photo is removed from.'),
            photoIndex: z.coerce.number().int().nonnegative().describe('Index of the photo within the item\'s photos[] array'),
        }),
        query: addressedReportQuery('Which report of the inspection the photo belongs to; absent means the primary report.'),
        body: { content: { 'application/json': { schema: ItemPhotoMutationSchema.describe('Optional section id used to locate the item when it is addressed within a section.') } } },
    },
    responses: {
        200: {
            content: { 'application/json': { schema: SuccessResponseSchema } },
            description: 'Photo detached',
        },
    },
    operationId: "detachInspectionItemPhoto",
    description: "Removes one photo from a checklist item's photo list without deleting the image file, so the file stays in storage. The photo is addressed by its position in the list and later photos shift down by one, so a repeated call removes a different photo. Unlike the item photo delete route this does not delete the file from storage. Responds 404 if the inspection has no results yet and 400 if the item has no photos; an index past the end is rejected. Available to owner, manager and inspector roles."
}, { scopes: ['write'], tier: 'extended' }));

// Media Studio (Plan 3) — revert a photo's edits to the original (drop the
// annotated derivative; keep the source key). Non-destructive undo.
const itemPhotoRevertRoute = createRoute(withMcpMetadata({
    method: 'post',
    path:   '/{id}/items/{itemId}/photos/{photoIndex}/revert',
    tags: ["inspections"],
    summary: 'Revert a photo\'s edits to the original (drops annotations)',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: {
        params: z.object({
            id:         z.string().trim().min(1).describe('Inspection the item belongs to.'),
            itemId:     z.string().min(1).describe('Id of the checklist item whose photo is reverted.'),
            photoIndex: z.coerce.number().int().nonnegative().describe('Index of the photo within the item\'s photos[] array'),
        }),
        query: addressedReportQuery('Which report of the inspection the photo belongs to; absent means the primary report.'),
        body: { content: { 'application/json': { schema: ItemPhotoMutationSchema.describe('Optional section id used to locate the item when it is addressed within a section.') } } },
    },
    responses: {
        200: {
            content: { 'application/json': { schema: SuccessResponseSchema } },
            description: 'Photo reverted',
        },
    },
    operationId: "revertInspectionItemPhoto",
    description: "Undoes edits on one checklist item photo, returning it to the original image. The photo's entry keeps only its source image key, so the annotated image reference, the stored annotation shapes and any other derived data on that entry are dropped from the results; the derived image files themselves are not deleted from storage. Safe to repeat. Responds 404 if the inspection has no results yet and 400 if the item has no photos; an index past the end is rejected. Available to owner, manager and inspector roles."
}, { scopes: ['write'], tier: 'extended' }));

// Media Studio (Plan 3, Task 9b) — move a photo from one item to another
// (detach from source + append to target, derivatives ride along).
const itemPhotoMoveRoute = createRoute(withMcpMetadata({
    method: 'post',
    path:   '/{id}/items/{itemId}/photos/{photoIndex}/move',
    tags: ["inspections"],
    summary: 'Move a photo from one inspection item to another',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: {
        params: z.object({
            id:         z.string().trim().min(1).describe('Inspection both items belong to.'),
            itemId:     z.string().min(1).describe('Id of the source checklist item the photo is taken from.'),
            photoIndex: z.coerce.number().int().nonnegative().describe('Index of the photo within the source item\'s photos[] array'),
        }),
        query: addressedReportQuery('Which report of the inspection the photo belongs to; absent means the primary report.'),
        body: { content: { 'application/json': { schema: MovePhotoSchema.describe('The target item, plus optional section ids for the source and target items.') } } },
    },
    responses: {
        200: {
            content: { 'application/json': { schema: SuccessResponseSchema } },
            description: 'Photo moved',
        },
    },
    operationId: "moveInspectionItemPhoto",
    description: "Moves one photo from a checklist item to the end of another item's photo list within the same inspection, keeping its annotated or cropped versions with it. The photo is addressed by its position in the source list, and later photos in that list shift down by one. Section ids are only needed when the items are addressed within a section. Responds 404 if the inspection has no results yet and 400 if the source item has no photos; an index past the end is rejected. Available to owner, manager and inspector roles."
}, { scopes: ['write'], tier: 'extended' }));

// -----------------------------------------------------------------------------
// Agent Accounts A3 — POST /api/inspections/:id/concierge/approve
// -----------------------------------------------------------------------------
// Inspector flips an awaiting_inspector concierge booking to awaiting_client.
// Service mints the magic-link + sends the client confirm email. Tenant scope
// is enforced via JWT-derived tenantId — never trust the URL for tenant.
const approveConciergeRoute = createRoute(withMcpMetadata({
    method: 'post',
    path:   '/{id}/concierge/approve',
    tags: ["inspections"],
    summary: 'Approve a concierge booking awaiting inspector review',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: {
        params: z.object({ id: z.string().trim().min(1).describe('Concierge inspection awaiting approval.') }),
    },
    responses: {
        200: {
            content: { 'application/json': { schema: SuccessResponseSchema } },
            description: 'Approved',
        },
        404: { description: 'Inspection not found in this tenant' },
        409: { description: 'Inspection is not in awaiting_inspector state' },
    },
    operationId: "approveInspection",
    description: "Approves a concierge booking that is waiting for inspector review. The booking moves from awaiting inspector to awaiting client, a confirmation link is created, and the client is emailed that link so they can confirm the appointment. Responds 409 if the booking is not currently awaiting inspector approval, 400 if the inspection has no client email on file, and 404 if the inspection does not exist. Not idempotent: a second call fails with 409. Available to owner, manager and inspector roles."
}, { scopes: ['write'], tier: 'extended' }));


const copyPhotosRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/{id}/photos/copy',
    tags: ["inspections"],
    summary: 'Copy photos within one inspection onto fresh keys',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: {
        params: z.object({ id: z.string().trim().min(1).describe('Inspection the photos belong to.') }),
        body: {
            content: {
                'application/json': {
                    schema: z.object({
                        entries: z.array(z.object({
                            key: z.string().min(1).describe('Stored key of the photo to copy.'),
                            croppedKey: z.string().optional().describe('Stored key of its cropped variant, copied with it.'),
                            annotatedKey: z.string().optional().describe('Stored key of its annotated variant, copied with it.'),
                            mediaId: z.string().optional().describe('Media id of the source entry; a fresh one is minted for the copy.'),
                        })).min(1).max(10).describe('Photos to copy, at most ten per call.'),
                    }).describe('Photos already stored under this inspection to copy onto fresh keys.'),
                },
            },
        },
    },
    responses: {
        200: {
            content: {
                'application/json': {
                    schema: createApiResponseSchema(z.object({
                        copies: z.array(z.object({
                            key: z.string(),
                            croppedKey: z.string().optional(),
                            annotatedKey: z.string().optional(),
                            mediaId: z.string().optional(),
                        }).nullable()).describe('One slot per requested entry, in order; null when that entry could not be copied.'),
                    })),
                },
            },
            description: 'Success',
        },
        404: { description: 'A named photo is not stored under this inspection' },
    },
    operationId: "copyInspectionPhotos",
    description: "Copies photos already stored under this inspection (original plus cropped/annotated variants) onto fresh keys in the same inspection, so the same shot can be referenced from another checklist item or defect row as an independent file: deleting or re-cropping either copy never affects the other. Only keys directly inside this inspection's own photos folder are read; a key naming anything else answers 404 before any object is touched. This route only stores the copies: it does not attach them to any item, so the client must record the returned keys itself. At most ten entries per call. Available to owner, manager and inspector roles."
}, { scopes: ['write'], tier: 'excluded' }));

const app = createApiRouter();
app.openapi(uploadPhotoRoute, async (c) => {
    const { id } = c.req.valid('param');
    const formData = await c.req.parseBody();
    const file = formData['file'] as File;
    const itemId = formData['itemId'] as string;
    const targetTypeRaw = formData['targetType'];
    const customIdRaw = formData['customId'];
    const targetType = (targetTypeRaw === 'defect' ? 'defect' : 'item') as 'item' | 'defect';
    const customId = typeof customIdRaw === 'string' && customIdRaw.length > 0 ? customIdRaw : null;

    if (!file || !itemId) throw Errors.BadRequest('File and Item ID are required');
    if (targetType === 'defect' && !customId) throw Errors.BadRequest('customId is required when targetType=defect');

    const { reportId } = c.req.valid('query');
    if (reportId && !await resolveAddressedReport(getDrizzle(c), c.get('tenantId'), id, reportId)) {
        throw Errors.NotFound('Report not found');
    }
    const service = c.var.services.inspection;
    const key = await service.uploadPhoto(id, c.get('tenantId'), itemId, file);
    return c.json({ success: true, data: { key, targetType, itemId, customId } }, 200);
});
app.openapi(copyPhotosRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { entries } = c.req.valid('json');
    const copies = await c.var.services.inspection.copyPhotosWithinInspection(id, c.get('tenantId'), entries.map((e) => ({ key: e.key, ...(e.croppedKey ? { croppedKey: e.croppedKey } : {}), ...(e.annotatedKey ? { annotatedKey: e.annotatedKey } : {}), ...(e.mediaId ? { mediaId: e.mediaId } : {}) })));
    return c.json({ success: true, data: { copies } }, 200);
});
app.openapi(servePhotoRoute, async (c) => {
    const tenantId = c.get('tenantId') as string;
    const { id } = c.req.valid('param');
    const { key, download, w } = c.req.valid('query');
    // Ownership: keys are `${tenantId}/${inspectionId}/...`; reject anything
    // outside this caller's tenant + the inspection in the path.
    if (!key.startsWith(`${tenantId}/inspections/${id}/`)) return c.notFound();
    // DB-16 — `?w=` asks for an on-the-fly thumbnail so grid previews don't
    // download full-resolution originals.
    const res = await servePhotoObject(c.env.PHOTOS, imagesBinding(c.env), key, {
        width: w,
        download: download === '1',
    });
    return res ?? c.notFound();
});
app.openapi(mediaCenterRoute, async (c) => {
    const { id } = c.req.valid('param');
    const data = await c.var.services.inspection.getMediaCenter(id, c.get('tenantId'));
    return c.json({ success: true, data }, 200);
});
app.openapi(mediaUploadRoute, async (c) => {
    const { id } = c.req.valid('param');
    const formData = await c.req.parseBody();
    const file = formData['file'] as File;
    const takenAtRaw = formData['takenAt'];
    if (!file) throw Errors.BadRequest('File is required');

    let takenAt: number | null = null;
    if (typeof takenAtRaw === 'string' && takenAtRaw.length > 0) {
        const n = Number(takenAtRaw);
        if (Number.isFinite(n) && n > 0) takenAt = Math.round(n);
    }

    const result = await c.var.services.inspection.uploadPoolPhoto(id, c.get('tenantId'), file, { takenAt });
    return c.json({ success: true, data: result }, 200);
});
app.openapi(mediaAttachRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { poolId, itemId, sectionId } = c.req.valid('json');
    const result = await c.var.services.inspection.attachPoolPhoto(id, c.get('tenantId'), poolId, itemId, sectionId, c.req.valid('query').reportId);
    auditFromContext(c, 'inspection.media.attach', 'inspection', {
        entityId: id,
        metadata: { poolId, itemId, sectionId },
    });
    return c.json({ success: true, data: result }, 200);
});
app.openapi(mediaPoolDeleteRoute, async (c) => {
    const { id, poolId } = c.req.valid('param');
    await c.var.services.inspection.deletePoolPhoto(id, c.get('tenantId'), poolId);
    return c.json({ success: true as const }, 200);
});
app.openapi(itemPhotosReorderRoute, async (c) => {
    const { id, itemId } = c.req.valid('param');
    const { order, sectionId } = c.req.valid('json');
    await c.var.services.inspection.reorderItemPhotos(id, c.get('tenantId'), itemId, order, sectionId, c.req.valid('query').reportId);
    return c.json({ success: true as const }, 200);
});
app.openapi(itemPhotoDetachRoute, async (c) => {
    const { id, itemId, photoIndex } = c.req.valid('param');
    const { sectionId } = c.req.valid('json');
    await c.var.services.inspection.detachItemPhoto(id, c.get('tenantId'), itemId, Number(photoIndex), sectionId, c.req.valid('query').reportId);
    return c.json({ success: true as const }, 200);
});
app.openapi(itemPhotoRevertRoute, async (c) => {
    const { id, itemId, photoIndex } = c.req.valid('param');
    const { sectionId } = c.req.valid('json');
    await c.var.services.inspection.revertPhotoEdits(id, c.get('tenantId'), itemId, Number(photoIndex), sectionId, c.req.valid('query').reportId);
    return c.json({ success: true as const }, 200);
});
app.openapi(itemPhotoMoveRoute, async (c) => {
    const { id, itemId, photoIndex } = c.req.valid('param');
    const { toItemId, toSectionId, fromSectionId } = c.req.valid('json');
    await c.var.services.inspection.moveItemPhoto(
        id, c.get('tenantId'), itemId, Number(photoIndex), toItemId, fromSectionId, toSectionId, c.req.valid('query').reportId,
    );
    return c.json({ success: true as const }, 200);
});
app.openapi(approveConciergeRoute, async (c) => {
    const { id } = c.req.valid('param');
    const tenantId = c.get('tenantId');
    await c.var.services.concierge.approveByInspector(id, tenantId);
    return c.json({ success: true as const }, 200);
});

/** Registration order. Drives the typed client; a test pins it to what `app` really registered. */
export const mediaRouteConfigs = [uploadPhotoRoute, copyPhotosRoute, servePhotoRoute, mediaCenterRoute, mediaUploadRoute, mediaAttachRoute, mediaPoolDeleteRoute, itemPhotosReorderRoute, itemPhotoDetachRoute, itemPhotoRevertRoute, itemPhotoMoveRoute, approveConciergeRoute] as const;

export default app;
