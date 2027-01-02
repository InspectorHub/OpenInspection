/**
 * Equipment recall endpoints.
 *
 * POST /api/equipment/recall-check — read-only matching against the local
 * library (CPSC + Health Canada). The nameplate fields travel in the body,
 * not a query string that would land in logs. When the caller names the
 * inspection item the equipment sits on, check METADATA is recorded
 * (tier, data date, input hash) for publish readiness — the conclusion
 * itself is never stored.
 *
 * POST /api/equipment/recall-feedback — inspector feedback that a raised
 * notice does not apply; tenant-local, aggregated for admins.
 *
 * GET /api/equipment/recall-readiness?inspectionId= — which recorded
 * equipment items were not (re)checked, plus duplicate serials across
 * items. Prompt material for publish, never a publish block.
 */
import { createRoute, z } from '@hono/zod-openapi';
import { and, eq } from 'drizzle-orm';
import { createApiRouter } from '../lib/openapi-router';
import type { ApiOf } from '../lib/api-schema';
import { requireRole } from '../lib/middleware/rbac';
import { getDrizzle, getTenantId } from '../lib/route-helpers';
import { withMcpMetadata } from '../lib/route-metadata-standards';
import {
    RecallCheckRequestSchema, RecallCheckResponseSchema,
    RecallFeedbackRequestSchema, RecallFeedbackResponseSchema,
    RecallReadinessResponseSchema,
} from '../lib/validations/recall.schema';
import { checkRecalls } from '../lib/recall/match';
import { recallMatchFeedback } from '../lib/db/schema/recall';
import { recordCheckMetadata, recallReadinessForInspection } from '../lib/recall/check-metadata';
import { extractEquipmentItems } from '../lib/recall/equipment-items';
import { inspections, inspectionResults } from '../lib/db/schema';
import {
    requireVisibleInspection, resolveInspectionScope, visibleInspectionsCondition,
} from '../lib/inspection/visibility';
import { findDuplicateSerials } from '@core/field-ui/shared/duplicate-serial';
import { logger } from '../lib/logger';

const recallCheckRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/recall-check',
    tags: ['inspections'],
    summary: 'Check equipment against the recall library',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: {
        body: { content: { 'application/json': { schema: RecallCheckRequestSchema } } },
    },
    responses: {
        200: {
            content: { 'application/json': { schema: RecallCheckResponseSchema } },
            description: 'Tiered recall verdict with data date',
        },
    },
    operationId: 'checkEquipmentRecalls',
    description: 'Matches a nameplate brand/model (plus optional serial, equipment type, manufacture year and fuel) against the locally synced CPSC and Health Canada recall library and answers in tiers: recall, possible, quiet, none, or unavailable when the library has never synced. Joint CPSC/Health Canada recalls are reported once, and notices the plate positively excludes ride along as quiet with their reason. The answer carries the data date it is based on and a stale flag when sync is over 3 days old. With an inspection-item context, check metadata (never the conclusion) is recorded for publish readiness. Owner, manager or inspector.',
}, { scopes: ['read'], tier: 'extended' }));

const readinessRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/recall-readiness',
    tags: ['inspections'],
    summary: 'Equipment recall-check readiness for one inspection',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: {
        query: z.object({
            inspectionId: z.string().trim().min(1).max(128)
                .describe('Inspection to read equipment items and check metadata from.'),
        }),
    },
    responses: {
        200: {
            content: { 'application/json': { schema: RecallReadinessResponseSchema } },
            description: 'Unchecked equipment items and duplicate serials',
        },
    },
    operationId: 'getRecallReadiness',
    description: 'Lists recorded equipment items (brand+model present) that were never checked for recalls, or whose brand/model/serial changed since the last check, plus serial numbers recorded on more than one item. A non-blocking publish prompt. Owner, manager or inspector.',
}, { scopes: ['read'], tier: 'extended' }));

const recallFeedbackRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/recall-feedback',
    tags: ['inspections'],
    summary: 'Report a recall notice as not a match',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: {
        body: { content: { 'application/json': { schema: RecallFeedbackRequestSchema } } },
    },
    responses: {
        200: {
            content: { 'application/json': { schema: RecallFeedbackResponseSchema } },
            description: 'The report was recorded for this workspace',
        },
    },
    operationId: 'reportRecallNotAMatch',
    description: 'Records that a recall notice shown for this equipment does not apply, with the brand/model/serial as recorded. The report stays in this deployment under the workspace (tenant and inspector come from the verified session, never the body) and feeds the admin feedback count; nothing is sent to the platform. Owner, manager or inspector.',
}, { scopes: ['write'], tier: 'extended' }));

const app = createApiRouter();
app.openapi(recallCheckRoute, async (c) => {
    const input = c.req.valid('json');
    const db = getDrizzle(c);
    const data = await checkRecalls(db, input, Date.now());
    if (input.context) {
        // Record metadata only for an inspection this tenant owns and the
        // caller can see; a foreign, stale or invisible id records nothing
        // and never fails the check.
        try {
            const tenantId = getTenantId(c);
            const scope = await resolveInspectionScope(c);
            const owned = await db.select({ id: inspections.id }).from(inspections)
                .where(and(
                    eq(inspections.id, input.context.inspectionId),
                    eq(inspections.tenantId, tenantId),
                    visibleInspectionsCondition(db, scope, tenantId),
                )).limit(1);
            if (owned.length > 0) {
                await recordCheckMetadata(
                    db, tenantId, input.context, input, data, Date.now(),
                );
            }
        } catch (err) {
            logger.warn('recall check metadata recording failed', {
                error: err instanceof Error ? err.message : String(err),
            });
        }
    }
    return c.json({ success: true as const, data }, 200);
});
app.openapi(recallFeedbackRoute, async (c) => {
    const input = c.req.valid('json');
    await getDrizzle(c).insert(recallMatchFeedback).values({
        id: crypto.randomUUID(),
        tenantId: c.get('tenantId'),
        userId: c.get('user').sub,
        noticeId: input.noticeId,
        brand: input.brand,
        model: input.model,
        serial: input.serial ?? null,
        createdAt: new Date(),
    });
    return c.json({ success: true as const, data: { recorded: true } }, 200);
});

app.openapi(readinessRoute, async (c) => {
    const { inspectionId } = c.req.valid('query');
    const db = getDrizzle(c);
    const tenantId = getTenantId(c);
    // Equipment items are inspection data: a restricted caller learns
    // nothing about an inspection they cannot see, including whether it exists.
    await requireVisibleInspection(db, await resolveInspectionScope(c), tenantId, inspectionId);
    const rows = await db.select({
        templateSnapshot: inspections.templateSnapshot,
    }).from(inspections).where(and(
        eq(inspections.id, inspectionId),
        eq(inspections.tenantId, tenantId),
    )).limit(1);
    const resultRows = rows.length === 0 ? [] : await db
        .select({ data: inspectionResults.data }).from(inspectionResults)
        .where(and(
            eq(inspectionResults.tenantId, tenantId),
            eq(inspectionResults.inspectionId, inspectionId),
        )).limit(1);
    const items = rows.length === 0 || resultRows.length === 0
        ? []
        : extractEquipmentItems(rows[0].templateSnapshot, resultRows[0].data);
    const readiness = await recallReadinessForInspection(
        db, tenantId, inspectionId, items,
    );
    return c.json({
        success: true as const,
        data: {
            equipmentCount: readiness.equipmentCount,
            checkedCount: readiness.checkedCount,
            unchecked: readiness.unchecked.map((item) => ({
                sectionId: item.sectionId, itemId: item.itemId,
                itemLabel: item.itemLabel, brand: item.brand,
                model: item.model, reason: item.reason ?? 'never_checked',
            })),
            duplicateSerials: findDuplicateSerials(items).map((group) => ({
                serial: group.serial,
                sameEquipment: group.sameEquipment,
                items: group.items.map((item) => ({
                    sectionId: item.sectionId, itemId: item.itemId,
                    itemLabel: item.itemLabel,
                })),
            })),
        },
    }, 200);
});

/** Registration order. Drives the typed client; a test pins it to what `app` really registered. */
export const equipmentRouteConfigs = [
    recallCheckRoute, recallFeedbackRoute, readinessRoute,
] as const;
export type EquipmentApi = ApiOf<typeof equipmentRouteConfigs>;

export default app;
