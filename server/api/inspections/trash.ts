/**
 * The recycle bin: GET /api/inspections/trash, POST /api/inspections/trash/{id}/restore,
 * DELETE /api/inspections/trash/{id} (permanent).
 *
 * These sit under the reserved `trash` segment, so the per-inspection path guard — which
 * answers 404 for a binned inspection on every ordinary route — does not look them up as
 * an inspection id. Who may use them is the delete rule itself (`guardInspectionDelete`:
 * the deleteInspection capability, and owner, manager, the inspection's lead, or
 * scheduleOthers; staff never), so restoring or permanently deleting an inspection takes
 * exactly the permission deleting it took. The list is narrowed the same way: a caller
 * without scheduleOthers sees only the inspections they lead.
 */
import { createRoute, z } from '@hono/zod-openapi';
import { createApiRouter } from '../../lib/openapi-router';
import { requireRole, denyStaff } from '../../lib/middleware/rbac';
import { guardInspectionDelete, deleteFacts } from './core-access';
import { capabilitiesFor } from '../../lib/middleware/require-capability';
import { deniedNeedsPermission } from '../../lib/permission-denied';
import { auditFromContext } from '../../lib/audit';
import { Errors } from '../../lib/errors';
import { SuccessResponseSchema, createApiResponseSchema } from '../../lib/validations/shared.schema';
import { TrashListDataSchema } from '../../lib/validations/inspection-trash.schema';
import { getDrizzle } from '../../lib/route-helpers';
import { withMcpMetadata } from '../../lib/route-metadata-standards';
import { inspections } from '../../lib/db/schema';
import { and, eq, isNotNull } from 'drizzle-orm';
import { listTrashedInspections, restoreInspection, TRASH_RETENTION_DAYS } from '../../services/inspection/inspection-trash';
import { deleteInspectionCascade } from '../../services/inspection/inspection-cascade';
import { collabNamespaces } from '../../lib/collab/collab-namespaces';
import { pushInspectionAfterResponse } from '../../lib/calendar/push-hooks';
import { ROLE } from '../../lib/auth/roles';
import type { Context, Next } from 'hono';
import type { HonoConfig } from '../../types/hono';

/** The bin list needs the delete capability; which rows it shows is narrowed in the handler. */
async function guardTrashList(c: Context<HonoConfig>, next: Next) {
    if (!(await capabilitiesFor(c)).deleteInspection) {
        throw deniedNeedsPermission(c, 'deleteInspection', 'You cannot delete inspections');
    }
    return next();
}

const listTrashRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/trash',
    tags: ['inspections'],
    summary: 'List deleted inspections in the recycle bin',
    description: `Inspections deleted within the last ${TRASH_RETENTION_DAYS} days, newest deletion first, each with the instant it will be permanently purged. Owner and manager, and anyone holding scheduleOthers, see the whole company's bin; an inspector sees only the inspections they lead. Everyone needs the deleteInspection capability; staff get 403.`,
    middleware: [requireRole('owner', 'manager', 'inspector'), denyStaff, guardTrashList],
    responses: {
        200: { content: { 'application/json': { schema: createApiResponseSchema(TrashListDataSchema) } }, description: 'The recycle bin' },
    },
    operationId: 'listTrashedInspections',
}, { scopes: ['read'], tier: 'extended' }));

const restoreTrashRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/trash/{id}/restore',
    tags: ['inspections'],
    summary: 'Restore a deleted inspection from the recycle bin',
    description: 'Brings a binned inspection back exactly as it was when it was deleted — results, photos, reports, invoice and agreement records were kept untouched in the bin — and its public links resolve again. The same permission as deleting it: the deleteInspection capability, and owner, manager, the inspection\'s lead, or scheduleOthers. Staff get 403, and an inspection that is not in the bin answers 404.',
    request: { params: z.object({ id: z.string().trim().min(1).describe('Id of the binned inspection to restore.') }) },
    middleware: [requireRole('owner', 'manager', 'inspector'), denyStaff, guardInspectionDelete],
    responses: {
        200: { content: { 'application/json': { schema: SuccessResponseSchema } }, description: 'Restored' },
        404: { description: 'No such inspection in the recycle bin' },
    },
    operationId: 'restoreTrashedInspection',
}, { scopes: ['write'], tier: 'extended' }));

const purgeTrashRoute = createRoute(withMcpMetadata({
    method: 'delete',
    path: '/trash/{id}',
    tags: ['inspections'],
    summary: 'Permanently delete an inspection from the recycle bin',
    description: 'Erases a binned inspection and everything stored with it — results, photos and files, reports, invoice, messages and public links — now instead of at the end of the retention window. This cannot be undone. The same permission as deleting it: the deleteInspection capability, and owner, manager, the inspection\'s lead, or scheduleOthers. Staff get 403, and an inspection that is not in the bin answers 404.',
    request: { params: z.object({ id: z.string().trim().min(1).describe('Id of the binned inspection to permanently delete.') }) },
    middleware: [requireRole('owner', 'manager', 'inspector'), denyStaff, guardInspectionDelete],
    responses: {
        200: { content: { 'application/json': { schema: SuccessResponseSchema } }, description: 'Permanently deleted' },
        404: { description: 'No such inspection in the recycle bin' },
    },
    operationId: 'purgeTrashedInspection',
}, { scopes: ['write'], tier: 'extended' }));

const app = createApiRouter()
    .openapi(listTrashRoute, async (c) => {
        const tenantId = c.get('tenantId');
        const caps = await capabilitiesFor(c);
        const seesWholeBin = c.get('userRole') === ROLE.OWNER || caps.scheduleOthers;
        const rows = await listTrashedInspections(
            getDrizzle(c), tenantId, seesWholeBin ? null : (c.get('user')?.sub ?? ''),
        );
        return c.json({ success: true as const, data: { inspections: rows, retentionDays: TRASH_RETENTION_DAYS } }, 200);
    })
    .openapi(restoreTrashRoute, async (c) => {
        const { id } = c.req.valid('param');
        const tenantId = c.get('tenantId');
        const db = getDrizzle(c);
        const row = await db.select({ propertyAddress: inspections.propertyAddress }).from(inspections)
            .where(and(eq(inspections.id, id), eq(inspections.tenantId, tenantId), isNotNull(inspections.deletedAt))).get();
        if (!row || !(await restoreInspection(db, tenantId, id))) {
            throw Errors.NotFound('Inspection not found in the recycle bin');
        }
        auditFromContext(c, 'inspection.restore', 'inspection', {
            entityId: id,
            metadata: { propertyAddress: row.propertyAddress },
        });
        // Back on the lead's calendar, the mirror of the delete taking it off.
        pushInspectionAfterResponse(c, tenantId, id);
        return c.json({ success: true }, 200);
    })
    .openapi(purgeTrashRoute, async (c) => {
        const { id } = c.req.valid('param');
        const tenantId = c.get('tenantId');
        const db = getDrizzle(c);
        const row = await db.select().from(inspections)
            .where(and(eq(inspections.id, id), eq(inspections.tenantId, tenantId), isNotNull(inspections.deletedAt))).get();
        if (!row) throw Errors.NotFound('Inspection not found in the recycle bin');
        const facts = await deleteFacts(c, row, id);
        const collabPurge = await deleteInspectionCascade(db, c.env.PHOTOS, tenantId, id, collabNamespaces(c.env));
        auditFromContext(c, 'inspection.delete', 'inspection', {
            entityId: id,
            metadata: { propertyAddress: row.propertyAddress, status: facts.status, reportPublished: facts.reportPublished, hadInvoice: facts.hadInvoice, collabPurge, permanent: true },
        });
        return c.json({ success: true }, 200);
    });

/** Registration order. Drives the typed client; a test pins it to what `app` really registered. */
export const trashRouteConfigs = [listTrashRoute, restoreTrashRoute, purgeTrashRoute] as const;

export default app;
