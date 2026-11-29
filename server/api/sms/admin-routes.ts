/**
 * SMS admin routes (consent + test send + config), split from
 * server/api/sms.ts to keep that file under the file-size cap.
 *
 * Registered onto the router the assembly passes in, so registration order
 * (and therefore the typed client) is unchanged.
 */
import type { OpenAPIHono } from '@hono/zod-openapi';
import type { HonoConfig } from '../../types/hono';
import { and, eq } from 'drizzle-orm';
import { inspections, tenantConfigs } from '../../lib/db/schema';
import { getDrizzle } from '../../lib/route-helpers';
import { memoOnce } from '../../lib/request-scope';
import { auditFromContext } from '../../lib/audit';
import { Errors } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { SmsConsentService } from '../../services/sms-consent.service';
import { PeopleService } from '../../services/people.service';
import { PRIMARY_CLIENT_KEY } from '../../lib/people/default-role-profiles';
import { ensureClientContact } from '../../lib/sms/ensure-client-contact';
import { normalizeE164 } from '../../lib/sms/phone';
import { loadProviderForTenant, resolveTwilioSourceForTenant } from '../../lib/sms/resolve-twilio';
import { recordIntegrationTest } from '../../lib/integration-test-results';
import { smsSendGate } from '../../lib/sms/send-gate';
import { recordSentStatus } from '../../lib/sms/delivery-status';
import { PlanQuotaGuard, readTenantTier } from '../../features/plan-quota/guard';
import { tenantAiCapsLoader } from '../../features/plan-quota/ai-caps';
import { loadTenantSecrets } from '../../lib/secrets-cache';
import { maybeMetering } from '../../services/metering.service';
import { requireVisibleInspection, resolveInspectionScope } from '../../lib/inspection/visibility';
import {
    attestRoute,
    testSendRoute,
    consentStatusRoute,
    smsConfigRoute,
} from './route-defs';

export const smsAdminCoreRouteConfigs = [attestRoute, testSendRoute, consentStatusRoute, smsConfigRoute] as const;

/** Register the consent / test-send / config routes onto `router`. */
export function registerSmsAdminCoreRoutes(router: OpenAPIHono<HonoConfig>): void {
router.openapi(attestRoute, async (c) => {
    const tenantId = c.get('tenantId') as string;
    const { inspectionId } = c.req.valid('json');
    const db = getDrizzle(c);
    const insp = await db.select().from(inspections)
        .where(and(eq(inspections.id, inspectionId), eq(inspections.tenantId, tenantId))).get();
    if (!insp) throw Errors.NotFound('Inspection not found.');

    const contactId = await ensureClientContact(c.env.DB, tenantId, inspectionId);
    if (!contactId) throw Errors.BadRequest('This inspection has no client to attest consent for.');

    await new SmsConsentService(c.env.DB).record(tenantId, contactId, 'granted', 'admin', {
        ip: c.req.header('CF-Connecting-IP'),
        userAgent: c.req.header('User-Agent'),
    });
    auditFromContext(c, 'sms.consent.attest', 'inspection', { entityId: inspectionId, metadata: { contactId } });
    return c.json({ success: true as const }, 200);
});
router.openapi(testSendRoute, async (c) => {
    const tenantId = c.get('tenantId') as string;
    const { to } = c.req.valid('json');
    const normalized = normalizeE164(to);
    if (!normalized) return c.json({ success: false, error: 'That phone number could not be parsed. Use an E.164 or US 10-digit format.' }, 200);

    // Managed-send compliance gate — fail-closed for managed tenants until approved.
    // Must run BEFORE the provider call so a blocked managed send makes NO Twilio call.
    // own/platform tenants are always allowed (gate returns immediately).
    const db = getDrizzle(c);
    const testedByUserId = c.get('user')?.sub ?? null;
    let cfgRow: { smsMode: string; smsByoProvider: string | null } | null | undefined;
    try {
        cfgRow = await db.select({ smsMode: tenantConfigs.smsMode, smsByoProvider: tenantConfigs.smsByoProvider })
            .from(tenantConfigs).where(eq(tenantConfigs.tenantId, tenantId)).get();
    } catch { cfgRow = null; }
    const smsProvider = cfgRow?.smsByoProvider ?? 'twilio';

    // ONE gate chain, shared with the real send path and the template
    // test-send (`lib/sms/send-gate.ts` — the reasoning lives there). This
    // route carried its own copy, which is how it came to be the only one
    // of the three with no STOP-revocation check. `tenantTier` is unset by
    // session-context here, so fall back to a one-shot lookup.
    const quotaGuard = c.var.profile.hasUsageQuota
        ? new PlanQuotaGuard(c.env.DB, { enforced: true, billingPortalUrl: c.var.profile.billingPortalUrl, aiCaps: tenantAiCapsLoader(c.env.DB) })
        : undefined;
    // Declared before the gate, not at the provider call, so this path hands over a real body: a "no template here" exemption is the shape a marketing send would later be copied from.
    const diagnosticBody = 'This is a test message from your inspection company. SMS is configured correctly.';
    const gate = await smsSendGate({
        db, tenantId, to: normalized, purpose: 'test', env: c.env, bodyTemplate: diagnosticBody,
        ...(quotaGuard
            ? { quota: { guard: quotaGuard, tier: c.get('tenantTier') ?? await readTenantTier(c.env.DB, tenantId) } }
            : {}),
    });
    if (!gate.allowed) {
        logger.info('sms.test_send: blocked', { tenantId, reason: gate.reason });
        await recordIntegrationTest(db, { tenantId, target: 'sms', provider: smsProvider, ok: false, detail: gate.reason, testedByUserId }).catch(() => {});
        return c.json({ success: false, error: gate.reason }, 200); // projection-allow: owner-only test send: the value is the refusal reason string
    }
    const smsMode = gate.smsMode;

    // Use the provider-aware loader so BYO Telnyx tenants route to TelnyxProvider.
    // Twilio tenants: same logic as before (loadProviderForTenant → resolveTwilio).
    // Returns { provider, from } — `from` is populated for Twilio, null for Telnyx
    // (TelnyxProvider reads its own from-number internally).
    const resolved = await loadProviderForTenant(c.env, tenantId);
    if (!resolved) {
        await recordIntegrationTest(db, { tenantId, target: 'sms', provider: smsProvider, ok: false, detail: 'SMS is not configured.', testedByUserId }).catch(() => {});
        return c.json({ success: false, error: 'SMS is not configured. Set your credentials first.' }, 200);
    }

    const sendArgs: { from?: string; to: string; body: string; messagingServiceSid?: string } = { to: normalized, body: diagnosticBody };
    if (resolved.from) sendArgs.from = resolved.from;
    if (resolved.messagingServiceSid) sendArgs.messagingServiceSid = resolved.messagingServiceSid;
    const res = await resolved.provider.sendMessage(sendArgs);
    if (res.ok) {
        // WH-2 — seed a 'sent' delivery-status row for the returned message id
        // (non-fatal; absent id is skipped). The status callback advances it.
        await recordSentStatus(getDrizzle(c), tenantId, res.id, Date.now());
        const metering = maybeMetering(c.env);
        if (metering) {
            const { currentPeriodKey } = await import('../../lib/usage/period');
            // Source tagging (2026-07): 'own' mode is BYO — tag its own counter
            // ('sms_byo') so free-cap enforcement never counts a tenant's own
            // Twilio/Telnyx credentials against the platform cap.
            await metering.record(tenantId, smsMode === 'own' ? 'sms_byo' : 'sms', currentPeriodKey(new Date())).catch(() => {});
        }
    }
    auditFromContext(c, 'sms.test_send', 'tenant', { metadata: { ok: res.ok } });
    await recordIntegrationTest(db, {
        tenantId, target: 'sms', provider: smsProvider, ok: res.ok,
        detail: res.ok ? `Test message sent to ${normalized}.` : res.error, testedByUserId,
    }).catch(() => {});
    return res.ok ? c.json({ success: true }, 200) : c.json({ success: false, error: res.error }, 200); // projection-allow: owner-only test send: the value is the provider error string
});
router.openapi(consentStatusRoute, async (c) => {
    const tenantId = c.get('tenantId') as string;
    const { inspectionId } = c.req.valid('query');
    const db = getDrizzle(c);
    // A restricted caller learns nothing about an inspection they cannot see, including whether it exists.
    await requireVisibleInspection(db, await resolveInspectionScope(c), tenantId, inspectionId);
    const insp = await db.select({ id: inspections.id }).from(inspections)
        .where(and(eq(inspections.id, inspectionId), eq(inspections.tenantId, tenantId))).get();
    if (!insp) throw Errors.NotFound('Inspection not found.');

    // Task 9c (people-role-profiles) — the client contact is resolved via
    // the inspection_people primary-client join (PeopleService), not the
    // legacy inspections.client_contact_id column (frozen cache, dropped
    // Task 13).
    const contactId = await new PeopleService(c.env).contactIdForRole(tenantId, inspectionId, PRIMARY_CLIENT_KEY);
    const latest = contactId ? await new SmsConsentService(c.env.DB).getLatest(tenantId, contactId) : null;
    return c.json({ success: true as const, data: { consent: latest ?? 'none' } }, 200); // projection-allow: the consent state of the inspection's own client contact
});
router.openapi(smsConfigRoute, async (c) => {
    const tenantId = c.get('tenantId') as string;
    const db = getDrizzle(c);
    // Memoised for the REQUEST: the settings-communication render calls this
    // route and /sms/compliance together, and both read the same column.
    // Each keeps its own failure handling -- this one degrades to null, the
    // compliance route swallows into undefined -- so only the READ is shared.
    const cfg = await memoOnce(c.env, `sms-mode:${tenantId}`, async () =>
        await db.select({ smsMode: tenantConfigs.smsMode }).from(tenantConfigs)
            .where(eq(tenantConfigs.tenantId, tenantId)).get()).catch(() => null);
    const mode = (cfg?.smsMode as 'platform' | 'own' | 'managed_shared' | 'managed_dedicated') ?? 'platform';
    // Decrypt the tenant's own Twilio secrets to test PRESENCE only (never echoed).
    const dec = (await loadTenantSecrets(
        c.env.DB, c.env.TENANT_CACHE, tenantId, c.env.JWT_SECRET, c.env.JWT_SECRET_PREVIOUS,
    ).catch(() => null)) ?? {};
    const tenantBag = {
        TWILIO_ACCOUNT_SID: dec['TWILIO_ACCOUNT_SID'],
        TWILIO_AUTH_TOKEN: dec['TWILIO_AUTH_TOKEN'],
        TWILIO_FROM_NUMBER: dec['TWILIO_FROM_NUMBER'],
    };
    const platformBag = {
        TWILIO_ACCOUNT_SID: c.env.TWILIO_ACCOUNT_SID,
        TWILIO_AUTH_TOKEN: c.env.TWILIO_AUTH_TOKEN,
        TWILIO_FROM_NUMBER: c.env.TWILIO_FROM_NUMBER,
    };
    const effectiveSource = await resolveTwilioSourceForTenant(c.env, tenantId, mode, tenantBag, platformBag);
    return c.json({ success: true as const, data: { mode, effectiveSource } }, 200); // projection-allow: owner-only settings read: the nested values are mode strings
});
}
