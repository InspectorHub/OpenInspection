/**
 * Workflow shortcuts PR — tenant-level inspector editor preferences.
 * GET returns merged defaults; PATCH validates + persists.
 */
import { createRoute, z } from '@hono/zod-openapi';
import { drizzle, type DrizzleD1Database } from 'drizzle-orm/d1';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { tenantConfigs } from '../lib/db/schema/tenant';
import { tags } from '../lib/db/schema';
import { createApiRouter } from '../lib/openapi-router';
import type { ApiOf } from '../lib/api-schema';
import { withMcpMetadata } from '../lib/route-metadata-standards';
import { requireRole } from '../lib/middleware/rbac';
import { isAdminRole } from '../lib/auth/roles';
import { deniedNeedsRole } from '../lib/permission-denied';
import { reportLinkExpiresAt } from '../lib/report-link-ttl';
import { ReportLinkTtlSchema } from '../lib/validations/report-link-ttl.schema';
import {
    InspectionPrefsSchema,
    InspectionPrefsPatchSchema,
    stripNullPatchValues,
    withDefaults,
} from '../lib/validations/inspection-prefs.schema';

const getRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/',
    tags: ['inspections'],
    operationId: 'getInspectionPrefs',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    summary: 'Get tenant inspection editor preferences',
    description: 'Return the current tenant-level inspection editor preferences (clone defaults, auto-advance delay, pinned tag IDs), applying built-in defaults for any field not yet configured. Available to owner, manager and inspector roles.',
    responses: {
        200: {
            description: 'Current prefs (defaults applied where unset)',
            content: { 'application/json': { schema: InspectionPrefsSchema } },
        },
    },
}, { scopes: ['read'], tier: 'extended' }));

const patchRoute = createRoute(withMcpMetadata({
    method: 'patch',
    path: '/',
    tags: ['inspections'],
    operationId: 'updateInspectionPrefs',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    summary: 'Update tenant inspection editor preferences',
    description: 'Partially update the tenant-level inspection editor preferences. Supplied fields are merged with existing values and the result is re-validated before persisting to the tenant config. Available to owner, manager and inspector roles, except that the company-wide external access policy fields (agentRepairAccess and reportLinkTtl) can be changed only by owner and manager; an inspector sending either gets 403.',
    request: {
        body: { content: { 'application/json': { schema: InspectionPrefsPatchSchema } }, required: true },
    },
    responses: {
        200: {
            description: 'Merged prefs after patch',
            content: { 'application/json': { schema: InspectionPrefsSchema } },
        },
    },
}, { scopes: ['write'], tier: 'extended' }));

/**
 * IA-36 ⑥ — act on the links that ALREADY exist.
 *
 * Separate from PATCH / on purpose. Saving `reportLinkTtl` is future-only: it
 * governs links minted from that moment on and never re-dates one already in a
 * customer's inbox. Turning "never" into "30 days" as a silent side effect of
 * saving a setting would kill every link older than 30 days at once — the
 * accident this whole item was opened about.
 *
 * So the backlog gets its own verb, and the UI labels it with the count it is
 * about to affect ("Expire 47 links") rather than a harmless "Apply".
 */
const bulkExpiryRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/report-link-expiry',
    middleware: [requireRole('owner', 'manager')] as const,
    tags: ['inspections'],
    summary: 'Apply an expiry to the report links that already exist',
    request: {
        body: { content: { 'application/json': { schema: z.object({ ttl: ReportLinkTtlSchema }) } }, required: true },
    },
    responses: {
        200: {
            description: 'How many live links were re-dated, and the resulting absolute expiry.',
            content: { 'application/json': { schema: z.object({ affected: z.number().int(), expiresAt: z.number().nullable() }) } },
        },
    },
    operationId: 'applyTenantReportLinkExpiry',
    description: 'Applies an expiry, expressed as a duration from now, to every report link across the tenant that is usable right now (not revoked, not already expired). The tenant reportLinkTtl policy alone only affects links minted after it changes; this is the explicit, count-reporting way to act on the existing backlog. Already-dead links are left dead — a bulk apply never resurrects one. Available to owner and manager roles.',
}, { scopes: ['write'], tier: 'extended' }));

/**
 * The number the button has to say out loud. Read on page load so
 * "Expire 47 links" is 47 before the operator commits, not after.
 */
const liveLinkCountRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/report-link-expiry',
    middleware: [requireRole('owner', 'manager')] as const,
    tags: ['inspections'],
    summary: 'How many report links are usable right now',
    responses: {
        200: {
            description: 'Count of tenant report links that are neither revoked nor already expired.',
            content: { 'application/json': { schema: z.object({ liveLinks: z.number().int() }) } },
        },
    },
    operationId: 'getTenantLiveReportLinkCount',
    description: 'Counts the report links across the tenant that would be affected by applying an expiry to the existing backlog. Rendered into the confirm control so the operator sees the blast radius before acting, not after. Available to owner and manager roles.',
}, { scopes: ['read'], tier: 'extended' }));

/**
 * The pinned ids that still name one of the company's tags. A tag deleted before its pin was removed (or a
 * prefs blob written by an older build) must not reach the editor, so every read and every merge drops them.
 */
async function livePinnedTagIds(db: DrizzleD1Database, tenantId: string, pinned: readonly string[]): Promise<string[]> {
    if (pinned.length === 0) return [];
    const rows = await db.select({ id: tags.id }).from(tags)
        .where(and(eq(tags.tenantId, tenantId), inArray(tags.id, [...pinned])))
        .all();
    const live = new Set(rows.map((r) => r.id as string));
    return pinned.filter((id) => live.has(id));
}

const app = createApiRouter();
app.openapi(liveLinkCountRoute, async (c) => {
    const tenantId = c.get('tenantId') as string;
    const liveLinks = await c.var.services.portalAccess.countLiveLinksForTenant(tenantId);
    return c.json({ liveLinks }, 200);
});
app.openapi(bulkExpiryRoute, async (c) => {
    const tenantId = c.get('tenantId') as string;
    const { ttl } = c.req.valid('json');
    const expiresAt = reportLinkExpiresAt(ttl, Date.now());
    const affected = await c.var.services.portalAccess.setExpiryForTenant(tenantId, expiresAt);
    return c.json({ affected, expiresAt }, 200);
});
app.openapi(getRoute, async (c) => {
    const tenantId = c.get('tenantId') as string;
    const db = drizzle(c.env.DB as never);
    const row = await db.select({
        prefs:               tenantConfigs.inspectionPrefs,
        requireDefectFields: tenantConfigs.requireDefectFields,
    })
        .from(tenantConfigs)
        .where(eq(tenantConfigs.tenantId, tenantId))
        .get();
    // requireDefectFields rides this endpoint but lives in its own column
    // (the publish-readiness service reads it without JSON parsing).
    const withPrefs = withDefaults(row?.prefs ?? null);
    const merged = {
        ...withPrefs,
        pinnedTagIds: await livePinnedTagIds(db, tenantId, withPrefs.pinnedTagIds),
        requireDefectFields: row?.requireDefectFields ?? 'none',
    };
    return c.json(merged, 200);
});
app.openapi(patchRoute, async (c) => {
    const tenantId = c.get('tenantId') as string;
    const patch = c.req.valid('json');
    // The external access policy governs what clients and agents can open, so
    // it is a company decision, not an editor preference.
    if (('agentRepairAccess' in patch || 'reportLinkTtl' in patch) && !isAdminRole(c.get('userRole'))) {
        throw deniedNeedsRole(c, ['owner', 'manager'], 'The external access policy is a company decision');
    }
    const db = drizzle(c.env.DB as never);
    // Merge in the database, not in this handler: a read-merge-write of
    // the whole blob replays a stale snapshot over any field committed
    // between the read and the write — an inspector saving a display
    // choice could silently restore an external-access policy an owner
    // had just restricted. json_patch applies only the supplied fields
    // to whatever is stored when the update runs. Split storage:
    // requireDefectFields → its own column, and only when supplied.
    // Nulls never reach json_patch: RFC 7396 would delete the key.
    const { requireDefectFields, ...jsonPatch } = stripNullPatchValues(patch);
    const set: Record<string, unknown> = {};
    if (Object.keys(jsonPatch).length > 0) {
        set.inspectionPrefs = sql`json_patch(coalesce(${tenantConfigs.inspectionPrefs}, '{}'), ${JSON.stringify(jsonPatch)})`;
    }
    if (requireDefectFields !== undefined) set.requireDefectFields = requireDefectFields;
    if (Object.keys(set).length > 0) {
        await db.update(tenantConfigs).set(set).where(eq(tenantConfigs.tenantId, tenantId));
    }
    const existing = await db.select({
        prefs:               tenantConfigs.inspectionPrefs,
        requireDefectFields: tenantConfigs.requireDefectFields,
    })
        .from(tenantConfigs)
        .where(eq(tenantConfigs.tenantId, tenantId))
        .get();
    const current = withDefaults(existing?.prefs ?? null);
    const livePinned = await livePinnedTagIds(db, tenantId, current.pinnedTagIds);
    if (livePinned.length !== current.pinnedTagIds.length) {
        // Drop dead pinned ids from storage too, patching only that key
        // so no other field can be replayed by the cleanup.
        await db.update(tenantConfigs)
            .set({ inspectionPrefs: sql`json_patch(coalesce(${tenantConfigs.inspectionPrefs}, '{}'), ${JSON.stringify({ pinnedTagIds: livePinned })})` })
            .where(eq(tenantConfigs.tenantId, tenantId));
    }
    const merged = {
        ...current,
        pinnedTagIds: livePinned,
        requireDefectFields: existing?.requireDefectFields ?? 'none',
    };
    // Re-validate the merged result before answering with it.
    const parsed = InspectionPrefsSchema.parse(merged);
    return c.json(parsed, 200);
});

/** Registration order. Drives `InspectionPrefsApi`; a test pins it to what `app` really registered. */
export const inspectionPrefsRouteConfigs = [
    liveLinkCountRoute,
    bulkExpiryRoute,
    getRoute,
    patchRoute,
] as const;

export type InspectionPrefsApi = ApiOf<typeof inspectionPrefsRouteConfigs>;

export default app;
