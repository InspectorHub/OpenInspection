/**
 * Track L (D6/D9) — SMS consent capture + inbound STOP/START webhook.
 *
 * Public router (`smsPublicRoutes`, mounted /api/public) — pages a person opens:
 *   - GET  /sms/optin-resolve?token=… — resolve an opt-in link token to the
 *     current disclosure + company name (the SSR opt-in page renders this).
 *   - POST /sms/optin-confirm {token}  — record a `granted` event (optin_link).
 * Webhook router (`smsWebhookRoutes`, mounted /webhooks) — provider callbacks:
 *   - POST /sms/inbound/:tenant — STOP/START/HELP on the company's own number.
 *   - POST /sms/status/:tenant, /compliance-status/:provider/:tenant,
 *     /email/:provider/:tenant — delegated to the lib modules named below.
 *   Plain Hono, signature-validated, never zod-validated, never in the BFF client.
 *
 * Admin router (`smsAdminRoutes`, mounted /api/'manager', requireRole owner/'manager'):
 *   - POST /sms/attest {inspectionId}  — inspector attestation (admin) → granted.
 *   - POST /sms/test   {to}            — one-off test send via resolved creds.
 *   - GET  /sms/consent?inspectionId=  — latest client consent for the inspection.
 *
 * Opt-in token mechanism (Step 0 decision): NO new table. The token is a
 * self-describing sealed payload — `<tenantId>~sealToken(contactId)` — resolved
 * via lib/sms/optin-token.ts (reuses the config-crypto tier-2 envelope, same as
 * agreement tokens). See that file for the format rationale.
 */
import { createRoute, z } from '@hono/zod-openapi';
import { createApiRouter } from '../lib/openapi-router';
import type { ApiOf } from '../lib/api-schema';
import { eq } from 'drizzle-orm';
import { tenants, tenantConfigs } from '../lib/db/schema';
import { withMcpMetadata } from '../lib/route-metadata-standards';
import { SmsOptinResolveSchema, SmsOptinConfirmSchema } from '../lib/validations/sms.schema';
import { Errors } from '../lib/errors';
import { SmsConsentService } from '../services/sms-consent.service';
import { resolveSmsBrand } from '../lib/sms/brand-name';
import { getBaseUrl } from '../lib/url';
import { resolveTenantLegalUrls } from '../lib/legal-links';
import { getDrizzle } from '../lib/route-helpers';
import { recordSentStatus } from '../lib/sms/delivery-status';
import { resolveOptinToken } from '../lib/sms/optin-token';
import { registerSmsAdminCoreRoutes, smsAdminCoreRouteConfigs } from './sms/admin-routes';
import { registerSmsAdminComplianceRoutes, smsAdminComplianceRouteConfigs } from './sms/admin-compliance-routes';

// Re-export for the existing send-site import path (server/api/sms#recordSentStatus).
export { recordSentStatus };

// ─── Public router — the opt-in pair the SSR page calls; a person opens these ─

const optinResolveRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/sms/optin-resolve',
    tags: ['public', 'sms'],
    summary: 'Resolve an SMS opt-in link token to disclosure + company name',
    request: { query: SmsOptinResolveSchema },
    responses: {
        200: {
            content: { 'application/json': { schema: z.object({
                success: z.literal(true),
                data: z.object({
                    companyName: z.string(),
                    disclosureText: z.string(),
                    privacyUrl: z.string().nullable(),
                    termsUrl: z.string().nullable(),
                }),
            }) } },
            description: 'Resolved opt-in context',
        },
    },
    operationId: 'resolveSmsOptin',
    description: 'Resolves the opaque opt-in token to the company name + current SMS disclosure for the public double-opt-in page. Returns 404 on a bad/expired token.',
}, { scopes: ['read'], tier: 'extended' }));

const optinConfirmRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/sms/optin-confirm',
    tags: ['public', 'sms'],
    summary: 'Confirm SMS opt-in (double opt-in) — records a granted consent event',
    request: { body: { content: { 'application/json': { schema: SmsOptinConfirmSchema } } } },
    responses: {
        200: { content: { 'application/json': { schema: z.object({ success: z.literal(true) }) } }, description: 'Consent recorded' },
    },
    operationId: 'confirmSmsOptin',
    description: 'Records a granted SMS consent event (captured_via=optin_link) for the contact encoded in the token. Idempotent — confirming twice simply appends a second granted event.',
}, { scopes: ['write'], tier: 'extended' }));

export const smsPublicRoutes = createApiRouter();
smsPublicRoutes.openapi(optinResolveRoute, async (c) => {
    const { token } = c.req.valid('query');
    const resolved = await resolveOptinToken(token, c.env.JWT_SECRET, c.env.JWT_SECRET_PREVIOUS);
    if (!resolved) throw Errors.NotFound('This opt-in link is invalid or has expired.');

    const db = getDrizzle(c);
    // The 404 is about the TOKEN resolving to a real tenant, not about the
    // name being present — an unnamed tenant is still a valid opt-in target.
    const tenantRow = await db.select({ slug: tenants.slug }).from(tenants)
        .where(eq(tenants.id, resolved.tenantId)).get();
    if (!tenantRow) throw Errors.NotFound('This opt-in link is invalid or has expired.');

    // Spec 1.3 — the consent record names the entity every branded document names.
    const companyName = await resolveSmsBrand(db, resolved.tenantId,
        (c.env as { APP_NAME?: string }).APP_NAME?.trim() || 'Inspector Hub');

    const disc = await new SmsConsentService(c.env.DB).currentDisclosure();
    const disclosureText = (disc?.text ?? 'By confirming, you agree to receive appointment and report text messages. Message frequency varies by your inspection activity. Message and data rates may apply. Reply STOP to opt out, HELP for help.')
        .replace(/\{\{\s*company_name\s*\}\}/g, companyName);

    const cfg = await db.select({
        legalMode: tenantConfigs.legalMode,
        customPrivacyUrl: tenantConfigs.customPrivacyUrl,
        customTermsUrl: tenantConfigs.customTermsUrl,
    }).from(tenantConfigs).where(eq(tenantConfigs.tenantId, resolved.tenantId)).get();

    let privacyUrl: string | null = null;
    let termsUrl: string | null = null;
    if (tenantRow?.slug) {
        const links = resolveTenantLegalUrls(tenantRow.slug, getBaseUrl(c), {
            legalMode: (cfg?.legalMode as 'hosted' | 'custom' | undefined) ?? 'hosted',
            customPrivacyUrl: cfg?.customPrivacyUrl ?? null,
            customTermsUrl: cfg?.customTermsUrl ?? null,
        });
        privacyUrl = links.privacyUrl;
        termsUrl = links.termsUrl;
    }
    return c.json({ success: true as const, data: { companyName, disclosureText, privacyUrl, termsUrl } }, 200); // projection-allow: the nested values are the company name, the disclosure text and the two policy links of the opt-in page
});
smsPublicRoutes.openapi(optinConfirmRoute, async (c) => {
    const { token } = c.req.valid('json');
    const resolved = await resolveOptinToken(token, c.env.JWT_SECRET, c.env.JWT_SECRET_PREVIOUS);
    if (!resolved) throw Errors.NotFound('This opt-in link is invalid or has expired.');

    await new SmsConsentService(c.env.DB).record(resolved.tenantId, resolved.contactId, 'granted', 'optin_link', {
        ip: c.req.header('CF-Connecting-IP'),
        userAgent: c.req.header('User-Agent'),
    });
    return c.json({ success: true as const }, 200);
});

export const smsPublicRouteConfigs = [optinResolveRoute, optinConfirmRoute] as const;

// Webhook router lives in ./sms/webhook-routes.ts; re-exported so existing
// importers (server/index.ts, tests) keep resolving it from this module.
export { smsWebhookRoutes } from './sms/webhook-routes';

export const smsAdminRoutes = createApiRouter();
registerSmsAdminCoreRoutes(smsAdminRoutes);
registerSmsAdminComplianceRoutes(smsAdminRoutes);

export const smsAdminRouteConfigs = [...smsAdminCoreRouteConfigs, ...smsAdminComplianceRouteConfigs] as const;

export type SmsPublicApi = ApiOf<typeof smsPublicRouteConfigs>;
export type SmsAdminApi = ApiOf<typeof smsAdminRouteConfigs>;
