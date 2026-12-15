/**
 * Admin settings — scheduling event-types CRUD.
 *
 * Split from admin-settings.ts to keep that file under the file-size cap.
 * Registered onto the router the assembly passes in, so registration
 * order (and therefore the typed client) is unchanged.
 */
import type { OpenAPIHono } from '@hono/zod-openapi';
import type { HonoConfig } from '../../types/hono';
import { createRoute, z } from '@hono/zod-openapi';
import { requireRole } from '../../lib/middleware/rbac';
import { withMcpMetadata } from '../../lib/route-metadata-standards';
import { createApiResponseSchema } from '../../lib/validations/shared.schema';
import { moneyView, guardMoneyWrite } from '../../lib/auth/money-access';

/* ---- C-10 ③-D — Scheduling event-types CRUD (over EventService) ---- */
const EventTypeRowSchema = z.object({
    id:                 z.string().describe('Event-type id.'),
    name:               z.string().describe('Display name.'),
    slug:               z.string().describe('URL/identifier slug (unique per tenant).'),
    defaultDurationMin: z.number().nullable().describe('Default duration in minutes.'),
    defaultPriceCents:  z.number().nullable().describe('Default price in cents.'),
    color:              z.string().nullable().describe('Calendar color hex.'),
    sortOrder:          z.number().nullable().describe('Display sort order.'),
    active:             z.boolean().describe('Whether the type is selectable.'),
    followUpDelayHours: z.number().nullable().describe('Hours after a visit is completed before its follow-up is queued. 0 = immediately.'),
});
const EventTypeCreateSchema = z.object({
    name:               z.string().min(1).describe('Display name.'),
    slug:               z.string().min(1).describe('URL/identifier slug (unique per tenant).'),
    defaultDurationMin: z.number().int().optional().describe('Default duration in minutes.'),
    defaultPriceCents:  z.number().int().optional().describe('Default price in cents.'),
    color:              z.string().optional().describe('Calendar color hex.'),
    sortOrder:          z.number().int().optional().describe('Display sort order.'),
    // 0 is legitimate — see the column comment. No `.default()`: the Update
    // schema is this one `.partial()`, and a default would survive that and
    // overwrite a configured delay on any patch that omits the field.
    followUpDelayHours: z.number().int().min(0).max(8760).optional()
        .describe('Hours after a visit is completed before its follow-up is queued. 0 = immediately.'),
}).openapi('EventTypeCreate');
const EventTypeUpdateSchema = EventTypeCreateSchema.partial().openapi('EventTypeUpdate');
const EventTypeIdParam = z.object({ id: z.string().describe('Event-type id.') });

const listEventTypesRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/event-types',
    tags: ['admin'],
    summary: 'List scheduling event types',
    middleware: [requireRole('owner', 'manager')] as const,
    responses: {
        200: { content: { 'application/json': { schema: createApiResponseSchema(z.array(EventTypeRowSchema)) } }, description: 'Event types' },
        401: { description: 'Unauthorized' }, 403: { description: 'Forbidden' },
    },
    security: [{ bearerAuth: [] }],
    operationId: 'listEventTypes',
    description: 'Lists the tenant scheduling event types (Radon, Sewer Scope, etc.) used by the calendar + booking flow, ordered by sortOrder.',
}, { scopes: ['admin'], tier: 'extended' }));

const createEventTypeRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/event-types',
    tags: ['admin'],
    summary: 'Create a scheduling event type',
    middleware: [requireRole('owner', 'manager')] as const,
    request: { body: { content: { 'application/json': { schema: EventTypeCreateSchema } } } },
    responses: {
        200: { content: { 'application/json': { schema: createApiResponseSchema(EventTypeRowSchema) } }, description: 'Created event type' },
        401: { description: 'Unauthorized' }, 403: { description: 'Forbidden' },
    },
    security: [{ bearerAuth: [] }],
    operationId: 'createEventType',
    description: 'Creates a scheduling event type for the tenant. The slug must be unique per tenant; defaults are applied for omitted duration/price/color/sortOrder.',
}, { scopes: ['admin'], tier: 'extended' }));

const updateEventTypeRoute = createRoute(withMcpMetadata({
    method: 'patch',
    path: '/event-types/{id}',
    tags: ['admin'],
    summary: 'Update a scheduling event type',
    middleware: [requireRole('owner', 'manager')] as const,
    request: { params: EventTypeIdParam, body: { content: { 'application/json': { schema: EventTypeUpdateSchema } } } },
    responses: {
        200: { content: { 'application/json': { schema: createApiResponseSchema(EventTypeRowSchema) } }, description: 'Updated event type' },
        401: { description: 'Unauthorized' }, 403: { description: 'Forbidden' }, 404: { description: 'Not found' },
    },
    security: [{ bearerAuth: [] }],
    operationId: 'updateEventType',
    description: 'Partially updates a scheduling event type by id (tenant-scoped) and returns the fresh row for the settings list.',
}, { scopes: ['admin'], tier: 'extended' }));

const deleteEventTypeRoute = createRoute(withMcpMetadata({
    method: 'delete',
    path: '/event-types/{id}',
    tags: ['admin'],
    summary: 'Delete or deactivate a scheduling event type',
    middleware: [requireRole('owner', 'manager')] as const,
    request: { params: EventTypeIdParam },
    responses: {
        200: { content: { 'application/json': { schema: createApiResponseSchema(z.object({ ok: z.literal(true) })) } }, description: 'Deleted/deactivated' },
        401: { description: 'Unauthorized' }, 403: { description: 'Forbidden' },
    },
    security: [{ bearerAuth: [] }],
    operationId: 'deleteEventType',
    description: 'Deletes a scheduling event type when unused, or soft-deactivates it (active=false) when existing inspection events reference it, preserving history.',
}, { scopes: ['admin'], tier: 'extended' }));

export const adminSettingsEventTypesRouteConfigs = [
    listEventTypesRoute,
    createEventTypeRoute,
    updateEventTypeRoute,
    deleteEventTypeRoute,
] as const;

/**
 * Register these routes onto `router`. The default price is catalogue money, so
 * `companyFinance` governs seeing it here exactly as it governs changing it
 * (`guardMoneyWrite`): nobody is shown a price they may not change, or asked to
 * change one they cannot see. A visit's own price stays `inspectionFees`.
 */
export function registerAdminSettingsEventTypesRoutes(router: OpenAPIHono<HonoConfig>): void {
router.openapi(listEventTypesRoute, async (c) => {
    const tenantId = c.get('tenantId');
    const data = await c.var.services.event.listEventTypes(tenantId);
    return c.json({ success: true as const, data: await moneyView(c, data, 'companyFinance') }, 200);
});
router.openapi(createEventTypeRoute, async (c) => {
    const tenantId = c.get('tenantId');
    const body = await guardMoneyWrite(c, c.req.valid('json'), null);
    const data = await c.var.services.event.createEventType(tenantId, body);
    return c.json({ success: true as const, data: await moneyView(c, data, 'companyFinance') }, 200);
});
router.openapi(updateEventTypeRoute, async (c) => {
    const tenantId = c.get('tenantId');
    const { id } = c.req.valid('param');
    const before = (await c.var.services.event.listEventTypes(tenantId)).find((t: { id: string }) => t.id === id) ?? null;
    const body = await guardMoneyWrite(c, c.req.valid('json'), before);
    await c.var.services.event.updateEventType(tenantId, id, body);
    const fresh = (await c.var.services.event.listEventTypes(tenantId)).find((t: { id: string }) => t.id === id);
    if (!fresh) return c.json({ success: false as const, error: { code: 'NOT_FOUND', message: 'Event type not found' } }, 404);
    return c.json({ success: true as const, data: await moneyView(c, fresh, 'companyFinance') }, 200);
});
router.openapi(deleteEventTypeRoute, async (c) => {
    const tenantId = c.get('tenantId');
    const { id } = c.req.valid('param');
    await c.var.services.event.deactivateEventType(tenantId, id);
    return c.json({ success: true as const, data: { ok: true as const } }, 200);
});
}
