// server/lib/messaging/providers/telnyx-compliance.ts
//
// TelnyxComplianceProvider — the Telnyx implementation of the ComplianceProvider
// seam (Plan 1), driving the 10DLC provision path on the official `telnyx` SDK
// and persisting through the injected state store. Structural twin of
// TwilioComplianceProvider: idempotent, persist-before-advance, resume-safe.
//
// The constructor takes an ALREADY-BUILT telnyx client. The telnyx SDK is
// edge-native (Stainless): it routes through the global `fetch` with
// `Authorization: Bearer <apiKey>`, so production builds it plainly —
//   new Telnyx({ apiKey })
// (no custom httpClient, unlike twilio-node). Resolver wiring is a later task.
// Tests inject a structural fake recording each resource call.
//
// 10DLC differs from Twilio's ISV flow in two structural ways:
//   - There is NO Trust Hub "customer profile" step. The first persisted status
//     is 'brand_pending' (never 'profile_pending').
//   - Numbers are attached to a campaign by E.164 phone number via
//     phoneNumberCampaigns, not by attaching a number SID to a messaging service.
//
// DRIFT SURFACE — Telnyx field names / resource paths live in this module
// family only (see ./telnyx-compliance-support.ts + ./telnyx-compliance-provisioning.ts).
//
// SCOPE (Task 1): the sp10dlc `provision` path + `webhookUrl`. The `tollfree`
// branch and the verify/parse/sync methods are stubbed to throw until later
// tasks implement them (they exist only to satisfy the interface).

import type {
    ComplianceProvider,
    ComplianceProviderId,
    ComplianceEvent,
    ComplianceSnapshot,
    ProvisionInput,
    WebhookVerifyCtx,
} from '../compliance-provider';
import type { ComplianceStateStore } from '../compliance-state-store';
import { complianceWebhookUrl } from '../../sms/compliance-webhook';
import type { TelnyxComplianceClient, TelnyxWebhookEnvelope } from './telnyx-compliance-support';
import {
    BRAND_COUNTRY, BRAND_ENTITY_TYPE, BRAND_VERTICAL, CAMPAIGN_USECASE,
    VETTING_CLASS, VETTING_EVP_ID, BRAND_EVENT_TYPES, CAMPAIGN_EVENT_TYPES, TFV_EVENT_TYPES,
    isBrandApproved, normalizeCampaignStatus, normalizeTfvStatus, parseMeta,
} from './telnyx-compliance-support';
import { assignToCampaign, buyNumber, provisionTollfree } from './telnyx-compliance-provisioning';
export type { TelnyxComplianceClient } from './telnyx-compliance-support';
import { verifyTelnyxSignature } from '../telnyx';

export class TelnyxComplianceProvider implements ComplianceProvider {
    readonly id: ComplianceProviderId = 'telnyx';

    constructor(private client: TelnyxComplianceClient) {}

    /**
     * Idempotent managed provisioning orchestrator (10DLC). Each step is GUARDED
     * by its persisted id: a step whose id already exists is skipped (resume). A
     * step that throws stops the chain with all prior ids persisted, so a later
     * call resumes from the first missing id. Step ordering follows Telnyx
     * resource dependencies:
     *
     *   brand → vetting → campaign → messaging profile → number(buy + assign)
     *
     * Final complianceStatus after a full run = 'campaign_pending'. 'approved' is
     * set asynchronously by the webhook / sync poll, never here.
     */
    async provision(input: ProvisionInput, store: ComplianceStateStore): Promise<ComplianceSnapshot> {
        const { tenantId, channel, businessInfo, statusCallbackUrl } = input;

        if (channel === 'tollfree') {
            return provisionTollfree(this.client, input, store);
        }

        let row = (await store.load(tenantId)) ?? (await store.init(tenantId, this.id));

        // Step 1: brand registration (per tenant). No Trust Hub profile precedes
        // it — brand creation is the first managed entity, so the first persisted
        // status is 'brand_pending'. statusCallbackUrl is registered as the brand
        // webhook so Telnyx delivers status transitions automatically.
        if (!row.brandSid) {
            const b = await this.client.messaging10dlc.brand.create({
                country: BRAND_COUNTRY,
                displayName: businessInfo.legalName,
                companyName: businessInfo.legalName,
                email: businessInfo.email ?? '',
                entityType: BRAND_ENTITY_TYPE,
                vertical: BRAND_VERTICAL,
                firstName: businessInfo.repName,
                street: businessInfo.address,
                ...(statusCallbackUrl ? { webhookURL: statusCallbackUrl } : {}),
            });
            const brandId = b.brandId;
            if (!brandId) throw new Error('Telnyx brand.create returned no brandId');
            row = await store.persist(tenantId, {
                brandSid: brandId,
                brandStatus: b.identityStatus ?? null,
                complianceStatus: 'brand_pending',
            });
        }

        // Step 2: submit brand vetting — needs brandSid. The vetting id has no
        // Twilio-shaped SID column, so it is stored in providerMeta (JSON). Guarded
        // on the presence of that key so a resume does not re-order vetting.
        if (!parseMeta(row).vettingId) {
            const v = await this.client.messaging10dlc.brand.externalVetting.order(row.brandSid!, {
                evpId: VETTING_EVP_ID,
                vettingClass: VETTING_CLASS,
            });
            const meta = { ...parseMeta(row), vettingId: v.vettingId ?? null };
            row = await store.persist(tenantId, { providerMeta: JSON.stringify(meta) });
        }

        // Step 3: campaign — needs brandSid. campaignBuilder.submit creates the
        // campaign; usecase AGENTS_FRANCHISES.
        if (!row.campaignSid) {
            const c = await this.client.messaging10dlc.campaignBuilder.submit({
                brandId: row.brandSid!,
                usecase: CAMPAIGN_USECASE,
                description: `Inspection notifications for ${businessInfo.legalName}`,
                messageFlow: 'Clients opt in via the inspection booking form.',
                sample1: 'Your inspection report is ready. View it at {{link}}.',
                sample2: 'Reminder: your inspection is scheduled for {{date}}.',
                embeddedLink: true,
                embeddedPhone: false,
                subscriberOptin: true,
                subscriberOptout: true,
                subscriberHelp: true,
                termsAndConditions: true,
                ...(statusCallbackUrl ? { webhookURL: statusCallbackUrl } : {}),
            });
            const campaignId = c.campaignId;
            if (!campaignId) throw new Error('Telnyx campaignBuilder.submit returned no campaignId');
            row = await store.persist(tenantId, {
                campaignSid: campaignId,
                campaignStatus: c.campaignStatus ?? null,
                complianceStatus: 'campaign_pending',
            });
        }

        // Step 4: messaging profile — the sending container the bought number is
        // ordered into.
        if (!row.messagingResourceSid) {
            const mp = await this.client.messagingProfiles.create({
                name: businessInfo.legalName,
                whitelisted_destinations: [BRAND_COUNTRY],
            });
            const mpId = mp.data?.id;
            if (!mpId) throw new Error('Telnyx messagingProfiles.create returned no id');
            row = await store.persist(tenantId, { messagingResourceSid: mpId });
        }

        // Step 5: buy number (guarded on provisionedNumberSid), then assign it to
        // the campaign (guarded separately on senderAttached). Independent markers
        // so a crash between buy and assign resumes by assigning the already-bought
        // number — never re-buying, never orphaning. (Same invariant as Twilio's
        // buy/attach split; here "attach" is the phone↔campaign assignment.)
        if (!row.provisionedNumberSid) {
            row = await buyNumber(this.client, tenantId, businessInfo.areaCode, row.messagingResourceSid!, store);
        }
        if (!row.senderAttached) {
            await assignToCampaign(this.client, row.campaignSid!, row.provisionedNumber!);
            row = await store.persist(tenantId, { senderAttached: true });
        }

        return { complianceStatus: row.complianceStatus, rejectionReason: row.rejectionReason ?? null };
    }

    // --- webhook verify / parse / cron sync ---------------------------------

    /**
     * Telnyx Ed25519 webhook-signature verification. Delegates to the shared
     * verifyTelnyxSignature helper (Ed25519 over `${timestamp}|${rawBody}`, ±300s
     * anti-replay, fail-closed). `ctx.secret` is the base64 Ed25519 public key.
     * The helper already returns false (never throws) on missing headers / bad
     * base64, so missing `telnyx-timestamp` / `telnyx-signature-ed25519` fail closed.
     */
    verifyWebhookSignature(ctx: WebhookVerifyCtx): Promise<boolean> {
        return verifyTelnyxSignature(
            ctx.secret,
            ctx.headers['telnyx-timestamp'] ?? '',
            ctx.rawBody,
            ctx.headers['telnyx-signature-ed25519'] ?? '',
            ctx.nowMs,
        );
    }

    /**
     * Parse a Telnyx compliance-status webhook into a normalized event. Telnyx
     * wraps events as `{ data: { event_type, payload } }`. The `event_type`
     * selects the entity (brand → campaign → tfv detection order, first match
     * wins, mirroring the Twilio provider); `rawStatus` / `entitySid` /
     * `rejectionReason` are pulled from the matching payload fields. Returns null
     * for unparseable bodies and unrecognized event types.
     *
     * NOTE: event_type strings + payload field paths are a best-understanding
     * mapping pending LIVE confirmation — see the BRAND/CAMPAIGN/TFV_EVENT_TYPES
     * docblock at the top of this file.
     */
    parseCallback(_headers: Record<string, string>, rawBody: string): ComplianceEvent | null {
        let env: TelnyxWebhookEnvelope;
        try {
            env = JSON.parse(rawBody) as TelnyxWebhookEnvelope;
        } catch {
            return null; // unparseable body
        }
        const eventType = env.data?.event_type ?? '';
        const payload = env.data?.payload ?? {};

        // Brand branch.
        if (BRAND_EVENT_TYPES.has(eventType)) {
            return {
                entity: 'brand',
                rawStatus: payload.identityStatus ?? '',
                rejectionReason: payload.failureReasons ?? null,
                entitySid: payload.brandId ?? '',
            };
        }
        // Campaign branch.
        if (CAMPAIGN_EVENT_TYPES.has(eventType)) {
            return {
                entity: 'campaign',
                rawStatus: payload.campaignStatus ?? '',
                rejectionReason: payload.failureReasons ?? null,
                entitySid: payload.campaignId ?? '',
            };
        }
        // TFV branch.
        if (TFV_EVENT_TYPES.has(eventType)) {
            return {
                entity: 'tfv',
                rawStatus: payload.verificationStatus ?? '',
                rejectionReason: payload.reason ?? null,
                entitySid: payload.id ?? '',
            };
        }
        return null; // unrecognized event type
    }

    /**
     * Cron-poll fallback: re-read status from Telnyx for a non-terminal managed
     * row and advance the normalized enum. Branches are mutually exclusive
     * (`else if`) and ordered terminal-entity-first so a terminal verdict can't
     * be clobbered:
     *   - TFV (tollfree, terminal): requests.retrieve(tfvSid) → Verified/Rejected.
     *   - Campaign (sp10dlc, terminal): campaign.retrieve(campaignSid). Unlike
     *     Twilio (no campaign REST read), Telnyx exposes the campaign status, so
     *     this advances to approved/rejected directly.
     *   - Brand (sp10dlc, intermediate): brand.retrieve(brandSid). Brand approval
     *     only advances to brand_pending and, per no-regress, NEVER rolls back a
     *     row already at campaign_pending / approved (guarded explicitly AND by the
     *     else-if: a row with a campaignSid never reaches this branch).
     */
    async syncStatus(input: { tenantId: string }, store: ComplianceStateStore): Promise<ComplianceSnapshot> {
        const { tenantId } = input;
        const row = await store.load(tenantId);
        if (!row) return { complianceStatus: 'not_started', rejectionReason: null };

        const updates: Parameters<ComplianceStateStore['persist']>[1] = {};

        if (row.tfvSid) {
            const tfv = await this.client.messagingTollfree.verification.requests.retrieve(row.tfvSid);
            const raw = tfv.verificationStatus ?? '';
            updates.tfvStatus = raw;
            const norm = normalizeTfvStatus(raw);
            if (norm === 'approved') {
                updates.complianceStatus = 'approved';
                updates.rejectionReason = null;
            } else if (norm === 'rejected') {
                updates.complianceStatus = 'rejected';
                updates.rejectionReason = tfv.reason ?? raw;
            }
        } else if (row.campaignSid) {
            const camp = await this.client.messaging10dlc.campaign.retrieve(row.campaignSid);
            const raw = camp.campaignStatus ?? '';
            updates.campaignStatus = raw;
            const norm = normalizeCampaignStatus(raw);
            if (norm === 'approved') {
                updates.complianceStatus = 'approved';
                updates.rejectionReason = null;
            } else if (norm === 'rejected') {
                updates.complianceStatus = 'rejected';
                updates.rejectionReason = camp.failureReasons ?? raw;
            }
            // else: stays campaign_pending (no change).
        } else if (row.brandSid) {
            const brand = await this.client.messaging10dlc.brand.retrieve(row.brandSid);
            const raw = brand.identityStatus ?? '';
            updates.brandStatus = raw;
            // No-regress: brand approval can only set brand_pending, never roll back
            // a row already at campaign_pending / approved.
            if (isBrandApproved(raw)
                && row.complianceStatus !== 'approved'
                && row.complianceStatus !== 'campaign_pending') {
                updates.complianceStatus = 'brand_pending';
            }
        }

        const newStatus = updates.complianceStatus ?? row.complianceStatus;
        const newRejectionReason = 'rejectionReason' in updates
            ? (updates.rejectionReason ?? null)
            : (row.rejectionReason ?? null);
        if (Object.keys(updates).length > 0) await store.persist(tenantId, updates);
        return { complianceStatus: newStatus, rejectionReason: newRejectionReason };
    }

    /** Public compliance-status webhook URL for a tenant slug (single source of truth). */
    webhookUrl(baseUrl: string, tenantSlug: string): string {
        return complianceWebhookUrl(baseUrl, 'telnyx', tenantSlug);
    }
}
