/**
 * Admin settings — communication config (sender email / reply-to).
 *
 * Split from admin-settings.ts to keep that file under the file-size cap.
 * Registered onto the router the assembly passes in, so registration
 * order (and therefore the typed client) is unchanged.
 */
import type { OpenAPIHono } from '@hono/zod-openapi';
import type { HonoConfig } from '../../types/hono';
import { createRoute, z } from '@hono/zod-openapi';
import { requireRole } from '../../lib/middleware/rbac';
import { getBaseUrl } from '../../lib/url';
import { Errors } from '../../lib/errors';
import { withMcpMetadata } from '../../lib/route-metadata-standards';
import { CommunicationPatchSchema } from '../../lib/validations/admin.schema';
import { createApiResponseSchema } from '../../lib/validations/shared.schema';
import { userHasCalendarConnection, getCalendarConnection } from '../../lib/calendar/connection';

/* ---- C-10 ③-D (B-4 / A-7) — Communication config (sender email / reply-to) ---- */
const CommunicationResponseSchema = z.object({
    senderEmail:             z.string().nullable().describe('From: address for tenant transactional email.'),
    replyTo:                 z.string().nullable().describe('Reply-To: header for tenant transactional email.'),
    emailMode:               z.enum(['platform', 'own']).describe('platform = shared Resend; own = tenant Resend.'),
    senderDisplayName:       z.string().nullable().describe('From: display name (override; falls back to companyName).'),
    companyName:                z.string().nullable().describe('Canonical company name (from workspace branding).'),
    legalName:                  z.string().describe('Registered legal entity, already resolved (falls back to companyName). Prefills the SMS compliance wizard.'),
    pointOfContact:          z.enum(['inspector', 'company']).describe('Who client-facing emails come from.'),
    resendConfigured:        z.boolean().describe('Whether a Resend API key is configured (env or tenant secret).'),
    templates:               z.array(z.object({
        id:      z.string().describe('Template id.'),
        name:    z.string().describe('Template name.'),
        trigger: z.string().describe('Automation trigger the template fires on.'),
        active:  z.boolean().describe('Whether the template is active.'),
    })).describe('Email templates (empty until template management ships).'),
    icsUrl:                  z.string().nullable().describe('Calendar subscription (ICS) URL, when a token exists.'),
    googleCalendarConnected: z.boolean().describe('Whether the current user has a calendar_connections row.'),
    googleCalendarCapability: z.enum(['availability_read', 'events_read_write']).nullable()
        .describe('Granted capability for the connected calendar, or null when disconnected.'),
    googleOAuthConfigured: z.boolean().describe('Whether Google OAuth client credentials exist (Worker env or tenant secrets).'),
    googleOAuthMode:       z.enum(['platform', 'own']).describe('platform = shared Worker OAuth app; own = tenant Google OAuth app.'),
});
// `CommunicationPatchSchema` moved to lib/validations/admin/settings.ts for the
// same reason as TenantConfigPatchSchema above.

/** Shared (testable) rule: reply-to is mandatory when emails come from the company,
 *  otherwise replies would fall back to a possibly-unmonitored From address. */
export function validateCommunicationPatch(
  body: { pointOfContact: 'inspector' | 'company'; replyTo: string | null },
): { ok: true } | { ok: false; error: string } {
  if (body.pointOfContact === 'company' && !(body.replyTo ?? '').trim()) {
    return { ok: false, error: 'Reply-to is required when the Point of Contact is your company.' };
  }
  return { ok: true };
}

const getCommunicationRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/communication',
    tags: ['admin'],
    summary: 'Get tenant communication settings',
    middleware: [requireRole('owner', 'manager')] as const,
    responses: {
        200: { content: { 'application/json': { schema: createApiResponseSchema(CommunicationResponseSchema) } }, description: 'Communication config' },
        401: { description: 'Unauthorized' }, 403: { description: 'Forbidden' },
    },
    security: [{ bearerAuth: [] }],
    operationId: 'getCommunicationConfig',
    description: 'Returns the tenant transactional-email identity (sender + reply-to) plus delivery/integration status flags (Resend configured, ICS URL, Google Calendar connected) for the Settings → Communication page.',
}, { scopes: ['admin'], tier: 'extended' }));

const patchCommunicationRoute = createRoute(withMcpMetadata({
    method: 'patch',
    path: '/communication',
    tags: ['admin'],
    summary: 'Update tenant communication settings',
    middleware: [requireRole('owner', 'manager')] as const,
    request: { body: { content: { 'application/json': { schema: CommunicationPatchSchema } } } },
    responses: {
        200: { content: { 'application/json': { schema: createApiResponseSchema(z.object({ ok: z.literal(true) })) } }, description: 'Saved' },
        401: { description: 'Unauthorized' }, 403: { description: 'Forbidden' },
    },
    security: [{ bearerAuth: [] }],
    operationId: 'updateCommunicationConfig',
    description: 'Persists the tenant From: (senderEmail) and Reply-To: (replyTo) addresses — fixes the B-4/A-7 "Reply-To unsaveable" bug. Either value may be null to clear it.',
}, { scopes: ['admin'], tier: 'extended' }));

export const adminSettingsCommunicationRouteConfigs = [
    getCommunicationRoute,
    patchCommunicationRoute,
] as const;

/** Register these routes onto `router`. */
export function registerAdminSettingsCommunicationRoutes(router: OpenAPIHono<HonoConfig>): void {
router.openapi(getCommunicationRoute, async (c) => {
    const tenantId = c.get('tenantId');
    const user = c.get('user');
    const cfg = await c.var.services.branding.getBranding(tenantId, { companyName: '', primaryColor: '', supportEmail: '' }) as Record<string, unknown>;
    // Resend is "configured" if a key is in env OR stored in tenant secrets.
    // C-15: reads the CANONICAL `secrets_enc` store (ENV-name keys).
    let resendConfigured = !!c.env.RESEND_API_KEY;
    if (!resendConfigured) {
        try {
            const { loadTenantSecrets } = await import('../../lib/secrets-cache');
            const dec = (await loadTenantSecrets(
                c.env.DB, c.env.TENANT_CACHE, tenantId, c.env.JWT_SECRET,
                c.env.JWT_SECRET_PREVIOUS,
            ).catch(() => null)) ?? ({} as Record<string, string | undefined>);
            resendConfigured = !!dec.RESEND_API_KEY;
        } catch { /* no decryptable secrets — leave false */ }
    }
    const icsToken = cfg.icsToken as string | null | undefined;
    // Any provider: these fields report whether THIS user has a calendar
    // connected at all. `googleOAuthConfigured` below is the one that is
    // genuinely Google-specific — it gates the Google button.
    const googleCalendarConnected = user?.sub
        ? await userHasCalendarConnection(c.env.DB, tenantId, user.sub)
        : false;
    const calendarRow = user?.sub && googleCalendarConnected
        ? await getCalendarConnection(c.env.DB, tenantId, user.sub)
        : null;
    const integrationCfg = await c.var.services.branding.getIntegrationConfig(tenantId);
    const googleOAuthMode: 'platform' | 'own' = integrationCfg.googleOAuthMode === 'own' ? 'own' : 'platform';
    const { isGoogleOAuthConfigured } = await import('../../lib/calendar/resolve-google-oauth');
    const googleOAuthConfigured = await isGoogleOAuthConfigured(c.env, tenantId);
    return c.json({
        success: true as const,
        data: {
            senderEmail: (cfg.senderEmail as string | null) ?? null,
            replyTo: (cfg.replyTo as string | null) ?? null,
            emailMode: (cfg.emailMode as 'platform' | 'own') ?? 'platform',
            senderDisplayName: (cfg.senderDisplayName as string | null) ?? null,
            companyName: (cfg.companyName as string | null) ?? null,
            legalName: (await c.var.services.branding.getBrand(tenantId)).legalName,
            pointOfContact: (cfg.pointOfContact as 'inspector' | 'company') ?? 'company',
            resendConfigured,
            templates: [],
            icsUrl: icsToken ? `${getBaseUrl(c)}/api/ics/${icsToken}` : null,
            googleCalendarConnected,
            googleCalendarCapability: calendarRow?.capabilities ?? null,
            googleOAuthConfigured,
            googleOAuthMode,
        },
    }, 200);
});
router.openapi(patchCommunicationRoute, async (c) => {
    const tenantId = c.get('tenantId');
    const body = c.req.valid('json');
    const check = validateCommunicationPatch({ pointOfContact: body.pointOfContact, replyTo: body.replyTo });
    if (!check.ok) throw Errors.BadRequest(check.error);
    await c.var.services.branding.updateBranding(tenantId, {
        senderEmail: body.senderEmail,
        replyTo: body.replyTo,
        emailMode: body.emailMode,
        senderDisplayName: body.senderDisplayName,
        pointOfContact: body.pointOfContact,
    });
    if (body.googleOAuthMode) {
        await c.var.services.branding.updateIntegrationConfig(tenantId, {
            googleOAuthMode: body.googleOAuthMode,
        });
    }
    return c.json({ success: true as const, data: { ok: true as const } }, 200);
});
}
