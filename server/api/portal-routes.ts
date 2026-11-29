// Unified client portal — route definitions (OpenAPI route objects only).
// Extracted verbatim from ./portal (this file sits on the size ratchet).
// Handlers stay in ./portal; the router there imports these definitions.
// Behavior-preserving: bodies are byte-identical moves.

import { createRoute, z } from '@hono/zod-openapi';
import { withMcpMetadata } from '../lib/route-metadata-standards';
import {
    RecipientInspectionSchema, HubOverviewResponseSchema, ObserveSchema,
} from '../lib/validations/portal.schema';

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

const TenantParam = z.object({
    tenant: z.string().describe('Tenant slug (resolves the tenant from the URL path).'),
});

const RequestLinkBody = z.object({
    email: z.string().email().describe('Recipient email address requesting a portal magic-link.'),
    // An ENUM, deliberately, not a path or a URL. The value is echoed into a
    // link inside an outbound email, so anything free-form here would be an
    // open redirect with a delivery mechanism attached. Two named destinations
    // cost nothing and cannot be pointed anywhere.
    destination: z.enum(['portal', 'notifications']).optional().describe(
        'Where the magic-link should land. `portal` (default) = the inspections list; ' +
        '`notifications` = the notification settings page, for a reader arriving from ' +
        'the privacy policy or terms.',
    ),
});

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

export const requestLinkRoute = createRoute(withMcpMetadata({
    method:  'post',
    path:    '/{tenant}/request-link',
    tags:    ['public'],
    summary: 'Request a portal magic-link by email',
    request: {
        params: TenantParam,
        body: {
            content: { 'application/json': { schema: RequestLinkBody } },
        },
    },
    responses: {
        200: {
            content: { 'application/json': { schema: z.object({ data: z.object({ sent: z.boolean().describe('Always true — response is identical (payload AND timing) whether or not the email is known; the magic-link send is deferred to waitUntil.') }) }) } },
            description: 'Magic-link request accepted (no email enumeration).',
        },
        404: { description: 'Tenant slug not found' },
    },
    operationId: 'portalRequestLink',
    description:
        'Requests a no-password magic-link for the unified client portal. ALWAYS returns ' +
        '200 with { sent: true } regardless of whether the email has any access grant, to ' +
        'prevent account enumeration. When the email owns a live client/co_client access ' +
        'token in this tenant, an email containing a signed magic-link is sent.',
}, { scopes: [], tier: 'extended' }));

export const redeemRoute = createRoute(withMcpMetadata({
    method:  'get',
    path:    '/{tenant}/redeem',
    tags:    ['public'],
    summary: 'Validate a portal magic-link token',
    request: {
        params: TenantParam,
        query: z.object({
            link: z.string().describe('Signed magic-link token to validate.'),
        }),
    },
    responses: {
        200: {
            content: { 'application/json': { schema: z.object({ data: z.object({
                email: z.string().describe('Verified email carried by the magic-link.'),
                agent: z.boolean().optional().describe('True when the email resolves to a global agent account — the caller MUST NOT treat this as a client-portal session; NO __Host-portal_session cookie was set.'),
            }) }) } },
            description: 'Magic-link is valid; returns the verified email.',
        },
        401: { description: 'Magic-link missing, expired, or invalid' },
    },
    operationId: 'portalRedeemLink',
    description:
        'Validates a portal magic-link token (typ=ml). When the verified email resolves to a ' +
        'global agent account (findGlobalAgentByEmail), mints an agent session ' +
        '(__Host-inspector_token, no tenantId) instead and returns { email, agent: true } — the ' +
        'client __Host-portal_session cookie is NEVER set for an agent. Otherwise (client/' +
        'co_client) it sets the __Host-portal_session cookie (httpOnly/secure/SameSite=Lax) ' +
        'carrying the verified email and returns that email so the frontend can render. ' +
        'Bad/expired token → 401.',
}, { scopes: [], tier: 'extended' }));

export const exchangeRoute = createRoute(withMcpMetadata({
    method:  'get',
    path:    '/{tenant}/exchange',
    tags:    ['public'],
    summary: 'Upgrade a per-inspection access token into a portal session',
    request: {
        params: TenantParam,
        query: z.object({
            token:        z.string().describe('Per-inspection client/co_client access token from an email CTA link.'),
            inspectionId: z.string().describe('Inspection identifier the access token is expected to grant.'),
        }),
    },
    responses: {
        200: {
            content: { 'application/json': { schema: z.object({ data: z.object({ email: z.string().describe('Recipient email carried by the access token; also written into the session cookie for client/co_client tokens.'), agent: z.boolean().optional().describe('True when the token resolved to an agent-kind role — agent tokens NEVER receive a session cookie.') }) }) } },
            description: 'Token valid for this tenant + inspection. Client/co_client: session cookie set, `agent` omitted. Agent-kind: NO cookie, `agent: true` returned so the caller routes to a report-only view.',
        },
        401: { description: 'Access token missing, invalid, expired, revoked, or not for this inspection' },
        403: { description: 'Token resolves to a different tenant, or to a role with neither self-retrieve nor agent capability' },
        404: { description: 'Tenant slug not found' },
    },
    operationId: 'portalExchangeToken',
    description: 'Exchanges a persistent per-(recipient, inspection) access token (the same family used by the public report links) for a __Host-portal_session cookie, so a client arriving from an email CTA lands in the portal already authenticated. Asserts the resolved grant tenant matches the path tenant AND the role currently grants selfRetrieveReport (client/co_client by default, and agent). SECURITY: an agent-kind role NEVER receives the session cookie — it gets `agent: true` and no Set-Cookie, so its report token can never unlock the client hub.',
}, { scopes: [], tier: 'extended' }));

export const logoutRoute = createRoute(withMcpMetadata({
    method:  'post',
    path:    '/{tenant}/logout',
    tags:    ['public'],
    summary: 'Sign out of the client portal',
    request: {
        params: TenantParam,
    },
    responses: {
        200: {
            content: { 'application/json': { schema: z.object({ data: z.object({ ok: z.boolean().describe('Always true — the session cookie was cleared (idempotent).') }) }) } },
            description: 'Session cookie cleared.',
        },
    },
    operationId: 'portalLogout',
    description:
        'Signs the recipient out of the unified client portal by clearing the ' +
        '__Host-portal_session cookie. Idempotent and tenant-agnostic — clearing the cookie ' +
        'works regardless of whether a session exists or the slug resolves, so it is NOT ' +
        'behind the session middleware and always returns 200 { ok: true }.',
}, { scopes: [], tier: 'extended' }));

export const meRoute = createRoute(withMcpMetadata({
    method:  'get',
    path:    '/{tenant}/me',
    tags:    ['public'],
    summary: 'List the signed-in recipient\'s inspections',
    request: {
        params: TenantParam,
    },
    responses: {
        200: {
            content: { 'application/json': { schema: z.object({ data: z.object({
                email:       z.string().describe('Verified session email.'),
                inspections: z.array(RecipientInspectionSchema).describe('Inspections this recipient can access in this tenant.'),
            }) }) } },
            description: 'The session email plus its accessible inspections.',
        },
        401: { description: 'No valid portal session cookie' },
        404: { description: 'Tenant slug not found' },
    },
    operationId: 'portalMe',
    description:
        'Returns the session email plus every inspection the recipient can access in this ' +
        'tenant via a live client/co_client access token. Gated by the __Host-portal_session ' +
        'cookie; tenant is resolved from the path slug.',
}, { scopes: [], tier: 'extended' }));

export const overviewRoute = createRoute(withMcpMetadata({
    method:  'get',
    path:    '/{tenant}/inspections/{inspectionId}/overview',
    tags:    ['public'],
    summary: 'Status overview for one accessible inspection',
    request: {
        params: TenantParam.extend({
            inspectionId: z.string().describe('Inspection identifier to fetch the overview for.'),
        }),
    },
    responses: {
        200: {
            content: { 'application/json': { schema: z.object({ data: HubOverviewResponseSchema }) } },
            description: 'Six-dimension status snapshot for the inspection.',
        },
        401: { description: 'No valid portal session cookie' },
        403: { description: 'Inspection is not accessible to this recipient' },
        404: { description: 'Tenant slug or inspection not found' },
    },
    operationId: 'portalInspectionOverview',
    description:
        'Returns a six-dimension status snapshot (status / agreement / payment / report / ' +
        'progress / unread messages) for one inspection. Asserts the inspection is in the ' +
        'recipient\'s accessible set for this tenant+email before returning data (403 otherwise).',
}, { scopes: [], tier: 'extended' }));

export const observeRoute = createRoute(withMcpMetadata({
    method:  'get',
    path:    '/{tenant}/inspections/{inspectionId}/observe',
    tags:    ['public'],
    summary: 'Per-section observe progress for an accessible inspection',
    request: {
        params: TenantParam.extend({
            inspectionId: z.string().describe('Inspection identifier to fetch observe progress for.'),
        }),
    },
    responses: {
        200: {
            content: { 'application/json': { schema: z.object({ data: ObserveSchema }) } },
            description: 'Per-section progress for the inspection.',
        },
        401: { description: 'No valid portal session cookie' },
        403: { description: 'Inspection is not accessible to this recipient' },
        404: { description: 'Tenant slug or inspection not found' },
    },
    operationId: 'portalInspectionObserve',
    description:
        'Returns per-section observation progress (section name + total/completed items, plus ' +
        'address / date / inspector / status) for one inspection. Authenticated by the portal ' +
        'session. Asserts the inspection is in the ' +
        "recipient's accessible set for this tenant+email before returning data (403 otherwise). " +
        'Mirrors the overview endpoint so the Hub Progress section reads progress via the ' +
        'membership-checked portal session.',
}, { scopes: [], tier: 'extended' }));
