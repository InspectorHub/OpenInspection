/**
 * SMS admin compliance routes (managed 10DLC provisioning), split from
 * server/api/sms.ts to keep that file under the file-size cap.
 *
 * Registered onto the router the assembly passes in, so registration order
 * (and therefore the typed client) is unchanged.
 */
import type { OpenAPIHono } from '@hono/zod-openapi';
import type { HonoConfig } from '../../types/hono';
import { eq } from 'drizzle-orm';
import { tenants, tenantConfigs, messagingCompliance } from '../../lib/db/schema';
import { getDrizzle, type AppDrizzle } from '../../lib/route-helpers';
import { memoOnce } from '../../lib/request-scope';
import { auditFromContext } from '../../lib/audit';
import { logger } from '../../lib/logger';
import { createTwilioClient } from '../../lib/messaging/twilio';
import { MessagingComplianceService } from '../../services/messaging-compliance.service';
import { loadTenantSecrets } from '../../lib/secrets-cache';
import { resolveComplianceProvider } from '../../lib/sms/resolve-compliance-provider';
import { complianceWebhookUrl } from '../../lib/sms/compliance-webhook';
import { getBaseUrl } from '../../lib/url';
import {
    complianceRoute,
    complianceProvisionRoute,
    complianceResubmitRoute,
} from './route-defs';

// ─── Shared helper ───────────────────────────────────────────────────────────

/**
 * Fetch the managed sub-status columns for a tenant from messaging_compliance.
 * Returns undefined if no row exists or the query fails.
 */
async function getManagedSubRow(db: AppDrizzle, tenantId: string): Promise<{
    customerProfileStatus: string | null;
    brandStatus: string | null;
    campaignStatus: string | null;
    tfvStatus: string | null;
    messagingServiceSid: string | null;
    provisionedNumber: string | null;
} | undefined> {
    try {
        return await db.select({
            customerProfileStatus: messagingCompliance.customerProfileStatus,
            brandStatus: messagingCompliance.brandStatus,
            campaignStatus: messagingCompliance.campaignStatus,
            tfvStatus: messagingCompliance.tfvStatus,
            messagingServiceSid: messagingCompliance.messagingResourceSid,
            provisionedNumber: messagingCompliance.provisionedNumber,
        }).from(messagingCompliance).where(eq(messagingCompliance.tenantId, tenantId)).get();
    } catch { return undefined; }
}

export const smsAdminComplianceRouteConfigs = [complianceRoute, complianceProvisionRoute, complianceResubmitRoute] as const;

/** Register the managed-compliance routes onto `router`. */
export function registerSmsAdminComplianceRoutes(router: OpenAPIHono<HonoConfig>): void {
router.openapi(complianceRoute, async (c) => {
    const tenantId = c.get('tenantId') as string;
    const db = getDrizzle(c);
    let cfg: { smsMode: string | null } | undefined;
    // Same request-scoped read as /sms/config above -- one row, one statement.
    try { cfg = await memoOnce(c.env, `sms-mode:${tenantId}`, async () =>
        await db.select({ smsMode: tenantConfigs.smsMode }).from(tenantConfigs).where(eq(tenantConfigs.tenantId, tenantId)).get()); }
    catch { cfg = undefined; }
    const mode = (cfg?.smsMode as 'platform' | 'own' | 'managed_shared' | 'managed_dedicated') ?? 'platform';

    const complianceSvc = new MessagingComplianceService(c.env.DB);
    let tollfree: Array<{ sid: string; status: string; phoneNumber: string }> = [];

    // Only attempt a live Twilio read when the tenant is in own mode AND has credentials.
    if (mode === 'own') {
        const dec = (await loadTenantSecrets(
            c.env.DB, c.env.TENANT_CACHE, tenantId, c.env.JWT_SECRET, c.env.JWT_SECRET_PREVIOUS,
        ).catch(() => null)) ?? {};
        const sid = dec['TWILIO_ACCOUNT_SID'];
        const token = dec['TWILIO_AUTH_TOKEN'];
        if (sid && token) {
            const client = createTwilioClient({ sid, token });
            tollfree = await client.tollfree.list().catch(() => []);
            // Persist the snapshot so getStatus reflects the latest read.
            await complianceSvc.syncOwnStatus(tenantId, { sid, token }, client).catch(() => {});
        }
    }

    const stored = await complianceSvc.getStatus(tenantId);
    const managedRow = await getManagedSubRow(db, tenantId);
    return c.json({
        success: true as const,
        data: {
            mode, // projection-allow: the company's own SMS mode, one of four fixed values, read by an owner or manager
            complianceStatus: stored?.complianceStatus ?? null,
            rejectionReason: stored?.rejectionReason ?? null,
            tollfree, // projection-allow: the provider records of the company own toll-free verification, each read as verification sid, status and phone-number sid; GET /sms/compliance is guarded by requireRole owner or manager, and records are read only in own mode
            customerProfileStatus: managedRow?.customerProfileStatus ?? null,
            brandStatus: managedRow?.brandStatus ?? null,
            campaignStatus: managedRow?.campaignStatus ?? null,
            tfvStatus: managedRow?.tfvStatus ?? null,
            messagingServiceSid: managedRow?.messagingServiceSid ?? null,
            provisionedNumber: managedRow?.provisionedNumber ?? null,
        },
    }, 200);
});
router.openapi(complianceProvisionRoute, async (c) => {
    // The capability, not the mode: it asks exactly this — whether a
    // platform-operated 10DLC filing path exists to provision INTO. The
    // settings page read it while the endpoints ENFORCING it compared the
    // mode, which is the worse half to get wrong.
    const profile = c.var.profile;
    if (!profile?.hasManagedCompliance) {
        return c.json({ success: false as const, error: 'managed_provision_unavailable' }, 403);
    }

    // Managed-eligibility gate: tenant_configs.managed_eligible must be set.
    // managedEligible is set by portal billing sync or a platform admin.
    // Fail-closed: missing row or false → 403 (not eligible).
    const tenantId = c.get('tenantId') as string;
    const db = getDrizzle(c);
    let cfgEligibility: { managedEligible: boolean | null; managedProvider: 'twilio' | 'telnyx' | null } | null | undefined;
    try {
        cfgEligibility = await db
            .select({ managedEligible: tenantConfigs.managedEligible, managedProvider: tenantConfigs.managedProvider })
            .from(tenantConfigs)
            .where(eq(tenantConfigs.tenantId, tenantId))
            .get();
    } catch {
        cfgEligibility = null;
    }
    if (!cfgEligibility?.managedEligible) {
        return c.json({ success: false as const, error: 'managed_not_enabled' }, 403);
    }

    // The tenant's managed-compliance carrier choice (default 'twilio').
    const managedProvider = cfgEligibility.managedProvider ?? 'twilio';
    // Combined ISV credential env — the resolver picks creds by providerId.
    const resolverEnv = {
        TWILIO_ACCOUNT_SID: c.env.TWILIO_ACCOUNT_SID,
        TWILIO_API_KEY_SID: c.env.TWILIO_API_KEY_SID,
        TWILIO_API_KEY_SECRET: c.env.TWILIO_API_KEY_SECRET,
        TELNYX_API_KEY: c.env.TELNYX_API_KEY,
    };

    const { businessInfo, channel } = c.req.valid('json');

    const complianceSvc = new MessagingComplianceService(c.env.DB);
    // resolveComplianceProvider throws 'managed_not_configured' when the chosen
    // provider's ISV creds are absent — surface as 409 (same as the legacy gate).
    let provider;
    try {
        provider = resolveComplianceProvider(resolverEnv, managedProvider);
    } catch {
        return c.json({ success: false as const, error: 'managed_not_configured' }, 409);
    }

    // Auto-register the per-tenant compliance webhook as the Trust Hub profile
    // StatusCallbackUrl so Twilio delivers brand/campaign status to our receiver
    // (no manual Console config). Built with getBaseUrl(c) so it byte-matches the
    // URL the webhook validates the Twilio signature against. Best-effort: a missing
    // slug just means no callback (cron poll + manual config still cover it).
    let provSlug: { slug: string | null } | undefined;
    try { provSlug = await db.select({ slug: tenants.slug }).from(tenants).where(eq(tenants.id, tenantId)).get(); }
    catch { provSlug = undefined; }
    const statusCallbackUrl = provSlug?.slug ? complianceWebhookUrl(getBaseUrl(c), managedProvider, provSlug.slug) : undefined;

    // Fire provision in the background so the request returns immediately.
    const provisionPromise = complianceSvc.provision(tenantId, businessInfo, channel, provider, statusCallbackUrl)
        .catch((err) => {
            logger.error('managed compliance provision failed', { tenantId, channel }, err instanceof Error ? err : new Error(String(err)));
        });

    // `c.executionCtx` getter throws when no execution context is present (unit tests).
    let execCtx: Pick<ExecutionContext, 'waitUntil'> | undefined;
    try { execCtx = c.executionCtx; } catch { execCtx = undefined; }
    if (execCtx) execCtx.waitUntil(Promise.resolve(provisionPromise));
    else await provisionPromise;

    auditFromContext(c, 'sms.compliance.provision', 'tenant', { metadata: { channel } });

    // Return the current stored status (provision is async).
    const stored = await complianceSvc.getStatus(tenantId);
    const managedRow = await getManagedSubRow(db, tenantId);
    let cfgRow: { smsMode: string | null } | undefined;
    try { cfgRow = await db.select({ smsMode: tenantConfigs.smsMode }).from(tenantConfigs).where(eq(tenantConfigs.tenantId, tenantId)).get(); }
    catch { cfgRow = undefined; }
    const mode = (cfgRow?.smsMode as 'platform' | 'own' | 'managed_shared' | 'managed_dedicated') ?? 'managed_dedicated';
    return c.json({
        success: true as const,
        data: {
            mode, // projection-allow: the company's own SMS mode, one of four fixed values, read by an owner or manager
            complianceStatus: stored?.complianceStatus ?? null,
            rejectionReason: stored?.rejectionReason ?? null,
            tollfree: [],
            customerProfileStatus: managedRow?.customerProfileStatus ?? null,
            brandStatus: managedRow?.brandStatus ?? null,
            campaignStatus: managedRow?.campaignStatus ?? null,
            tfvStatus: managedRow?.tfvStatus ?? null,
            messagingServiceSid: managedRow?.messagingServiceSid ?? null,
            provisionedNumber: managedRow?.provisionedNumber ?? null,
        },
    }, 200);
});
router.openapi(complianceResubmitRoute, async (c) => {
    // The capability, not the mode: it asks exactly this — whether a
    // platform-operated 10DLC filing path exists to provision INTO. The
    // settings page read it while the endpoints ENFORCING it compared the
    // mode, which is the worse half to get wrong.
    const profile = c.var.profile;
    if (!profile?.hasManagedCompliance) {
        return c.json({ success: false as const, error: 'managed_provision_unavailable' }, 403);
    }

    // Managed-eligibility gate: tenant_configs.managed_eligible must be set.
    // Fail-closed: missing row or false → 403 (not eligible).
    const tenantId = c.get('tenantId') as string;
    const db = getDrizzle(c);
    let cfgEligibility: { managedEligible: boolean | null; managedProvider: 'twilio' | 'telnyx' | null } | null | undefined;
    try {
        cfgEligibility = await db
            .select({ managedEligible: tenantConfigs.managedEligible, managedProvider: tenantConfigs.managedProvider })
            .from(tenantConfigs)
            .where(eq(tenantConfigs.tenantId, tenantId))
            .get();
    } catch {
        cfgEligibility = null;
    }
    if (!cfgEligibility?.managedEligible) {
        return c.json({ success: false as const, error: 'managed_not_enabled' }, 403);
    }

    // The tenant's managed-compliance carrier choice (default 'twilio').
    const managedProvider = cfgEligibility.managedProvider ?? 'twilio';
    // Combined ISV credential env — the resolver picks creds by providerId.
    const resolverEnv = {
        TWILIO_ACCOUNT_SID: c.env.TWILIO_ACCOUNT_SID,
        TWILIO_API_KEY_SID: c.env.TWILIO_API_KEY_SID,
        TWILIO_API_KEY_SECRET: c.env.TWILIO_API_KEY_SECRET,
        TELNYX_API_KEY: c.env.TELNYX_API_KEY,
    };

    const complianceSvc = new MessagingComplianceService(c.env.DB);

    // Load the existing row to determine businessInfo for resubmission.
    // Resubmit resumes from the first missing SID — provision() is idempotent.
    // We require a valid stored row (provision must have been called at least once).
    const stored = await complianceSvc.getStatus(tenantId);
    const row = await getManagedSubRow(db, tenantId);
    let cfgRow2: { smsMode: string | null } | undefined;
    try { cfgRow2 = await db.select({ smsMode: tenantConfigs.smsMode }).from(tenantConfigs).where(eq(tenantConfigs.tenantId, tenantId)).get(); }
    catch { cfgRow2 = undefined; }
    const mode = (cfgRow2?.smsMode as 'platform' | 'own' | 'managed_shared' | 'managed_dedicated') ?? 'managed_dedicated';

    // Read businessInfo + channel from body (same schema as provision).
    // Known limitation: a REJECTED entity retains its SID, so the idempotent guard in
    // provision() skips it — re-creating a rejected brand/campaign is a follow-up and not in
    // scope here. Resubmit currently resumes only MISSING steps (SID absent in the DB row).
    const { businessInfo, channel } = c.req.valid('json');

    // resolveComplianceProvider throws 'managed_not_configured' when the chosen
    // provider's ISV creds are absent — surface as 409 (same as the legacy gate).
    let provider;
    try {
        provider = resolveComplianceProvider(resolverEnv, managedProvider);
    } catch {
        return c.json({ success: false as const, error: 'managed_not_configured' }, 409);
    }

    // Same auto-registration as provision (only takes effect if step 1 re-runs —
    // i.e. customerProfileSid is still absent on this resumed row).
    let resubSlug: { slug: string | null } | undefined;
    try { resubSlug = await db.select({ slug: tenants.slug }).from(tenants).where(eq(tenants.id, tenantId)).get(); }
    catch { resubSlug = undefined; }
    const statusCallbackUrl = resubSlug?.slug ? complianceWebhookUrl(getBaseUrl(c), managedProvider, resubSlug.slug) : undefined;

    const provisionPromise = complianceSvc.provision(tenantId, businessInfo, channel, provider, statusCallbackUrl)
        .catch((err) => {
            logger.error('managed compliance resubmit failed', { tenantId, channel }, err instanceof Error ? err : new Error(String(err)));
        });

    // `c.executionCtx` getter throws when no execution context is present (unit tests).
    let execCtx2: Pick<ExecutionContext, 'waitUntil'> | undefined;
    try { execCtx2 = c.executionCtx; } catch { execCtx2 = undefined; }
    if (execCtx2) execCtx2.waitUntil(Promise.resolve(provisionPromise));
    else await provisionPromise;

    auditFromContext(c, 'sms.compliance.resubmit', 'tenant', { metadata: { channel } });

    return c.json({
        success: true as const,
        data: {
            mode, // projection-allow: the company's own SMS mode, one of four fixed values, read by an owner or manager
            complianceStatus: stored?.complianceStatus ?? null,
            rejectionReason: stored?.rejectionReason ?? null,
            tollfree: [],
            customerProfileStatus: row?.customerProfileStatus ?? null,
            brandStatus: row?.brandStatus ?? null,
            campaignStatus: row?.campaignStatus ?? null,
            tfvStatus: row?.tfvStatus ?? null,
            messagingServiceSid: row?.messagingServiceSid ?? null,
            provisionedNumber: row?.provisionedNumber ?? null,
        },
    }, 200);
});
}
