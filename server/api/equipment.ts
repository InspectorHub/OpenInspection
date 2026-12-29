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
} from '../lib/validations/recall.schema';
import { checkRecalls } from '../lib/recall/match';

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
    description: 'Matches a nameplate brand/model (plus optional serial, equipment type and manufacture year) against the locally synced CPSC recall library and answers in tiers: recall, possible, quiet, none, or unavailable when the library has never synced. The answer carries the data date it is based on and a stale flag when sync is over 3 days old. Owner, manager or inspector.',
}, { scopes: ['read'], tier: 'extended' }));

const app = createApiRouter();
app.openapi(recallCheckRoute, async (c) => {
    const input = c.req.valid('json');
    const data = await checkRecalls(getDrizzle(c), input, Date.now());
    return c.json({ success: true as const, data }, 200);
});

/** Registration order. Drives the typed client; a test pins it to what `app` really registered. */
export const equipmentRouteConfigs = [recallCheckRoute] as const;
export type EquipmentApi = ApiOf<typeof equipmentRouteConfigs>;

export default app;
