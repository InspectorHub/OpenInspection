// Telnyx SDK types, status normalizers, webhook event sets and provisioning
// constants for TelnyxComplianceProvider. Split out of ./telnyx-compliance.ts
// at the 400-line ceiling. Behavior-preserving move: no logic changed, only
// the module boundary — the provider class imports everything back from here.
import type { ComplianceRow } from '../compliance-state-store';

// ---------------------------------------------------------------------------
// Minimal structural type of the telnyx SDK surface the provider uses. The real
// `new Telnyx(...)` client structurally satisfies these names (return types are
// the SDK's thenable APIPromise, assignable to Promise); the resolver casts it
// to this type. Tests inject a fake of the same shape.
//   - messaging10dlc.brand.create                → POST /10dlc/brand        → TelnyxBrand
//   - messaging10dlc.brand.externalVetting.order → POST /10dlc/brand/{id}/externalVetting
//   - messaging10dlc.campaignBuilder.submit      → POST /10dlc/campaignBuilder → TelnyxCampaignCsp
//   - messagingProfiles.create                   → POST /messaging_profiles
//   - availablePhoneNumbers.list                 → GET  /available_phone_numbers
//   - numberOrders.create                        → POST /number_orders
//   - messaging10dlc.phoneNumberCampaigns.create → POST /10dlc/phoneNumberCampaigns
// ---------------------------------------------------------------------------
interface TelnyxBrandResult { brandId?: string; identityStatus?: string }
interface TelnyxVettingResult { vettingId?: string }
interface TelnyxCampaignResult { campaignId?: string; campaignStatus?: string }
interface TelnyxMessagingProfileResult { data?: { id?: string } }
interface TelnyxAvailableNumbersResult { data?: Array<{ phone_number?: string }> }
interface TelnyxNumberOrderResult {
    data?: { id?: string; phone_numbers?: Array<{ id?: string; phone_number?: string }> };
}
interface TelnyxPhoneNumberCampaignResult { phoneNumber?: string; assignmentStatus?: string }
// VerificationRequestEgress is flat (no .data wrapper). Both `id` and
// `verificationRequestId` are required on the real type; we persist `id` as
// `tfvSid` because `requests.retrieve(id)` keys on it and the retrieve/status
// response (`VerificationRequestStatus`) carries only `id`, not
// `verificationRequestId`.
interface TelnyxTfvResult { id?: string; verificationRequestId?: string; verificationStatus?: string }

// --- syncStatus retrieve return shapes (pinned from node_modules/telnyx) ----
// All three retrieve responses are FLAT (no `.data` wrapper) — unlike
// messagingProfiles.create / numberOrders.create which ARE `.data`-wrapped.
//   brand.retrieve(brandID)        → BrandRetrieveResponse extends TelnyxBrand
//       → { brandId?, identityStatus?: BrandIdentityStatus, failureReasons? }
//   campaign.retrieve(campaignID)  → TelnyxCampaignCsp
//       → { campaignId, campaignStatus?, failureReasons? }
//   requests.retrieve(id)          → VerificationRequestStatus
//       → { id, verificationStatus: TfVerificationStatus, reason? }
interface TelnyxBrandStatusResult { brandId?: string; identityStatus?: string; failureReasons?: string | null }
interface TelnyxCampaignStatusResult { campaignId?: string; campaignStatus?: string; failureReasons?: string | null }
interface TelnyxTfvStatusResult { id?: string; verificationStatus?: string; reason?: string | null }

export interface TelnyxComplianceClient {
    messaging10dlc: {
        brand: {
            create(body: Record<string, unknown>): Promise<TelnyxBrandResult>;
            externalVetting: {
                order(brandID: string, body: { evpId: string; vettingClass: string }): Promise<TelnyxVettingResult>;
            };
            retrieve(brandID: string): Promise<TelnyxBrandStatusResult>;
        };
        campaign: {
            retrieve(campaignID: string): Promise<TelnyxCampaignStatusResult>;
        };
        campaignBuilder: {
            submit(body: Record<string, unknown>): Promise<TelnyxCampaignResult>;
        };
        phoneNumberCampaigns: {
            create(body: { campaignId: string; phoneNumber: string }): Promise<TelnyxPhoneNumberCampaignResult>;
        };
    };
    messagingProfiles: {
        create(body: { name: string; whitelisted_destinations: string[] }): Promise<TelnyxMessagingProfileResult>;
    };
    availablePhoneNumbers: {
        list(query: { filter: Record<string, unknown> }): Promise<TelnyxAvailableNumbersResult>;
    };
    numberOrders: {
        create(body: {
            phone_numbers: Array<{ phone_number: string }>;
            messaging_profile_id?: string;
        }): Promise<TelnyxNumberOrderResult>;
    };
    messagingTollfree: {
        verification: {
            requests: {
                create(body: Record<string, unknown>): Promise<TelnyxTfvResult>;
                retrieve(id: string): Promise<TelnyxTfvStatusResult>;
            };
        };
    };
}

// ---------------------------------------------------------------------------
// Normalized status mapping (real Telnyx enums → ComplianceStatus). The raw
// enum values are pinned from node_modules/telnyx; the normalized targets are
// the ComplianceStatus union. `approved`/`rejected` are terminal and only set
// at the terminal entity (campaign for sp10dlc, tfv for tollfree).
// ---------------------------------------------------------------------------

// TfVerificationStatus = 'Verified'|'Rejected'|'Waiting For Vendor'|
//   'Waiting For Customer'|'Waiting For Telnyx'|'In Progress'.
export function normalizeTfvStatus(raw: string): 'approved' | 'rejected' | 'tfv_pending' {
    if (raw === 'Verified') return 'approved';
    if (raw === 'Rejected') return 'rejected';
    return 'tfv_pending';
}

// BrandIdentityStatus = 'VERIFIED'|'UNVERIFIED'|'SELF_DECLARED'|'VETTED_VERIFIED'.
// Brand approval advances toward the campaign step but is NOT terminal — it can
// only ever set `brand_pending` (the campaign is the terminal sp10dlc entity),
// and per no-regress it must never roll back a row already at campaign_pending /
// approved. UNVERIFIED / SELF_DECLARED stay brand_pending. There is no brand
// identity value that maps to `rejected`.
export function isBrandApproved(raw: string): boolean {
    return raw === 'VERIFIED' || raw === 'VETTED_VERIFIED';
}

// campaignStatus = 'TCR_PENDING'|'TCR_SUSPENDED'|'TCR_EXPIRED'|'TCR_ACCEPTED'|
//   'TCR_FAILED'|'TELNYX_ACCEPTED'|'TELNYX_FAILED'|'MNO_PENDING'|'MNO_ACCEPTED'|
//   'MNO_REJECTED'|'MNO_PROVISIONED'|'MNO_PROVISIONING_FAILED'.
// CHOSEN `approved` SET (LIVE-tunable): { MNO_PROVISIONED, MNO_ACCEPTED } — both
// mean the mobile network operator has accepted/provisioned the campaign, i.e.
// it is operational on the carrier. TELNYX_ACCEPTED / TCR_ACCEPTED are EARLIER
// pipeline (Telnyx- / registry-level) acceptance and are intentionally NOT
// treated as operational. `rejected` = any *_FAILED / MNO_REJECTED / TCR_SUSPENDED
// / TCR_EXPIRED. Everything else stays campaign_pending.
const CAMPAIGN_APPROVED = new Set(['MNO_PROVISIONED', 'MNO_ACCEPTED']);
const CAMPAIGN_REJECTED = new Set([
    'TCR_FAILED', 'TELNYX_FAILED', 'MNO_REJECTED', 'MNO_PROVISIONING_FAILED', 'TCR_SUSPENDED', 'TCR_EXPIRED',
]);
export function normalizeCampaignStatus(raw: string): 'approved' | 'rejected' | 'campaign_pending' {
    if (CAMPAIGN_APPROVED.has(raw)) return 'approved';
    if (CAMPAIGN_REJECTED.has(raw)) return 'rejected';
    return 'campaign_pending';
}

// ---------------------------------------------------------------------------
// Webhook event_type → normalized entity. The Telnyx webhook payloads are NOT
// SDK-modeled (webhook events have no type in node_modules/telnyx), so these
// event_type strings + payload field paths are a BEST-UNDERSTANDING mapping
// based on Telnyx's documented entity-status webhook naming.
//
// !!! LIVE-CONFIRMATION REQUIRED !!! Before the managed path is activated, the
// exact event_type strings AND the payload field paths (brandId / identityStatus
// / failureReasons, campaignId / campaignStatus / failureReasons, id /
// verificationStatus / reason) MUST be confirmed against the live Telnyx webhook
// docs / a real captured event. The whole managed path is LIVE-gated; these
// mock fixtures prove the parse logic, LIVE confirms the strings.
// ---------------------------------------------------------------------------
export const BRAND_EVENT_TYPES = new Set(['brand.status.updated', 'brand.update']);
export const CAMPAIGN_EVENT_TYPES = new Set(['campaign.status.updated', 'campaign.update']);
export const TFV_EVENT_TYPES = new Set(['tollfree_verification.updated', 'verification_request.update']);

interface TelnyxWebhookPayload {
    brandId?: string;
    identityStatus?: string;
    campaignId?: string;
    campaignStatus?: string;
    id?: string;
    verificationStatus?: string;
    failureReasons?: string | null;
    reason?: string | null;
}
export interface TelnyxWebhookEnvelope {
    data?: { event_type?: string; payload?: TelnyxWebhookPayload };
}

// External vetting order defaults. evpId names the external vetting provider
// (e.g. AEGIS) and vettingClass the requested classification; neither is carried
// by businessInfo. These literal defaults are NOT secrets — they are public
// Telnyx enum values — but a managed deployment may want them configurable.
export const VETTING_EVP_ID = 'AEGIS';
export const VETTING_CLASS = 'STANDARD';

// Home-inspection businesses register under the real-estate vertical with a
// for-profit private entity type. businessInfo cannot supply EIN / structured
// address / stock info, so the rest are sensible literal defaults (see report).
export const BRAND_ENTITY_TYPE = 'PRIVATE_PROFIT';
export const BRAND_VERTICAL = 'REAL_ESTATE';
export const BRAND_COUNTRY = 'US';
export const CAMPAIGN_USECASE = 'AGENTS_FRANCHISES';

export function parseMeta(row: ComplianceRow): Record<string, unknown> {
    if (!row.providerMeta) return {};
    try {
        const parsed = JSON.parse(row.providerMeta);
        return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
        return {};
    }
}
