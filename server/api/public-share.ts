// Public, no-auth endpoint that mints a 30-day view-only share token for a
// delivered inspection report. Surfaces UC-C-7 (customer forwards report) on
// the public /report/:id viewer's Share button.
//
// Reuses InspectionService.generateAgentViewToken — the underlying KV token
// is generic (`agent_view_token:<token>` → `<inspectionId>:<tenantId>`) and
// the existing /report/:id?view=agent&token=<t> resolution path already
// validates it. Calling it `share-token` here is just nomenclature; one
// service method serves both inspector- and customer-side share flows.

import { createRoute } from '@hono/zod-openapi';
import { createApiRouter } from '../lib/openapi-router';
import { legacyMounted, type ApiOf } from '../lib/api-schema';
import cspReportRoutes from './csp-report';
import { z } from '@hono/zod-openapi';
import { eq, and, isNull } from 'drizzle-orm';
import { inspections } from '../lib/db/schema';
import { Errors } from '../lib/errors';
import { resolvePortalAccess } from '../lib/public-access';
import type { AgentViewTokenRole } from '../services/inspection/inspection-sharing.service';
import { isReportPublished } from '../../packages/domain/src/status/report-status';
import { logger } from '../lib/logger';
import { sendSuccess } from '../lib/response';
import { withMcpMetadata } from "../lib/route-metadata-standards";
import { getDrizzle } from '../lib/route-helpers';
import { checkRateLimit } from '../lib/rate-limit';

const shareTokenRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/inspections/{id}/share-token',
    tags: ["inspections", "public"],
    summary: 'Mint a 30-day view-only share token (customer-initiated)',
    request: {
        params: z.object({ id: z.string().trim().min(1).describe('Published inspection whose report is being shared.') }),
        // The caller MUST prove it can already see this report: the persistent
        // portal token (or legacy agent-view token) carried by the report page
        // it is forwarding from. Without this proof, knowing the inspection UUID
        // would be enough to mint a full-report link — defeating the per-recipient
        // tokenized-link model.
        query: z.object({ token: z.string().optional().describe('The caller\'s existing portal/agent-view access token for this inspection.') }),
    },
    responses: {
        200: {
            content: { 'application/json': { schema: z.object({
                success: z.boolean(),
                data: z.object({ token: z.string(), url: z.string() }),
            }) } },
            description: 'Share URL minted',
        },
        403: { description: 'Report not delivered yet' },
        404: { description: 'Inspection not found' },
    },
    operationId: "createPublicShareInspectionsShareToken",
    description: "Public route behind the report viewer's Share button: mints a view-only link to a published report that expires after 30 days. No login is needed, but the caller must prove it can already see the report by passing its existing portal or agent-view access token in the token query parameter; without a valid token for this inspection the answer is 404, the same as for an unknown inspection. Returns 403 when the report has not been published. The result is a new token and the full report URL (?view=agent&token=...). Nothing is emailed, and every call mints another token while earlier ones keep working until they expire."
}, { scopes: [], tier: 'extended' }));

const app = createApiRouter();
app.openapi(shareTokenRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { token } = c.req.valid('query');

    // Authorize by an EXISTING access proof for THIS inspection — the same
    // portal token (or legacy agent-view bridge) the report-data endpoints
    // accept — and take the AUTHORITATIVE tenantId from it. The tenant is no
    // longer trusted from the URL-derived middleware value, which provided no
    // protection (it was resolved from the inspection id itself).
    // The new link acts in the role of the proof it was minted from: an agent's link stays an agent link, anything else is view-only.
    const grant = await resolvePortalAccess(c.var.services.portalAccess, token, id);
    let tenantId = grant?.tenantId ?? null;
    let shareRole: AgentViewTokenRole = grant && (await c.var.services.portalAccess.getRoleKind(grant.tenantId, grant.role)) === 'agent' ? 'agent' : 'client';
    if (!tenantId && token) {
        const legacy = await c.var.services.inspection.resolveAgentViewToken(token);
        if (legacy && legacy.inspectionId === id) { tenantId = legacy.tenantId; shareRole = legacy.role; }
    }
    if (!tenantId) throw Errors.NotFound('Inspection not found');

    const db = getDrizzle(c);
    const insp = await db.select({
        status: inspections.status,
        reportStatus: inspections.reportStatus,
    }).from(inspections)
        .where(and(eq(inspections.id, id), eq(inspections.tenantId, tenantId), isNull(inspections.deletedAt)))
        .get();
    if (!insp) throw Errors.NotFound('Inspection not found');
    if (!isReportPublished(insp.reportStatus)) {
        throw Errors.Forbidden('Report has not been published yet');
    }

    // Each mint is a stored token with a 30-day lifetime, so minting is limited per inspection (after the proof above, so a caller with no proof
    // costs nothing here). A report is shared a handful of times, not hundreds.
    await checkRateLimit(c, 'share-token', id);
    const shareToken = await c.var.services.inspection.generateAgentViewToken(tenantId, id, shareRole);
    const baseUrl = c.env.APP_BASE_URL || `https://${c.req.header('host') ?? ''}`;
    const tenantSlug = c.get('requestedTenantSlug') ?? '';
    const url = `${baseUrl}/report/${tenantSlug}/${id}?view=agent&token=${shareToken}`;
    logger.info('Public share-token minted', { inspectionId: id, tenantId });
    return sendSuccess(c, { token: shareToken, url }); // projection-allow: the share token this request just minted for the caller
});

// The browser CSP report receiver is the other unauthenticated public POST; it is mounted here
// rather than in the composition root, which is size-capped.
app.route('/', cspReportRoutes);

/** Registration order. Drives `PublicShareApi`; a test pins it to what `app` really registered. */
export const publicShareRouteConfigs = [
    shareTokenRoute,
    legacyMounted('/', cspReportRoutes),
] as const;

export type PublicShareApi = ApiOf<typeof publicShareRouteConfigs>;

export default app;
