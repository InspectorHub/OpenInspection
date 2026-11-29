/**
 * Admin settings — attention thresholds + dashboard column prefs.
 *
 * Split from admin-settings.ts to keep that file under the file-size cap.
 * Registered onto the router the assembly passes in, so registration
 * order (and therefore the typed client) is unchanged.
 */
import type { OpenAPIHono } from '@hono/zod-openapi';
import type { HonoConfig } from '../../types/hono';
import { createRoute } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import { requireRole } from '../../lib/middleware/rbac';
import { auditFromContext } from '../../lib/audit';
import { withMcpMetadata } from '../../lib/route-metadata-standards';
import {
    AttentionThresholdsSchema,
    AttentionThresholdsResponseSchema,
    ATTENTION_THRESHOLDS_DEFAULTS,
    DashboardColumnPrefsSchema,
    DashboardColumnPrefsResponseSchema,
} from '../../lib/validations/admin.schema';
import { tenantConfigs } from '../../lib/db/schema';
import { getDrizzle } from '../../lib/route-helpers';

// --- Attention Thresholds (handoff-decisions §1) ---
//
// Configurable per-team thresholds (in hours) applied to the dashboard
// "Needs Attention" bucket. Stored as JSON on `tenant_configs.attention_thresholds`.

const getAttentionThresholdsRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/attention-thresholds',
    tags: ["admin"],
    summary: "List tenant attention thresholds",
    middleware: [requireRole('owner', 'manager')] as const,
    responses: {
        200: {
            content: { 'application/json': { schema: AttentionThresholdsResponseSchema } },
            description: 'Success',
        },
    },
    operationId: "listTenantAttentionThresholds",
    description: "Returns the three hour thresholds (agreement_unsigned_h, invoice_overdue_h, report_unpublished_h) that decide when an inspection lands in the dashboard's Needs Attention list. When the company has never saved them, the defaults of 72 hours each are returned. Read-only. Restricted to owners and managers."
}, { scopes: ['admin'], tier: 'extended' }));

const updateAttentionThresholdsRoute = createRoute(withMcpMetadata({
    method: 'patch',
    path: '/attention-thresholds',
    tags: ["admin"],
    summary: "Patch tenant attention threshold",
    middleware: [requireRole('owner', 'manager')] as const,
    request: { body: { content: { 'application/json': { schema: AttentionThresholdsSchema.describe('All three thresholds, in hours') } } } },
    responses: {
        200: {
            content: { 'application/json': { schema: AttentionThresholdsResponseSchema } },
            description: 'Success',
        },
    },
    operationId: "patchTenantAttentionThreshold",
    description: "Set the hour thresholds that put an inspection into the dashboard's Needs Attention list: no signed agreement, an unpaid invoice past its due date, a completed inspection with an unpublished report. Despite the PATCH verb this replaces the whole setting, so all three values are required in every call. The change is audit-logged. Idempotent. Restricted to owners and managers."
}, { scopes: ['admin'], tier: 'extended' }));


// --- Dashboard Column Prefs (Round-2 backlog #2) ---
//
// Per-tenant default for the inspection dashboard column visibility set.
// Stored as a JSON array of column ids on `tenant_configs.dashboard_column_prefs`.
// New users on a brand-new device pick this up via GET; user-level overrides
// then live in localStorage on the client. Both endpoints require an
// authenticated owner / admin. All other roles read the same value through
// the dashboard render path — no separate read role gate needed.

const getDashboardColumnsRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/dashboard-columns',
    tags: ["admin"],
    summary: 'Get tenant default dashboard column prefs',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    responses: {
        200: {
            content: { 'application/json': { schema: DashboardColumnPrefsResponseSchema } },
            description: 'Success',
        },
    },
    operationId: "listTenantDashboardColumns",
    description: "Returns the company's default list of visible inspection dashboard column ids, normalised the same way as on write. A company that has never set one gets the built-in default columns. Individual users may override it on their own device. Read-only. Available to owner, manager and inspector roles."
}, { scopes: ['admin'], tier: 'extended' }));


const updateDashboardColumnsRoute = createRoute(withMcpMetadata({
    method: 'patch',
    path: '/dashboard-columns',
    tags: ["admin"],
    summary: 'Update tenant default dashboard column prefs',
    middleware: [requireRole('owner', 'manager')] as const,
    request: { body: { content: { 'application/json': { schema: DashboardColumnPrefsSchema.describe('The company default set of visible dashboard columns') } } } },
    responses: {
        200: {
            content: { 'application/json': { schema: DashboardColumnPrefsResponseSchema } },
            description: 'Success',
        },
    },
    operationId: "patchTenantDashboardColumn",
    description: "Replace the company's default set of inspection dashboard columns. The submitted list is normalised before it is stored: unknown ids and duplicates are dropped, columns that can never be hidden are added back, and the result is ordered as the dashboard orders its columns. The response returns the list that was actually stored. Individual users can still override the default on their own device. The change is audit-logged. Idempotent. Restricted to owners and managers."
}, { scopes: ['admin'], tier: 'extended' }));

export const adminSettingsThresholdsRouteConfigs = [
    getAttentionThresholdsRoute,
    updateAttentionThresholdsRoute,
    getDashboardColumnsRoute,
    updateDashboardColumnsRoute,
] as const;

/** Register these routes onto `router`. */
export function registerAdminSettingsThresholdsRoutes(router: OpenAPIHono<HonoConfig>): void {
router.openapi(getAttentionThresholdsRoute, async (c) => {
    const tenantId = c.get('tenantId');
    const db = getDrizzle(c);
    const row = await db.select({ thresholds: tenantConfigs.attentionThresholds })
        .from(tenantConfigs)
        .where(eq(tenantConfigs.tenantId, tenantId))
        .limit(1);
    const thresholds = row[0]?.thresholds ?? ATTENTION_THRESHOLDS_DEFAULTS;
    return c.json({ success: true as const, data: { thresholds } }, 200);
});
router.openapi(updateAttentionThresholdsRoute, async (c) => {
    const tenantId = c.get('tenantId');
    const body = c.req.valid('json');
    const db = getDrizzle(c);

    const existing = await db.select({ tenantId: tenantConfigs.tenantId })
        .from(tenantConfigs)
        .where(eq(tenantConfigs.tenantId, tenantId))
        .limit(1);

    if (existing.length === 0) {
        await db.insert(tenantConfigs).values({
            tenantId,
            attentionThresholds: body,
            updatedAt: new Date(),
        });
    } else {
        await db.update(tenantConfigs)
            .set({ attentionThresholds: body, updatedAt: new Date() })
            .where(eq(tenantConfigs.tenantId, tenantId));
    }
    auditFromContext(c, 'config.attention_thresholds.update', 'tenant_config', { metadata: { ...body } });
    return c.json({ success: true as const, data: { thresholds: body } }, 200);
});
router.openapi(getDashboardColumnsRoute, async (c) => {
    const tenantId = c.get('tenantId');
    const columns = await c.var.services.dashboardPrefs.getColumnPrefs(tenantId);
    return c.json({ success: true as const, data: { columns } }, 200);
});
router.openapi(updateDashboardColumnsRoute, async (c) => {
    const tenantId = c.get('tenantId');
    const body = c.req.valid('json');
    const columns = await c.var.services.dashboardPrefs.setColumnPrefs(tenantId, body.columns);
    auditFromContext(c, 'config.dashboard_columns.update', 'tenant_config', { metadata: { columns } });
    return c.json({ success: true as const, data: { columns } }, 200);
});
}
