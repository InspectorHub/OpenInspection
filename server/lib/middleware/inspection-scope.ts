import type { Context, Next } from 'hono';
import type { OpenAPIHono } from '@hono/zod-openapi';
import { Errors } from '../errors';
import { isUnauthenticatedPath } from '../auth/public-paths';
import { matchesRule, ANONYMOUS_API_ALLOW } from '../auth/api-access-policy';
import { deniedNeedsRole } from '../permission-denied';
import { ROLE, ROLE_TIER } from '../auth/roles';
import { getDrizzle } from '../route-helpers';
import { isOfflineImportReplay, memoOnce } from '../request-scope';
import { RESERVED_INSPECTION_SEGMENTS } from '../inspection/reserved-segments';
import { inspectionBinStamp, requireVisibleInspection, resolveInspectionScope } from '../inspection/visibility';
import type { HonoConfig } from '../../types/hono';

export { RESERVED_INSPECTION_SEGMENTS };

/** The tiers that may touch an inspection at all. `staff` is evaluated at the inspector tier. */
const STAFF_TIERS: ReadonlySet<string> = new Set([ROLE.OWNER, ROLE.MANAGER, ROLE.INSPECTOR]);

/**
 * Path guard for everything under `/api/inspections/:id`. One middleware covers the
 * whole family, so a route added later is protected by default instead of having to
 * remember to wear a guard of its own.
 */
function inspectionScopeGuard() {
    const handler = async (c: Context<HonoConfig>, next: Next) => {
        const role = c.get('userRole');
        if (!role) {
            // A request with no session reaches this family only by an entry in the central access policy
            // (or an unauthenticated prefix). Anything else without a session is refused here as well.
            const path = c.req.path;
            if (isUnauthenticatedPath(path) || matchesRule(ANONYMOUS_API_ALLOW, path)) return next();
            throw Errors.Unauthorized('No role found in context');
        }
        if (!STAFF_TIERS.has(ROLE_TIER[role] ?? '')) throw deniedNeedsRole(c, [ROLE.OWNER, ROLE.MANAGER, ROLE.INSPECTOR]);
        // A static segment (templates, dashboard, trash, ...) is a route, not an inspection id.
        const id = c.req.param('id');
        if (!id || RESERVED_INSPECTION_SEGMENTS.has(id)) return next();
        // A binned inspection (#610) answers 404 to everyone, the administrator tier included:
        // deleting it took it off every surface but the recycle bin, whose routes sit under the
        // reserved `trash` segment above. An absent id still falls through to the handler for
        // this tier, as before — only the bin is new here. Memoised per rendered page, like the
        // restricted lookup below.
        const scope = await resolveInspectionScope(c);
        if (scope.kind === 'all') {
            // An offline import replay does not re-ask: the importer validated every named
            // inspection's bin state in one lookup before applying anything (a binned target
            // refuses the package there), and re-asking per queued write would spend the
            // import's subrequest budget on an answer it already has.
            if (isOfflineImportReplay(c.env)) return next();
            const tenantId = c.get('tenantId');
            if (await inspectionBinStamp(c.env, getDrizzle(c), tenantId, id)) {
                throw Errors.NotFound('Inspection not found');
            }
            return next();
        }
        // Hidden, absent and another company's all answer the same 404 with the same body. Letting an
        // absent id fall through to the handler would not do: some handlers answer an absent id with
        // 200 and an empty list, or word the 404 differently, and the difference tells a restricted
        // caller which ids exist. A repeat inside one rendered page (the page makes many in-process
        // calls) shares the lookup.
        const tenantId = c.get('tenantId');
        const userId = scope.userId;
        await memoOnce(c.env, `inspection-visible:${tenantId}:${userId}:${id}`, () =>
            requireVisibleInspection(getDrizzle(c), scope, tenantId, id));
        return next();
    };
    return Object.assign(handler, { inspectionScopeGuard: true as const });
}

/** `Cache-Control: private, no-store` on a GET of the list or of a reserved static route, unless the route chose its own. */
async function aggregateNoStore(c: Context<HonoConfig>, next: Next) {
    await next();
    if (c.req.method !== 'GET') return;
    const segment = c.req.param('id');
    if (segment !== undefined && !RESERVED_INSPECTION_SEGMENTS.has(segment)) return;
    if (!c.res.headers.has('Cache-Control')) c.res.headers.set('Cache-Control', 'private, no-store');
}

/**
 * Must run before any route is mounted: Hono applies middleware only to handlers
 * registered after it. A route-table test pins the order.
 */
export function registerInspectionScopeGuards(app: OpenAPIHono<HonoConfig>): void {
    const guard = inspectionScopeGuard();
    app.use('/api/inspections/:id', guard);
    app.use('/api/inspections/:id/*', guard);

    // The list and every static route under it (counts, dashboard, templates, ...) answer for whatever
    // the caller may see, so no cache may keep them. Detail, results and files keep their own headers.
    app.use('/api/inspections', aggregateNoStore);
    app.use('/api/inspections/:id', aggregateNoStore);
}
