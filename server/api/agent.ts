import { createRoute, z } from '@hono/zod-openapi';
import { createApiRouter } from '../lib/openapi-router';
import { mounted, type ApiOf } from '../lib/api-schema';
import { capabilitiesForProfile, type RoleKind } from '../lib/people/capabilities';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { requireRole } from '../lib/middleware/rbac';
import { inspections } from '../lib/db/schema/inspection';
import { contacts } from '../lib/db/schema/contact';
import { inspectionPeople, contactRoleProfiles } from '../lib/db/schema';
import { Errors } from '../lib/errors';
import { refuseVisitorOnSpentAllowance } from './inspections/create-support';
import { isAdminRole } from '../lib/auth/roles';
import {
    AgentReportsQuerySchema,
    AgentReportsResponseSchema,
    LeaderboardResponseSchema,
    AgentProfilePatchSchema,
    AgentProfilePatchResponseSchema,
    AgentProfileResponseSchema,
    ConciergeBookSchema,
    ConciergeBookResponseSchema,
    AgentMyRecommendationsResponseSchema,
    AgentReferralRowSchema,
    AgentInspectorRowSchema,
} from '../lib/validations/agent.schema';
import { withMcpMetadata } from "../lib/route-metadata-standards";
import { createApiResponseSchema } from '../lib/validations/shared.schema';
import { withoutCompanyId } from '../lib/response-projection';
import agentPhotoRoutes, { agentPhotoRouteConfigs } from './agent/photo';
import agentNotificationPreferenceRoutes, { agentNotificationPreferenceRouteConfigs } from './agent/notification-preferences';
import { getDrizzle } from '../lib/route-helpers';

/**
 * GET /api/agents/my-reports
 * Agent or admin can view referral reports.
 */
const getReportsRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/my-reports',
    tags: ["agents"],
    summary: "List agent my reports",
    request: {
        query: AgentReportsQuerySchema,
    },
    responses: {
        200: {
            content: {
                'application/json': {
                    schema: AgentReportsResponseSchema,
                },
            },
            description: 'Success',
        },
        401: { description: 'Unauthorized' },
        403: { description: 'Forbidden' },
    },
    security: [{ bearerAuth: [] }],
    operationId: "listAgentMyReports",
    description: "Lists the company's inspections on which a given agent contact is seated in a role that shows in the agent portal, as full inspection rows, with the agentId that was used. agentId is a contact id and defaults to the caller's own user id when omitted. Not paginated or explicitly ordered, and archived inspections are not filtered out. Available to owner and manager roles; the agent role gets 403, because agentId is a contact id and an agent's own data is served by the agent referral routes. Read-only."
}, { scopes: ['agent'], tier: 'extended' }));

/**
 * UC-A-5 — agent's flattened recommendations grouped by safety / recommendation /
 * maintenance. Pulls from referred-and-delivered inspections only; access is
 * scoped via the same agent_tenant_links predicate as listReferrals.
 * (RecommendationRowSchema lives in lib/validations/agent.schema.ts alongside
 * this module's other route-response schemas — file-size ratchet.)
 */
const myRecommendationsRoute = createRoute(withMcpMetadata({
    method: 'get',
    // IA-54 — canonical name is "repair items" (matches the agent page + sidebar).
    path: '/my-repair-items',
    tags: ["agents"],
    summary: 'Defects from referred inspections grouped by category',
    responses: {
        200: {
            content: { 'application/json': { schema: AgentMyRecommendationsResponseSchema } },
            description: 'Success',
        },
        401: { description: 'Unauthorized' },
        403: { description: 'Forbidden' },
    },
    security: [{ bearerAuth: [] }],
    operationId: "listAgentMyRepairItems",
    description: "Repair items (defects from the agent's referred, delivered inspections) grouped by category. GET /my-repair-items, agents domain."
}, { scopes: ['agent'], tier: 'extended' }));

/**
 * GET /api/agents/leaderboard
 * Admin/owner leaderboard based on referral counts.
 */
const getLeaderboardRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/leaderboard',
    middleware: [requireRole('owner', 'manager')] as const,
    tags: ["agents"],
    summary: "Leaderboard agent for current tenant",
    responses: {
        200: {
            content: {
                'application/json': {
                    schema: LeaderboardResponseSchema,
                },
            },
            description: 'Success',
        },
        401: { description: 'Unauthorized' },
        403: { description: 'Forbidden' },
    },
    security: [{ bearerAuth: [] }],
    operationId: "leaderboardAgent",
    description: "Ranks referral sources by how many of the company's inspections each referred, most first, with the contact's name, agency and email and the total. Counts every inspection of the company with a referring contact, with no date window and no status or archive filter; inspections without a referrer are left out. Not paginated. Read-only. Available to owner and manager roles; inspectors and agents get 403."
}, { scopes: ['agent'], tier: 'extended' }));

/**
 * Agent Accounts A2 — POST /api/agent/profile
 * Persists slug + notification preferences for the signed-in agent. Agents are
 * global users (tenant_id IS NULL), so the route does NOT require a tenantId.
 * RBAC narrows to role='agent' only.
 */
const updateProfileRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/profile',
    tags: ["agents"],
    summary: 'Update agent profile (slug + notification prefs)',
    request: {
        body: { content: { 'application/json': { schema: AgentProfilePatchSchema.describe('The profile fields to change; omitted fields are left as they are') } } },
    },
    responses: {
        200: {
            content: { 'application/json': { schema: AgentProfilePatchResponseSchema } },
            description: 'Profile updated',
        },
        400: { description: 'Invalid input' },
        401: { description: 'Unauthorized' },
        403: { description: 'Forbidden — agent role required' },
        409: { description: 'Slug already taken' },
    },
    security: [{ bearerAuth: [] }],
    operationId: "createAgentProfile",
    description: "Update the signed-in agent's own profile: public slug, display name and personal display timezone. Despite the POST verb this is a partial update: only the fields sent are written, and sending none changes nothing. The slug is lower-cased and must be unique among agent accounts (409 when taken). A timezone must be a valid IANA id, and an empty string clears it so each company's timezone applies again. Agent accounts only; it always edits the caller's own account. Idempotent."
}, { scopes: ['agent'], tier: 'extended' }));

/**
 * Spec 3 Task 4b — GET /api/agent/profile
 * Reads the signed-in agent's current slug + notification prefs, seeding the
 * /agent-settings/profile page's loader. Same identity resolution as
 * POST /profile (`c.get('user').sub`) — agents are global users so the route
 * does NOT require a tenantId.
 */
const getProfileRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/profile',
    tags: ["agents"],
    summary: 'Get agent profile (slug + notification prefs)',
    responses: {
        200: {
            content: { 'application/json': { schema: AgentProfileResponseSchema } },
            description: 'Success',
        },
        401: { description: 'Unauthorized' },
        403: { description: 'Forbidden — agent role required' },
        404: { description: 'Agent profile not found' },
    },
    security: [{ bearerAuth: [] }],
    operationId: "getAgentProfile",
    description: "Returns the signed-in agent's own profile: name, email, public slug and personal display timezone (each null when unset). Always reads the caller's own account, never another agent's; 404 if the account is missing. Agent accounts only. Read-only."
}, { scopes: ['agent'], tier: 'extended' }));

/**
 * Agent Accounts A3 — POST /api/agent/concierge-book
 * Agent submits a booking on behalf of a client. The route never trusts the
 * agent_user_id from the body — it uses `c.get('agentUserId')` set by the
 * global JWT middleware so a stolen tenantId can't bypass the agent ↔ tenant
 * link check.
 */
const conciergeBookRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/concierge-book',
    tags: ["agents"],
    summary: 'Agent submits a concierge booking on behalf of a client',
    request: {
        body: { content: { 'application/json': { schema: ConciergeBookSchema.describe('The company, the property, the client and the requested date for the booking') } } },
    },
    responses: {
        200: {
            content: { 'application/json': { schema: ConciergeBookResponseSchema } },
            description: 'Booking created — state machine entered',
        },
        400: { description: 'Invalid input' },
        401: { description: 'Unauthorized' },
        403: { description: 'Forbidden — agent not linked to tenant' },
        404: { description: 'Inspector contact not found' }, 409: { description: 'Company is not taking bookings right now (monthly allowance spent)' },
    },
    security: [{ bearerAuth: [] }],
    operationId: "createAgentConciergeBook",
    description: "Book an inspection on behalf of a client, as a linked agent. Creates an inspection in the requested state with price 0 (or the total of the attached services), a payment status of unpaid, and records the client and the agent against it; any quota the company has on new inspections is consumed. The caller is identified from the session, never from the body, and must be an active linked agent of the named company (403 otherwise). If the company reviews agent bookings, the inspector gets a review email and the status is awaiting_inspector; a named inspector is required unless the agent was invited by one. Otherwise the client is emailed a confirmation link at once and the status is awaiting_client. Not idempotent: each call creates another inspection. Agent accounts only."
}, { scopes: ['agent'], tier: 'extended' }));

/**
 * C-10 ③-C — GET /api/agent/referrals
 * The signed-in agent's referred inspections (across every tenant they're
 * linked to). Thin wrapper over AgentService.listReferrals; agent_tenant_links
 * scoping happens in the service.
 */
const referralsRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/referrals',
    tags: ["agents"],
    summary: 'List referrals for the signed-in agent',
    responses: {
        200: { content: { 'application/json': { schema: createApiResponseSchema(z.array(AgentReferralRowSchema)) } }, description: 'Success' },
        401: { description: 'Unauthorized' },
        403: { description: 'Forbidden' },
    },
    security: [{ bearerAuth: [] }],
    operationId: "listAgentReferrals",
    description: "Lists the signed-in agent's referred inspections across every tenant they have an active agent_tenant_link with, newest first, for the agent-portal dashboard.",
}, { scopes: ['agent'], tier: 'extended' }));

/**
 * C-10 ③-C — GET /api/agent/inspectors
 * Every inspecting team the agent partners with (for the booking-link cards).
 * Thin wrapper over AgentService.listInspectors.
 */
const inspectorsRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/inspectors',
    tags: ["agents"],
    summary: 'List inspectors the agent partners with',
    responses: {
        200: { content: { 'application/json': { schema: createApiResponseSchema(z.array(AgentInspectorRowSchema)) } }, description: 'Success' },
        401: { description: 'Unauthorized' },
        403: { description: 'Forbidden' },
    },
    security: [{ bearerAuth: [] }],
    operationId: "listAgentInspectors",
    description: "Lists every inspecting team the signed-in agent has an active link with, with the public profile slug + slug needed to build shareable booking links for clients.",
}, { scopes: ['agent'], tier: 'extended' }));

const app = createApiRouter();
// Byte-serving lives in its own module (file-size ratchet on this one).
app.route('/', agentPhotoRoutes);
// Per-company notification preferences (§4) — see that module for why the agent cannot share the staff route.
app.route('/', agentNotificationPreferenceRoutes);
app.openapi(getReportsRoute, async (c) => {
    // Move RBAC check inside to fix OpenAPIHono type inference issues with context
    await requireRole('owner', 'manager')(c, async () => {});

    const tenantId = c.get('tenantId');
    const user = c.get('user');
    const userRole = c.get('userRole');
    const { agentId: queryAgentId } = c.req.valid('query');
    const db = getDrizzle(c);

    // Owners and managers (the only roles admitted above) may pass ?agentId=
    // (a contact id) to view any agent's reports; without it the caller's own
    // user id is used.
    const mayChooseAgent = isAdminRole(userRole);
    const agentId = mayChooseAgent ? (queryAgentId ?? user.sub) : user.sub;

    // Task 9 (two-layer role model) — visibility is the showsInAgentPortal
    // CAPABILITY, not the buyer_agent key: a listing agent's seat shows
    // here too, and a seat whose role withdrew the bit does not. Resolve
    // seat rows with their role kind + overrides, filter on the resolved
    // capability (SQL cannot call the pure resolver), then fetch the
    // flat inspection rows unchanged.
    const seatRows = await db
        .select({
            inspectionId: inspectionPeople.inspectionId,
            kind: contactRoleProfiles.kind,
            capabilityOverrides: contactRoleProfiles.capabilityOverrides,
        })
        .from(inspectionPeople)
        .innerJoin(contactRoleProfiles, and(
            eq(contactRoleProfiles.id, inspectionPeople.roleProfileId),
            eq(contactRoleProfiles.tenantId, tenantId),
            eq(contactRoleProfiles.active, true),
        ))
        .where(and(
            eq(inspectionPeople.tenantId, tenantId),
            eq(inspectionPeople.contactId, agentId),
        ));
    const inspectionIds = [...new Set(
        seatRows
            .filter((r) => capabilitiesForProfile(r.kind as RoleKind, r.capabilityOverrides).showsInAgentPortal)
            .map((r) => r.inspectionId),
    )];

    const rows = inspectionIds.length === 0 ? [] : await db
        .select()
        .from(inspections)
        .where(and(eq(inspections.tenantId, tenantId), inArray(inspections.id, inspectionIds), isNull(inspections.deletedAt)));

    return c.json({
        success: true,
        data: { agentId, reports: rows.map(withoutCompanyId) }
    }, 200);
});
app.openapi(myRecommendationsRoute, async (c) => {
    await requireRole('agent')(c, async () => {});
    const user = c.get('user');
    const groups = await c.var.services.agent.listRecommendationsForAgent(user.sub);
    return c.json({ success: true, data: groups }, 200);
});
app.openapi(getLeaderboardRoute, async (c) => {
    const tenantId = c.get('tenantId');
    const db = getDrizzle(c);

    // Task 9 (two-layer role model) — attribution reads the explicit
    // referred_by_contact_id column, not the buyer_agent seat. The old
    // inference credited a stranger when a past client referred the job;
    // the cutover is numerically identical because the column was
    // backfilled from exactly the old join.
    const rows = await db
        .select({
            agentId: inspections.referredByContactId,
            name:    contacts.name,
            agency:  contacts.agency,
            email:   contacts.email,
            total:   sql<number>`count(*)`,
        })
        .from(inspections)
        .leftJoin(contacts, and(
            eq(contacts.id, inspections.referredByContactId),
            eq(contacts.tenantId, inspections.tenantId),
        ))
        .where(and(eq(inspections.tenantId, tenantId), isNull(inspections.deletedAt)))
        .groupBy(inspections.referredByContactId, contacts.name, contacts.agency, contacts.email)
        .orderBy(sql`count(*) DESC`);

    const leaderboard = rows.filter((r) => r.agentId !== null); // un-referred inspections have no agent

    return c.json({
        success: true,
        data: { leaderboard }
    }, 200);
});
app.openapi(updateProfileRoute, async (c) => {
    await requireRole('agent')(c, async () => {});
    const user = c.get('user');
    if (!user?.sub) throw Errors.Unauthorized();

    const body = c.req.valid('json');
    const patch: Parameters<typeof c.var.services.agent.updateProfile>[1] = {};
    if (body.slug !== undefined)             patch.slug             = body.slug;
    if (body.name !== undefined)             patch.name             = body.name;
    if (body.timezone !== undefined)         patch.timezone         = body.timezone;

    await c.var.services.agent.updateProfile(user.sub, patch);
    return c.json({ success: true as const, data: { ok: true as const } }, 200);
});
app.openapi(getProfileRoute, async (c) => {
    await requireRole('agent')(c, async () => {});
    const user = c.get('user');
    if (!user?.sub) throw Errors.Unauthorized();

    const data = await c.var.services.agent.getProfile(user.sub);
    return c.json({ success: true as const, data }, 200);
});
app.openapi(conciergeBookRoute, async (c) => {
    await requireRole('agent')(c, async () => {});
    const agentUserId = c.get('agentUserId');
    if (!agentUserId) throw Errors.Unauthorized('Agent identity missing from token');

    const body = c.req.valid('json');
    // Optional fields are spread conditionally: exactOptionalPropertyTypes
    // rejects an explicit `undefined` for an omitted one.
    const { inspectorUserId, inspectorContactId, services, clientPhone, ...rest } = body;
    const result = await c.var.services.concierge.createBooking({
        ...rest,
        agentUserId,
        ...(inspectorUserId ? { inspectorUserId } : {}),
        ...(inspectorContactId ? { inspectorContactId } : {}),
        ...(services?.length ? { services } : {}),
        ...(clientPhone ? { clientPhone } : {}),
    }).catch((err: unknown) => refuseVisitorOnSpentAllowance(c, rest.tenantId, err)); // the service has verified the link before it consumes quota
    return c.json({ success: true as const, data: result }, 200);
});
app.openapi(referralsRoute, async (c) => {
    await requireRole('agent')(c, async () => {});
    const user = c.get('user');
    const data = await c.var.services.agent.listReferrals(user.sub, { limit: 100 });
    return c.json({ success: true as const, data: data.map(withoutCompanyId) }, 200);
});
app.openapi(inspectorsRoute, async (c) => {
    await requireRole('agent')(c, async () => {});
    const user = c.get('user');
    const data = await c.var.services.agent.listInspectors(user.sub); // each row names its company id: it is the selector a booking sends back
    return c.json({ success: true as const, data }, 200);
});

export const agentRouteParts = [mounted('/', agentPhotoRoutes, agentPhotoRouteConfigs), mounted('/', agentNotificationPreferenceRoutes, agentNotificationPreferenceRouteConfigs), getReportsRoute, myRecommendationsRoute, getLeaderboardRoute, updateProfileRoute, getProfileRoute, conciergeBookRoute, referralsRoute, inspectorsRoute] as const;
export type AgentApi = ApiOf<typeof agentRouteParts>;

export default app;
