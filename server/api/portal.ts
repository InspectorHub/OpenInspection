/**
 * Unified client portal — public API routes (no-password magic-link auth).
 *
 * All routes live under `/api/portal/:tenant`. Tenant is resolved from the
 * `:tenant` path slug by the `tenantRouter` middleware (the `/api/portal/`
 * prefix is whitelisted in resolve-by-path-param.ts), NOT from the host —
 * host→tenant resolution was retired (silo-deconvergence). Handlers read the
 * resolved tenant via `c.get('tenantId') || c.get('resolvedTenantId')` and
 * 404 when neither is set (unknown slug).
 *
 * Auth model:
 *   - request-link / redeem are UNAUTHENTICATED entry points.
 *   - me / inspections/* are gated by a `__Host-portal_session` cookie carrying
 *     ONLY a verified email (tenant-independent — email ownership is global).
 *     Cross-tenant isolation holds because every data query is tenant-scoped to
 *     the path's tenantId (see PortalService).
 *
 * Mirrors the conventions of server/api/repair-builder.ts (OpenAPIHono +
 * createRoute + withMcpMetadata + Zod `.describe()` on every field).
 */
import type { Context } from 'hono';
import { deleteCookie, setCookie } from 'hono/cookie';
import { createApiRouter } from '../lib/openapi-router';
import { requestLinkRoute, redeemRoute, exchangeRoute, logoutRoute, meRoute, overviewRoute, observeRoute } from './portal-routes';
import { signMagicLink, verifyMagicLink, signPortalSession, MAGIC_LINK_TTL_SECONDS } from '../lib/portal-session';
import { claimMagicLinkOnce } from '../lib/portal-link-once';
import { portalSessionGuard } from '../lib/middleware/portal-session-guard';
import { resolvePortalAccess } from '../lib/public-access';
import { getBaseUrl } from '../lib/url';
import { logger } from '../lib/logger';
import { signJwt } from '../lib/jwt-keyring';
import { findGlobalAgentByEmail } from '../services/agent/account';
import type { HonoConfig } from '../types/hono';
import { checkRateLimit } from '../lib/rate-limit';
import { authCookieOptions, AUTH_COOKIE_NAME, portalSessionCookieOptions, PORTAL_SESSION_COOKIE_NAME } from '../lib/auth-helpers';


/** Resolves the path-derived tenantId, or null when the slug is unknown. */
function resolveTenantId(c: Context<HonoConfig>): string | null {
    return c.get('tenantId') || c.get('resolvedTenantId') || null;
}


// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

const portalRouter = createApiRouter();

// Session gate covers only the data routes (NOT request-link / redeem / exchange).
portalRouter.use('/:tenant/me', portalSessionGuard);
portalRouter.use('/:tenant/inspections/*', portalSessionGuard);

// IMPORTANT: capture the fluent `.openapi()` chain into the exported binding so
// `typeof portalRoutes` carries every registered route into PortalApi. Assigning
// the bare router (and applying `.openapi()` as discarded statements) would type
// the client surface as `unknown` — mirror repair-builder.ts here.
const portalRoutes = portalRouter
    .openapi(requestLinkRoute, async (c) => {
        const tenantId = resolveTenantId(c);
        if (!tenantId) return c.json({ error: 'Tenant not found' }, 404);
        // An unauthenticated door that sends an email: limited per caller before it looks anything up.
        await checkRateLimit(c, 'portal-request-link');

        const { email, destination } = c.req.valid('json');

        // Look up whether this email has ANY live client/co_client grant in this
        // tenant. Same DB the PortalService reads (mocked to the test DB in unit
        // tests). Reuse listRecipientInspections to avoid duplicating the query.
        let known = false;
        try {
            const inspections = await c.var.services.portal.listRecipientInspections(tenantId, email);
            known = inspections.length > 0;
        } catch (err) {
            logger.error('[portal] request-link lookup failed', {}, err instanceof Error ? err : undefined);
        }

        if (known) {
            // Do NOT await the send inside the request: awaiting only on the
            // known path makes known emails respond measurably slower than
            // unknown ones, which is a timing enumeration oracle. Defer the work
            // to `waitUntil` so the response returns immediately in all cases.
            const sendPromise = (async () => {
                try {
                    const token = await signMagicLink(c.env.JWT_SECRET, email);
                    const baseUrl = getBaseUrl(c).replace(/\/$/, '');
                    const slug = c.get('requestedTenantSlug') || '';
                    const to = destination === 'notifications' ? '&to=notifications' : '';
                    const link = `${baseUrl}/portal/${slug}/auth?link=${encodeURIComponent(token)}${to}`;
                    // The route mints the link; the email service renders the
                    // email. Built here, this was the one account-access mail
                    // with no tenant branding, no class and no editable copy.
                    await c.var.services.email.sendClientPortalLogin(email, link);
                } catch (err) {
                    // Swallow send failures — never leak whether the email was known.
                    logger.error('[portal] magic-link send failed', {}, err instanceof Error ? err : undefined);
                }
            })();
            // `c.executionCtx` is the Hono Worker execution context (see di.ts).
            // Its getter THROWS when no execution context is present (e.g. unit
            // tests), so probe it defensively rather than via a truthiness check.
            // Only `waitUntil` is used; typed structurally so Hono's
            // `c.executionCtx` (whose ExecutionContext type lags
            // @cloudflare/workers-types) assigns without a version-skew error.
            let execCtx: Pick<ExecutionContext, 'waitUntil'> | undefined;
            try {
                execCtx = c.executionCtx;
            } catch {
                execCtx = undefined;
            }
            if (execCtx) execCtx.waitUntil(sendPromise);
            else await sendPromise;
        }

        // Identical response in all cases — timing-identical (send deferred to
        // waitUntil) AND payload-identical, so there is no enumeration oracle.
        return c.json({ data: { sent: true } }, 200);
    })
    .openapi(redeemRoute, async (c) => {
        // Counted per caller before the token is even read: a sign-in link is a bearer secret and this door is anonymous.
        await checkRateLimit(c, 'portal-redeem');
        const { link } = c.req.valid('query');
        const verified = await verifyMagicLink(c.env.JWT_SECRET, link);
        // A link that verifies is still refused the second time: it signs in once.
        if (!verified || !await claimMagicLinkOnce(c.env.TENANT_CACHE, link, MAGIC_LINK_TTL_SECONDS)) {
            return c.json({ error: 'Invalid or expired link' }, 401);
        }

        // Prefer a client session when this email holds a live CLIENT-KIND grant
        // in this tenant, even if it ALSO has a global agent account — else a
        // dual-identity recipient could never reach their client report (#258
        // review #9). hasLiveClientGrant is kind='client' specific, NOT
        // listRecipientInspections (capability-based → also matches agent grants
        // via the Spec 3 self-retrieve flip). Agent-role report tokens still can't
        // unlock the client hub — that guard lives in exchangeRoute (role-based).
        const tenantId = resolveTenantId(c);
        let hasClientAccess = false;
        if (tenantId) {
            try {
                hasClientAccess = await c.var.services.portal.hasLiveClientGrant(tenantId, verified.email);
            } catch (err) {
                logger.error('[portal] redeem client-access lookup failed', {}, err instanceof Error ? err : undefined);
            }
        }

        // SECURITY: an agent-only email (no client access) mints an AGENT JWT
        // (mirrors server/api/agent/login.ts — no tenantId) and NEVER the client
        // __Host-portal_session cookie. Global agents (findGlobalAgentByEmail) are
        // a SEPARATE identity plane from tenant-scoped client/co_client contacts.
        const agent = hasClientAccess ? null : await findGlobalAgentByEmail(c.env.DB, verified.email);
        if (agent) {
            const keyring = await c.var.keyringPromise!;
            const now = Math.floor(Date.now() / 1000);
            const token = await signJwt({
                sub: agent.id,
                role: 'agent',
                'custom:userRole': 'agent',
                email: agent.email,
                iat: now,
                exp: now + 60 * 60 * 24,
            }, keyring);

            setCookie(c, AUTH_COOKIE_NAME, token, authCookieOptions());

            // Tenant-less global agent identity — same reasoning as the agent
            // login/magic-login redeem handlers: no tenant-scoped audit_logs
            // row (auditLogs.tenantId is a NOT NULL FK), structured logging only.
            logger.info('agent.find_my_report.redeemed', { userId: agent.id });

            return c.json({ data: { email: agent.email, agent: true as const } }, 200);
        }

        const sess = await signPortalSession(c.env.JWT_SECRET, verified.email);
        setCookie(c, PORTAL_SESSION_COOKIE_NAME, sess, portalSessionCookieOptions());
        return c.json({ data: { email: verified.email } }, 200);
    })
    .openapi(exchangeRoute, async (c) => {
        const tenantId = resolveTenantId(c);
        if (!tenantId) return c.json({ error: 'Tenant not found' }, 404);

        const { token, inspectionId } = c.req.valid('query');
        const grant = await resolvePortalAccess(c.var.services.portalAccess, token, inspectionId);
        if (!grant) return c.json({ error: 'Invalid or expired token' }, 401);

        // SECURITY: the token row must point at THIS tenant and its role KEY must
        // currently grant selfRetrieveReport (client/co_client AND agent by
        // default). Deleted/renamed keys resolve to an empty set — never fails open.
        const selfRetrieveKeys = await c.var.services.people.roleKeysWithCapability(tenantId, 'selfRetrieveReport');
        if (grant.tenantId !== tenantId || !selfRetrieveKeys.includes(grant.role)) {
            return c.json({ error: 'Forbidden' }, 403);
        }

        // SECURITY: an agent's report token must NEVER mint the client session.
        // Resolve the ISSUING tenant's role kind (grant.tenantId, not the path
        // tenant) — agent-kind gets `agent: true` + no Set-Cookie instead.
        const kind = await c.var.services.people.kindForKey(grant.tenantId, grant.role);
        if (kind === 'agent') {
            return c.json({ data: { email: grant.recipientEmail, agent: true } }, 200); // projection-allow: the recipient email of the caller's own grant
        }

        const sess = await signPortalSession(c.env.JWT_SECRET, grant.recipientEmail);
        setCookie(c, PORTAL_SESSION_COOKIE_NAME, sess, portalSessionCookieOptions());
        return c.json({ data: { email: grant.recipientEmail } }, 200); // projection-allow: the recipient email of the caller's own grant
    })
    .openapi(logoutRoute, async (c) => {
        // Tenant-agnostic + idempotent: clearing the cookie works regardless of
        // whether a session or a resolvable slug exists, so we do NOT gate on
        // resolveTenantId here. CLAUDE.md: deleteCookie on a `__Host-` cookie MUST
        // pass { path: '/', secure: true } or it throws at runtime.
        deleteCookie(c, PORTAL_SESSION_COOKIE_NAME, { path: '/', secure: true });
        return c.json({ data: { ok: true } }, 200);
    })
    .openapi(meRoute, async (c) => {
        const tenantId = resolveTenantId(c);
        if (!tenantId) return c.json({ error: 'Tenant not found' }, 404);
        const email = c.get('portalEmail') as string;

        const inspections = await c.var.services.portal.listRecipientInspections(tenantId, email);
        return c.json({ data: { email, inspections } }, 200); // projection-allow: listRecipientInspections returns the typed RecipientInspection list the portal picker states
    })
    .openapi(overviewRoute, async (c) => {
        const tenantId = resolveTenantId(c);
        if (!tenantId) return c.json({ error: 'Tenant not found' }, 404);
        const email = c.get('portalEmail') as string;
        const { inspectionId } = c.req.valid('param');

        // Membership check: the inspection must be in the recipient's accessible set.
        const accessible = await c.var.services.portal.listRecipientInspections(tenantId, email);
        if (!accessible.some((i) => i.inspectionId === inspectionId)) {
            return c.json({ error: 'Not accessible' }, 403);
        }

        // Resolve the recipient's STABLE per-inspection token so the Hub can build
        // section deep-links even for magic-link sessions (which carry no ?token).
        // issueToken is idempotent get-or-create; the membership check above already
        // guarantees a grant exists, so this returns that grant's token — no new row.
        let token = '';
        try {
            token = await c.var.services.portalAccess.issueToken({ tenantId, inspectionId, recipientEmail: email });
        } catch (err) {
            logger.error('[portal] overview token issue failed', {}, err instanceof Error ? err : undefined);
        }

        // Resolve THIS recipient's OWN agreement signer token (email-matched) so
        // the inline Agreement section can mount. SECURITY: getSignerLinkByEmail
        // matches on the verified session email and NEVER returns a different
        // signer's token. Best-effort (null on failure / non-signer recipient).
        let signerToken: string | null = null;
        try {
            signerToken = await c.var.services.agreement.getSignerLinkByEmail(tenantId, inspectionId, email);
        } catch (err) {
            logger.error('[portal] overview signer token resolve failed', {}, err instanceof Error ? err : undefined);
        }

        const overview = await c.var.services.portal.hubOverview(tenantId, inspectionId);
        if (!overview) return c.json({ error: 'Inspection not found' }, 404);
        return c.json({ data: { ...overview, token, signerToken } }, 200); // projection-allow: hubOverview builds the typed HubOverview the portal page states; token and signerToken are the reader's own
    })
    .openapi(observeRoute, async (c) => {
        const tenantId = resolveTenantId(c);
        if (!tenantId) return c.json({ error: 'Tenant not found' }, 404);
        const email = c.get('portalEmail') as string;
        const { inspectionId } = c.req.valid('param');

        // Membership check (EXACTLY as overview): the inspection must be in the
        // recipient's accessible set before any observe data is returned.
        const accessible = await c.var.services.portal.listRecipientInspections(tenantId, email);
        if (!accessible.some((i) => i.inspectionId === inspectionId)) {
            return c.json({ error: 'Not accessible' }, 403);
        }

        // Tenant + inspection scoped server-side; the portal session is the only gate.
        const observe = await c.var.services.portal.observeProgress(tenantId, inspectionId);
        if (!observe) return c.json({ error: 'Inspection not found' }, 404);
        return c.json({ data: observe }, 200); // projection-allow: observeProgress builds the typed progress view the portal page states
    });

export type PortalApi = typeof portalRoutes;

export default portalRoutes;
