/**
 * Admin settings — tenant-config flags (GET + PATCH).
 *
 * Split from admin-settings.ts to keep that file under the file-size cap.
 * Registered onto the router the assembly passes in, so registration
 * order (and therefore the typed client) is unchanged.
 */
import type { OpenAPIHono } from '@hono/zod-openapi';
import type { HonoConfig } from '../../types/hono';
import { createRoute, z } from '@hono/zod-openapi';
import { requireRole } from '../../lib/middleware/rbac';
import { auditFromContext } from '../../lib/audit';
import { getBaseUrl, resolveTenantSlug } from '../../lib/url';
import { Errors } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { resolveTenantLegalUrls, type LegalMode } from '../../lib/legal-links';
import { TenantConfigPatchSchema } from '../../lib/validations/admin.schema';
import { tenantConfigs } from '../../lib/db/schema';
import { defaultPoliciesOnFirstEnable } from '../../lib/holidays/apply-holiday-policy';
import { withMcpMetadata } from "../../lib/route-metadata-standards";
import { resolveReportPdfRetentionYears } from '../../lib/compliance/report-pdf-retention';

// -----------------------------------------------------------------------------
// GET /api/admin/tenant-config — read booking-related tenant config flags
// -----------------------------------------------------------------------------
const TenantConfigGetResponseSchema = z.object({
    success: z.boolean().describe('Whether the request succeeded'),
    data: z.object({
        conciergeReviewRequired: z.boolean().describe('Whether bookings require concierge review before confirmation'),
        blockUnsignedAgreement: z.boolean().describe('Whether unsigned agreements block inspection start'),
        allowInspectorChoice: z.boolean().describe('Whether the public booking page offers an inspector dropdown'),
        agreementRetentionYears: z.number().int().describe('Years signed agreements are retained before the GDPR retention sweep destroys them (Track I-a). Default 6.'),
        reportPdfRetentionYears: z.number().int().describe('Years a rendered report PDF is kept. 0 = indefinite. Default 7 is a platform default, not a statutory requirement.'),
        reportViewCountingEnabled: z.boolean().describe('Whether this workspace counts report opens. Default false.'),
        offlineMaxDays: z.number().int().describe('Days a native client may stay offline before it locks local data. Default 30.'),
        reviewUrl: z.string().nullable().optional().describe('Track J (#122) — company review link, or null.'),
        smsMode: z.enum(['platform', 'own', 'managed_shared', 'managed_dedicated']).describe('Track L (D3) — SMS sender mode.'),
        companyPhone: z.string().nullable().optional().describe('Track L — call-back number rendered as {{company_phone}} in SMS copy.'),
        videoMode: z.enum(['r2', 'stream']).describe('Self-host video backend (default r2). Ignored in SaaS.'),
        smsByoProvider: z.enum(['twilio', 'telnyx']).nullable().describe('BYO SMS provider selection (null = default Twilio).'),
        managedProvider: z.enum(['twilio', 'telnyx']).describe('Managed-compliance carrier (managed_shared/managed_dedicated). Default Twilio.'),
        emailByoProvider: z.enum(['resend', 'sendgrid', 'postmark', 'mailgun']).nullable().describe('BYO email provider selection (null = default Resend).'),
        bookingSlotMode: z.enum(['open', 'fixed']).describe('Public booking slot grid: open = clock-aligned starts; fixed = window-aligned starts (default).'),
        bookingSlotIntervalMin: z.union([z.literal(15), z.literal(30), z.literal(60)]).describe('Slot grid step in minutes (15, 30, or 60). Default 30.'),
        holidayRegion: z.string().nullable().describe('Holiday catalog region (US / US-{ST}) or null when catalog is off.'),
        holidayPublicPolicy: z.enum(['open', 'block', 'advisory']).describe('Public booking policy for catalog closed dates.'),
        holidayInternalPolicy: z.enum(['advisory', 'block']).describe('Internal scheduling policy for catalog closed dates.'),
        bookingConflictPolicy: z.enum(['advisory', 'block']).describe('Internal scheduling policy for double-booking an inspector: advisory warns, block refuses the write.'),
        legalMode: z.enum(['hosted', 'custom']).describe('Privacy/Terms source: OI /legal pages or custom URLs.'),
        customPrivacyUrl: z.string().nullable().describe('Custom Privacy Policy URL when legalMode=custom.'),
        customTermsUrl: z.string().nullable().describe('Custom Terms URL when legalMode=custom.'),
        privacyBody: z.string().nullable().describe('Optional hosted Privacy page body override (plain text/markdown).'),
        termsBody: z.string().nullable().describe('Optional hosted Terms page body override (plain text/markdown).'),
        hostedPrivacyUrl: z.string().nullable().describe('Absolute hosted Privacy URL for copy/TFV (null without tenant slug).'),
        hostedTermsUrl: z.string().nullable().describe('Absolute hosted Terms URL for copy/TFV (null without tenant slug).'),
        effectivePrivacyUrl: z.string().nullable().describe('Effective Privacy URL (hosted or custom).'),
        effectiveTermsUrl: z.string().nullable().describe('Effective Terms URL (hosted or custom).'),
    }).describe('Current tenant configuration flags'),
}).openapi('TenantConfigGetResponse');

const tenantConfigGetRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/tenant-config',
    tags: ["admin"],
    summary: 'Get tenant configuration flags',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    responses: {
        200: {
            content: { 'application/json': { schema: TenantConfigGetResponseSchema.describe('Tenant configuration flags') } },
            description: 'Success',
        },
    },
    operationId: "getTenantConfig",
    description: "Returns booking-related tenant configuration flags (conciergeReviewRequired, blockUnsignedAgreement)."
}, { scopes: ['admin'], tier: 'extended' }));


// -----------------------------------------------------------------------------
// Agent Accounts A3 — concierge review-mode toggle (PATCH /api/admin/tenant-config)
// -----------------------------------------------------------------------------
// Generic patch endpoint scoped to a small allowlist of tenant_configs columns
// the settings UI surfaces directly. `TenantConfigPatchSchema` moved to
// lib/validations/admin/settings.ts — the tenant-config write allowlist derives
// from its shape, and a service cannot import a router module.

const TenantConfigPatchResponseSchema = z.object({
    success: z.boolean(),
    data: z.object({ ok: z.literal(true) }),
}).openapi('TenantConfigPatchResponse');

const tenantConfigPatchRoute = createRoute(withMcpMetadata({
    method: 'patch',
    path: '/tenant-config',
    tags: ["admin"],
    summary: 'Patch a small allowlist of tenant_configs columns',
    middleware: [requireRole('owner', 'manager')] as const,
    request: { body: { content: { 'application/json': { schema: TenantConfigPatchSchema.describe('Only the settings to change; omitted settings are left as they are') } } } },
    responses: {
        200: {
            content: { 'application/json': { schema: TenantConfigPatchResponseSchema } },
            description: 'Updated',
        },
    },
    operationId: "patchTenantTenantConfig",
    description: "Change any of a fixed set of company settings: booking behaviour (concierge review, unsigned-agreement blocking, inspector choice, slot grid, holiday and double-booking policies), retention periods for agreements and report PDFs, report-open counting, the native client's offline limit, SMS and email provider choices, the review link, company phone, video backend, and the privacy and terms source. Only the fields sent are written; sending none changes nothing. Empty strings clear reviewUrl, companyPhone and the custom URLs. Setting legalMode to custom is refused unless both custom URLs end up present. A deployment without managed SMS compliance forces smsMode to own whatever was submitted; where it exists, platform is rejected. Turning the holiday catalog on from off also applies default holiday policies unless they are sent. A changed privacy or terms body is also recorded as a new published version. The change is audit-logged. Restricted to owners and managers."
}, { scopes: ['admin'], tier: 'extended' }));

export const adminSettingsTenantConfigRouteConfigs = [
    tenantConfigGetRoute,
    tenantConfigPatchRoute,
] as const;

/** Register these routes onto `router`. */
export function registerAdminSettingsTenantConfigRoutes(router: OpenAPIHono<HonoConfig>): void {
router.openapi(tenantConfigGetRoute, async (c) => {
    const tenantId = c.get('tenantId');
    // getBranding needs explicit defaults (it returns them when no config row
    // exists); we only read config flags here, so the branding defaults are
    // throwaway placeholders. Without this arg a brand-new tenant with no
    // tenant_configs row would TypeError on undefined defaults.
    const config = await c.var.services.branding.getBranding(tenantId, { companyName: '', primaryColor: '', supportEmail: '' }) as Record<string, unknown> | undefined;
    // Best-effort slug for hosted legal URL preview; unit stubs often omit
    // a real D1 tenants table — empty slug just omits the absolute URLs.
    const slug = await resolveTenantSlug(c, tenantId).catch(() => '');
    const legalMode = ((config?.legalMode as LegalMode | undefined) ?? 'hosted');
    const customPrivacyUrl = (config?.customPrivacyUrl as string | null | undefined) ?? null;
    const customTermsUrl = (config?.customTermsUrl as string | null | undefined) ?? null;
    const privacyBody = (config?.privacyBody as string | null | undefined) ?? null;
    const termsBody = (config?.termsBody as string | null | undefined) ?? null;
    const baseUrl = getBaseUrl(c);
    const hosted = slug
        ? resolveTenantLegalUrls(slug, baseUrl, { legalMode: 'hosted' })
        : { privacyUrl: null as string | null, termsUrl: null as string | null };
    const effective = slug
        ? resolveTenantLegalUrls(slug, baseUrl, { legalMode, customPrivacyUrl, customTermsUrl })
        : { privacyUrl: null as string | null, termsUrl: null as string | null };
    return c.json({
        success: true as const,
        data: {
            conciergeReviewRequired: config?.conciergeReviewRequired ?? false,
            blockUnsignedAgreement: config?.blockUnsignedAgreement ?? false,
            allowInspectorChoice: config?.allowInspectorChoice ?? false,
            agreementRetentionYears: config?.agreementRetentionYears ?? 6,
            reportPdfRetentionYears: resolveReportPdfRetentionYears(config),
            reportViewCountingEnabled: config?.reportViewCountingEnabled ?? false,
            offlineMaxDays: (config?.offlineMaxDays as number | undefined) ?? 30,
            reviewUrl: config?.reviewUrl ?? null,
            smsMode: (config?.smsMode as 'platform' | 'own' | 'managed_shared' | 'managed_dedicated') ?? 'platform',
            companyPhone: (config?.companyPhone as string | null) ?? null,
            videoMode: (config?.videoMode as 'r2' | 'stream') ?? 'r2',
            smsByoProvider: (config?.smsByoProvider as 'twilio' | 'telnyx' | null) ?? null,
            managedProvider: (config?.managedProvider as 'twilio' | 'telnyx') ?? 'twilio',
            emailByoProvider: (config?.emailByoProvider as 'resend' | 'sendgrid' | 'postmark' | 'mailgun' | null) ?? 'resend',
            bookingSlotMode: config?.bookingSlotMode === 'open' ? 'open' : 'fixed',
            bookingSlotIntervalMin: ([15, 30, 60] as const).includes(
                config?.bookingSlotIntervalMin as 15 | 30 | 60,
            )
                ? (config?.bookingSlotIntervalMin as 15 | 30 | 60)
                : 30,
            holidayRegion: (config?.holidayRegion as string | null | undefined) ?? null,
            holidayPublicPolicy: (['open', 'block', 'advisory'] as const).includes(
                config?.holidayPublicPolicy as 'open' | 'block' | 'advisory',
            )
                ? (config?.holidayPublicPolicy as 'open' | 'block' | 'advisory')
                : 'open',
            holidayInternalPolicy: config?.holidayInternalPolicy === 'block' ? 'block' : 'advisory',
            bookingConflictPolicy: config?.bookingConflictPolicy === 'block' ? 'block' : 'advisory',
            legalMode,
            customPrivacyUrl,
            customTermsUrl,
            privacyBody,
            termsBody,
            hostedPrivacyUrl: hosted.privacyUrl,
            hostedTermsUrl: hosted.termsUrl,
            effectivePrivacyUrl: effective.privacyUrl,
            effectiveTermsUrl: effective.termsUrl,
        },
    }, 200);
});
router.openapi(tenantConfigPatchRoute, async (c) => {
    const tenantId = c.get('tenantId');
    const body = c.req.valid('json');

    const update: Partial<typeof tenantConfigs.$inferInsert> = {};
    if (body.conciergeReviewRequired !== undefined) {
        update.conciergeReviewRequired = body.conciergeReviewRequired;
    }
    if (body.blockUnsignedAgreement !== undefined) {
        update.blockUnsignedAgreement = body.blockUnsignedAgreement;
    }
    if (body.allowInspectorChoice !== undefined) {
        update.allowInspectorChoice = body.allowInspectorChoice;
    }
    if (body.reportViewCountingEnabled !== undefined) {
        update.reportViewCountingEnabled = body.reportViewCountingEnabled;
    }
    if (body.reportPdfRetentionYears !== undefined) {
        update.reportPdfRetentionYears = body.reportPdfRetentionYears;
    }
    if (body.agreementRetentionYears !== undefined) {
        update.agreementRetentionYears = body.agreementRetentionYears;
    }
    if (body.offlineMaxDays !== undefined) {
        update.offlineMaxDays = body.offlineMaxDays;
    }
    if (body.reviewUrl !== undefined) {
        update.reviewUrl = body.reviewUrl || null;
    }
    if (body.smsMode !== undefined) {
        const profile = c.var.profile;
        // The real question is whether the `managed_*` SMS modes EXIST on
        // this deployment — i.e. whether anyone can file a 10DLC brand and
        // campaign on the tenant's behalf. That is `hasManagedCompliance`,
        // and it is what the settings page reads to decide whether to offer
        // the choice. `mode === 'standalone'` was a proxy that happens to
        // agree today; reading the capability is what keeps the two agreeing
        // when a deployment stops matching the proxy.
        if (!profile.hasManagedCompliance) {
            // No managed path exists here: ignore any submitted mode and
            // force BYO, which is the only one that can work.
            update.smsMode = 'own';
        } else {
            // SaaS: the schema already excludes 'platform' via z.enum(['own','managed_dedicated']).
            // This guard is the server-side double-check against e.g. a direct API call.
            if ((body.smsMode as string) === 'platform') {
                throw Errors.BadRequest('Platform SMS is reserved for first-party use.', 'platform_mode_not_allowed');
            }
            update.smsMode = body.smsMode;
        }
    }
    if (body.companyPhone !== undefined) {
        update.companyPhone = body.companyPhone || null;
    }
    if (body.videoMode !== undefined) {
        update.videoMode = body.videoMode;
    }
    if (body.smsByoProvider !== undefined) {
        update.smsByoProvider = body.smsByoProvider;
    }
    if (body.managedProvider !== undefined) {
        update.managedProvider = body.managedProvider;
    }
    if (body.emailByoProvider !== undefined) {
        update.emailByoProvider = body.emailByoProvider;
    }
    if (body.bookingSlotMode !== undefined) {
        update.bookingSlotMode = body.bookingSlotMode;
    }
    if (body.bookingSlotIntervalMin !== undefined) {
        update.bookingSlotIntervalMin = body.bookingSlotIntervalMin;
    }
    if (body.holidayRegion !== undefined) {
        const previous = await c.var.services.branding.getBranding(tenantId, {
            companyName: '', primaryColor: '', supportEmail: '',
        }) as Record<string, unknown> | undefined;
        const wasOff = !previous?.holidayRegion;
        update.holidayRegion = body.holidayRegion;
        // First enable: default public block + internal advisory unless explicitly patched.
        if (wasOff && body.holidayRegion !== null) {
            const defaults = defaultPoliciesOnFirstEnable();
            if (body.holidayPublicPolicy === undefined) update.holidayPublicPolicy = defaults.holidayPublicPolicy;
            if (body.holidayInternalPolicy === undefined) update.holidayInternalPolicy = defaults.holidayInternalPolicy;
        }
    }
    if (body.holidayPublicPolicy !== undefined) {
        update.holidayPublicPolicy = body.holidayPublicPolicy;
    }
    if (body.holidayInternalPolicy !== undefined) {
        update.holidayInternalPolicy = body.holidayInternalPolicy;
    }
    if (body.bookingConflictPolicy !== undefined) {
        update.bookingConflictPolicy = body.bookingConflictPolicy;
    }
    if (body.legalMode !== undefined) {
        update.legalMode = body.legalMode;
    }
    if (body.customPrivacyUrl !== undefined) {
        update.customPrivacyUrl = body.customPrivacyUrl || null;
    }
    if (body.customTermsUrl !== undefined) {
        update.customTermsUrl = body.customTermsUrl || null;
    }
    if (body.privacyBody !== undefined) {
        update.privacyBody = body.privacyBody?.trim() ? body.privacyBody : null;
    }
    if (body.termsBody !== undefined) {
        update.termsBody = body.termsBody?.trim() ? body.termsBody : null;
    }

    const legalTouched =
        body.legalMode !== undefined
        || body.customPrivacyUrl !== undefined
        || body.customTermsUrl !== undefined;
    if (legalTouched) {
        const previous = await c.var.services.branding.getBranding(tenantId, {
            companyName: '', primaryColor: '', supportEmail: '',
        }) as Record<string, unknown> | undefined;
        const nextMode = (update.legalMode ?? previous?.legalMode ?? 'hosted') as LegalMode;
        if (nextMode === 'custom') {
            const privacy = (update.customPrivacyUrl !== undefined
                ? update.customPrivacyUrl
                : previous?.customPrivacyUrl) as string | null | undefined;
            const terms = (update.customTermsUrl !== undefined
                ? update.customTermsUrl
                : previous?.customTermsUrl) as string | null | undefined;
            if (!privacy?.trim() || !terms?.trim()) {
                throw Errors.BadRequest(
                    'Custom Privacy and Terms URLs are both required when using your own website.',
                    'legal_custom_urls_required',
                );
            }
        }
    }

    if (Object.keys(update).length === 0) {
        return c.json({ success: true as const, data: { ok: true as const } }, 200);
    }
    await c.var.services.branding.updateBranding(tenantId, update);

    // A publish is recorded AFTER the write succeeds, and only for a body
    // that actually changed (the service compares the content hash and
    // no-ops on a match). Recording before the write would register a
    // version of text that may never have gone live; recording on every
    // PATCH would mint a version each time a tenant saved an unrelated
    // setting, and a registry that grows a row per form submission stops
    // meaning "the document changed" almost immediately.
    //
    // Non-fatal by design: the version row is evidence about a save, not
    // part of it. Failing the settings save because the historian fell over
    // would lose the change the tenant actually asked for.
    for (const doc of ['privacy', 'terms'] as const) {
        const key = doc === 'privacy' ? 'privacyBody' : 'termsBody';
        if (update[key] === undefined) continue;
        try {
            await c.var.services.legalVersion.recordPublish({
                tenantId,
                doc,
                body: (update[key] as string | null) ?? null,
                userId: c.get('user')?.sub ?? null,
            });
        } catch (err) {
            logger.error('[legal] failed to record a published version', { doc },
                err instanceof Error ? err : undefined);
        }
    }

    auditFromContext(c, 'config.tenant_config.patch', 'tenant_config', {
        metadata: update,
    });
    return c.json({ success: true as const, data: { ok: true as const } }, 200);
});
}
