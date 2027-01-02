/**
 * Equipment recall check — POST /api/equipment/recall-check.
 *
 * Read-only despite the POST (the nameplate fields travel in the body, not
 * a query string that would land in logs). Matching runs against the local
 * library (server/lib/recall/match.ts); nothing is written and no tenant
 * data is read — the tenant comes from the JWT for authentication, and the
 * answer is the same for every workspace because the library is public
 * reference data.
 */
import { createRoute } from '@hono/zod-openapi';
import { createApiRouter } from '../lib/openapi-router';
import type { ApiOf } from '../lib/api-schema';
import { requireRole } from '../lib/middleware/rbac';
import { getDrizzle } from '../lib/route-helpers';
import { withMcpMetadata } from '../lib/route-metadata-standards';
import {
    RecallCheckRequestSchema, RecallCheckResponseSchema,
    RecallFeedbackRequestSchema, RecallFeedbackResponseSchema,
} from '../lib/validations/recall.schema';
import { checkRecalls } from '../lib/recall/match';
import { recallMatchFeedback } from '../lib/db/schema/recall';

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
    description: 'Matches a nameplate brand/model (plus optional serial, equipment type, manufacture year and fuel) against the locally synced CPSC recall library and answers in tiers: recall, possible, quiet, none, or unavailable when the library has never synced. The answer carries the data date it is based on and a stale flag when sync is over 3 days old. Owner, manager or inspector.',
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
    const data = await checkRecalls(getDrizzle(c), input, Date.now());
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

/** Registration order. Drives the typed client; a test pins it to what `app` really registered. */
export const equipmentRouteConfigs = [recallCheckRoute, recallFeedbackRoute] as const;
export type EquipmentApi = ApiOf<typeof equipmentRouteConfigs>;

export default app;
