// Request-scoped DI setup for `diMiddleware`: the per-request email/AI
// config load plus the lazy service factories (`buildEmailService`,
// `buildOutbox`, `buildPlanQuota`). Extracted verbatim from ./di (this file
// sits on the size ratchet). Behavior-preserving: bodies are byte-identical
// moves; the middleware calls this once per request and destructures the
// same bindings the preamble used to declare inline.

import type { Context } from 'hono';
import type { HonoConfig } from '../../types/hono';
import { OutboxService } from '../../portal/outbox.service';
import { publishRow } from '../../portal/outbox.service';
import { assembleTenantEmailService, loadTenantEmailConfig, type LoadedEmailConfig } from '../email/build-email-service';
import { buildHumanVerifier } from '../email/human-verifier';
import { PlanQuotaGuard, readTenantPlan } from '../../features/plan-quota/guard';
import type { TenantPlan } from '../../features/plan-quota/policy';
import { tenantAiCapsLoader } from '../../features/plan-quota/ai-caps';
import { memoOnce } from '../request-scope';

export interface DiSetup {
    tenantId: string | undefined;
    emailCfg: LoadedEmailConfig;
    emailCfgFor: string | undefined;
    tenantPlan: TenantPlan | null;
    tenantTierForQuota: string | undefined;
    humanVerified: ReturnType<typeof buildHumanVerifier>;
    buildEmailService: () => ReturnType<typeof assembleTenantEmailService>;
    buildOutbox: () => OutboxService | undefined;
    buildPlanQuota: () => PlanQuotaGuard | undefined;
}

/**
 * Load the request-scoped email/AI config and build the lazy factories.
 * Same bindings the `diMiddleware` preamble used to declare inline.
 */
export async function buildDiSetup(c: Context<HonoConfig>): Promise<DiSetup> {
    const tenantId = c.get('tenantId');

    // A-16 — one parallel batch (identity / brand / secrets / overrides)
    // replacing four serial awaits. Only API requests consume these (email
    // sends + AI), so page/asset requests skip the D1 reads entirely. A route
    // that learns its tenant inside the handler resolves its own email service
    // with `services.emailFor(tenantId)` instead (see tenant-email-resolver.ts).
    const emailCfgFor = tenantId && c.req.path.startsWith('/api/') ? tenantId : undefined;
    let emailCfg: LoadedEmailConfig = { dbSecrets: {} };
    // The email free-tier pre-flight (below) needs the tenant's plan tier.
    // `tenantTier` is only populated in session-context by the public/
    // fixed-tenant tenant-routing resolvers (server/features/tenant-routing) —
    // JWT-authenticated saas API requests never set it (see jwtAuthMiddleware
    // in server/index.ts), so resolve it here once per request, under the same
    // /api/ gate as emailCfg, whenever the usage-quota guard is active.
    let tenantTierForQuota: string | undefined = c.get('tenantTier');
    // The same row also answers the AI entitlement (`isPaidPlan` needs the
    // status, not just the tier). Null wherever it was not read — a session
    // tier carries no status, and null is deliberately NOT an entitlement.
    let tenantPlan: TenantPlan | null = null;
    if (emailCfgFor) {
        // Its own key, NOT the `secrets:` one — the shapes differ, so they
        // cannot share an entry; see loadEmailSecrets for where the shared
        // decrypt actually happens.
        emailCfg = await memoOnce(c.env, `email-cfg:${emailCfgFor}`, () => loadTenantEmailConfig(c.env, emailCfgFor));
        if (!tenantTierForQuota && c.var.profile.hasUsageQuota) {
            tenantPlan = await memoOnce(c.env, `plan:${emailCfgFor}`, () => readTenantPlan(c.env.DB, emailCfgFor)).catch(() => null);
            tenantTierForQuota = tenantPlan?.tier;
        }
    }

    // One place decides own-vs-platform Resend + branded renderer, shared with
    // non-request contexts (workflows/scheduled) via assembleTenantEmailService.
    const humanVerified = buildHumanVerifier(c);
    const emailOptions = humanVerified ? { humanVerified } : {};
    const buildEmailService = () => assembleTenantEmailService(c.env, emailCfg, c.get('tenantId'), buildPlanQuota(), tenantTierForQuota, emailOptions);

    // Build the core->portal outbox sink, gated on the SYNC_QUEUE producer
    // binding — the transport itself. No queue → no sink → append() no-ops:
    // standalone never accumulates dead rows, and a misconfigured saas deploy
    // (queue binding missing) fails loudly-by-absence instead of silently
    // queueing rows nothing will ever publish. (The portal Service Binding was
    // retired after the queue migration — the old drain POST was its last
    // functional use; saas-mode detection now reads APP_MODE.)
    // On every append() the freshly-inserted row is pushed to the queue via
    // executionCtx.waitUntil (zero user-facing latency). A send failure is
    // swallowed — the row stays `pending` and the cron sweeper republishes it.
    // AuthService / TeamService stay ignorant of the queue: they only see the
    // UserSyncOutbox.append seam.
    const buildOutbox = (): OutboxService | undefined => {
        const queue = c.env.SYNC_QUEUE;
        if (!queue) return undefined;
        return new OutboxService(c.env.DB, (row) => {
            c.executionCtx.waitUntil(
                publishRow(c.env.DB, queue, row).catch(() => {
                    /* send failed — row stays pending; the sweeper handles it */
                }),
            );
        });
    };

    // Free-tier usage-quota guard, gated on the deployment profile (SaaS only —
    // see hasUsageQuota in deployment-profile.ts). Standalone gets `undefined`,
    // so every consuming service's `this.planQuota?.` optional-chain calls
    // no-op and creation stays unlimited by construction, not by a branch
    // here. Every inspection-creation path is guarded: InspectionCoreService
    // (create/clone/reinspection), BookingService (public self-serve
    // booking), ConciergeService (agent-submitted booking), and
    // InspectionRequestService (multi-service request + append-a-sub-inspection).
    const buildPlanQuota = (): PlanQuotaGuard | undefined => {
        if (!c.var.profile.hasUsageQuota) return undefined;
        return new PlanQuotaGuard(c.env.DB, { enforced: true, billingPortalUrl: c.var.profile.billingPortalUrl, aiCaps: tenantAiCapsLoader(c.env.DB) });
    };
    return { tenantId, emailCfg, emailCfgFor, tenantPlan, tenantTierForQuota, humanVerified, buildEmailService, buildOutbox, buildPlanQuota };
}
