// Admin → bundled-content install sub-router.
//
// One route. It lives beside `admin-data.ts` rather than inside it for the same
// reason `admin-data-import.ts` does — the file-size ceiling — and is mounted at
// `/` by the admin aggregator, so its path surface is the absolute
// `/api/admin/data/install-bundled-content` regardless of which file holds it.
import { createRoute, z } from '@hono/zod-openapi';
import { createApiRouter } from '../../lib/openapi-router';
import { requireRole } from '../../lib/middleware/rbac';
import { auditFromContext } from '../../lib/audit';
import { withMcpMetadata } from '../../lib/route-metadata-standards';
import { getDrizzle } from '../../lib/route-helpers';
import { and, eq } from 'drizzle-orm';
import { tenants } from '../../lib/db/schema';
import { NO_STARTER_CONTENT, STARTER_CONTENT_VERSION } from '../../services/starter-content/content-version';

/**
 * Install the starter content this release ships that this workspace does not
 * already have.
 *
 * Calls the SAME canonical seeder both provisioning paths use — SaaS via
 * `server/portal/apply-commands.ts`, standalone via `/setup`
 * (`server/api/auth.ts`). There is no second implementation and there must
 * never be one.
 *
 * WHY THIS EXISTS. The seeder was anchored to `/setup`, which refuses forever
 * once a tenant user exists, so content only ever arrived on day one. An upgrade
 * carries schema (`db:migrate -- remote` is in the deploy chain) and code, and
 * carried no content at all. This is the missing third thing.
 *
 * WHAT IT DOES NOT DO. The skip check is by NAME, so this ADDS what is new —
 * and a renamed row does not match, so it comes back as a second copy. The
 * one refresh: a starter template copy proven untouched is moved to the
 * current seed schema (see pristine-template-upgrade.ts); anything the
 * workspace edited is never overwritten. The UI copy says "install what's
 * new" for that reason; do not retitle it "sync".
 *
 * Deliberately NOT gated on deployment mode: both modes need it, and both
 * already call this seeder with this signature. Deliberately NOT mounted under
 * `/api/platform/*` either — that prefix 404s outside SaaS, which would
 * reproduce the exact gap this route closes.
 */
const StarterContentInstallResponseSchema = z.object({
    success: z.literal(true),
    data: z.object({
        inspectionTemplatesSeeded:  z.number().describe('New inspection templates inserted.'),
        inspectionTemplatesUpgraded: z.number().describe('Existing starter template copies proven untouched and moved to the current seed schema. Edited copies are never overwritten.'),
        agreementTemplatesSeeded:   z.number().describe('New agreement templates inserted.'),
        cannedCommentsSeeded:       z.number().describe('New canned comments inserted.'),
        eventTypesSeeded:           z.number().describe('New event types inserted.'),
        tagsSeeded:                 z.number().describe('New tags inserted.'),
        recommendationsSeeded:      z.number().describe('New repair-item comments inserted.'),
        ratingSystemsSeeded:        z.number().describe('New rating systems inserted.'),
        marketplaceLibrariesSeeded: z.number().describe(
            'Rows in the global marketplace_libraries catalogue this run created OR refreshed. '
            + 'A refresh is a pack whose semver moved in this release; the row keeps its id and '
            + 'its download count.',
        ),
        contractorTypesSeeded:      z.number().describe('New contractor types inserted.'),
        servicesSeeded:             z.number().describe('New sellable services inserted.'),
    }).describe(
        'Counts of rows ADDED — plus rows refreshed to this release: global catalogue rows '
        + 'whose pack moved, and starter template copies proven untouched. All zero means '
        + 'nothing was added and no copy was eligible for refresh; edited copies stay as '
        + 'the workspace left them.',
    ),
}).openapi('StarterContentInstallResponse');

const installBundledContentRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/data/install-bundled-content',
    tags: ['admin'],
    summary: 'Install the starter content this release ships that the workspace lacks',
    // Owner-only: this writes library content for the whole workspace, and
    // unlike the template routes there is no per-verb capability to hang it on
    // yet (see OI #307).
    middleware: [requireRole('owner')] as const,
    responses: {
        200: {
            content: { 'application/json': { schema: StarterContentInstallResponseSchema } },
            description: 'Counts of what was added, plus pristine starter copies refreshed. Edited content is never overwritten.',
        },
    },
    operationId: 'installBundledContent',
    description: 'Idempotently adds the bundled starter content (templates, agreements, canned comments, event types, tags, repair items, rating systems, contractor types, services) this workspace does not already have. Matching is by name, so a renamed row is re-added under its original name; the only existing rows updated are starter template copies proven untouched, which move to the current seed schema.',
}, { scopes: ['admin'], tier: 'extended' }));

const app = createApiRouter();
app.openapi(installBundledContentRoute, async (c) => {
    const tenantId = c.get('tenantId');
    // Dynamic import mirrors both existing callers: the fixture payload
    // (seed templates, 250+ canned comments, …) is only pulled in when
    // someone actually installs.
    const { seedStarterContent } = await import('../../services/starter-content.service');
    const data = await seedStarterContent(c.env.DB, tenantId);

    // A workspace started without the bundled content carries a stamp that keeps the
    // post-upgrade sweep away. Asking for the content here withdraws that choice, so the
    // workspace receives later releases again. Only this workspace, only that stamp.
    await getDrizzle(c).update(tenants).set({ contentVersion: STARTER_CONTENT_VERSION })
        .where(and(eq(tenants.id, tenantId), eq(tenants.contentVersion, NO_STARTER_CONTENT))).run();

    auditFromContext(c, 'data.import', 'starter_content', { metadata: { ...data } });

    return c.json({ success: true as const, data }, 200);
});

/** Registration order. Drives the typed client; a test pins it to what `app` really registered. */
export const adminContentInstallRouteConfigs = [
    installBundledContentRoute,
] as const;

export default app;
