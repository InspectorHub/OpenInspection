// Number buying + toll-free verification provisioning for TelnyxComplianceProvider.
// Split out of ./telnyx-compliance.ts at the 400-line ceiling. The four methods
// were `private` on the class; they are standalone functions here taking the
// SDK client as their first argument, and the class delegates to them.
// Behavior-preserving move: no logic changed, only the module boundary.
import type {
    ComplianceSnapshot,
    ProvisionInput,
} from '../compliance-provider';
import type { ComplianceRow, ComplianceStateStore } from '../compliance-state-store';
import type { TelnyxComplianceClient } from './telnyx-compliance-support';
import { BRAND_COUNTRY } from './telnyx-compliance-support';

/**
 * Search a US SMS-capable DID and order it into the messaging profile, then
 * persist (provisionedNumber, provisionedNumberSid) BEFORE returning — so a
 * crash after the order resumes by assigning, not re-buying.
 *   search → availablePhoneNumbers.list (filter country_code/features/limit;
 *            areaCode → national_destination_code)
 *   buy    → numberOrders.create (messaging_profile_id ties it to the profile)
 */
export async function buyNumber(
    client: TelnyxComplianceClient,
    tenantId: string,
    areaCode: string | undefined,
    messagingProfileId: string,
    store: ComplianceStateStore,
): Promise<ComplianceRow> {
    const available = await client.availablePhoneNumbers.list({
        filter: {
            country_code: BRAND_COUNTRY,
            features: ['SMS'],
            limit: 1,
            ...(areaCode ? { national_destination_code: areaCode } : {}),
        },
    });
    const phone = available.data?.[0]?.phone_number;
    if (!phone) throw new Error('No available Telnyx numbers for the requested area');

    const order = await client.numberOrders.create({
        phone_numbers: [{ phone_number: phone }],
        messaging_profile_id: messagingProfileId,
    });
    const ordered = order.data?.phone_numbers?.[0];
    const numberSid = ordered?.id ?? order.data?.id;
    const e164 = ordered?.phone_number ?? phone;
    if (!numberSid) throw new Error('Telnyx numberOrders.create returned no phone-number id');

    return store.persist(tenantId, {
        provisionedNumber: e164,
        provisionedNumberSid: numberSid,
    });
}

/** Assign a bought number (E.164) to the campaign (POST /10dlc/phoneNumberCampaigns). */
export async function assignToCampaign(client: TelnyxComplianceClient, campaignId: string, phoneNumber: string): Promise<void> {
    const assigned = await client.messaging10dlc.phoneNumberCampaigns.create({ campaignId, phoneNumber });
    // A success with no phoneNumber echoed back is not a valid assignment —
    // surface it rather than mark senderAttached on a non-assignment.
    if (!assigned.phoneNumber) throw new Error('Telnyx phoneNumberCampaigns.create returned no phoneNumber');
}

/**
 * Business details the toll-free verification filing requires, named for the
 * error message. Empty or whitespace-only counts as missing, and the
 * representative needs a last name because the filing carries first and last
 * separately — duplicating the first name would file a name nobody supplied.
 */
function missingTollfreeBusinessInfo(businessInfo: ProvisionInput['businessInfo']): string[] {
    const present = (v: string | undefined) => Boolean(v?.trim());
    const missing: string[] = [];
    if (!present(businessInfo.legalName)) missing.push('legal name');
    if (!present(businessInfo.address)) missing.push('street address');
    if (!present(businessInfo.city)) missing.push('city');
    if (!present(businessInfo.state)) missing.push('state');
    if (!present(businessInfo.zip)) missing.push('ZIP code');
    if (!present(businessInfo.email)) missing.push('contact email');
    if (!present(businessInfo.contactPhone)) missing.push('contact phone');
    if (!present(businessInfo.website)) missing.push('website');
    const repParts = (businessInfo.repName ?? '').trim().split(/\s+/).filter(Boolean);
    if (repParts.length === 0) missing.push('representative name');
    else if (repParts.length === 1) missing.push('representative last name');
    return missing;
}

/**
 * Idempotent toll-free verification orchestrator. Step ordering:
 *
 *   messaging profile → toll-free number (buy) → TFV submission
 *
 * Each step is guarded by its persisted id (resume-safe). The sp10dlc steps
 * (brand/vetting/campaign/assign) do NOT run on this path. Final
 * complianceStatus after a full run = 'tfv_pending'. 'approved' is set
 * asynchronously by webhook / sync poll (Task 3), never here.
 *
 * The verification filing carries the tenant's own business details
 * verbatim, so incomplete businessInfo refuses the run before anything is
 * created or bought: no placeholder city/state/ZIP, website, contact email
 * or phone is ever substituted for a value the tenant did not supply. A
 * resume whose verification was already submitted (tfvSid persisted) is not
 * re-checked — there is nothing left to submit.
 */
export async function provisionTollfree(client: TelnyxComplianceClient, input: ProvisionInput, store: ComplianceStateStore): Promise<ComplianceSnapshot> {
    const { tenantId, businessInfo, statusCallbackUrl } = input;
    let row = await store.load(tenantId);
    if (!row?.tfvSid) {
        const missing = missingTollfreeBusinessInfo(businessInfo);
        if (missing.length) {
            throw new Error(
                `Telnyx toll-free verification not submitted: business information is incomplete `
                + `(missing ${missing.join(', ')}). Complete the business details and retry; `
                + `no placeholder values are sent to the carrier.`,
            );
        }
    }
    row ??= await store.init(tenantId, 'telnyx');

    // Step 1: messaging profile — the sending container the bought toll-free
    // number is ordered into. Same API call as sp10dlc Step 4.
    if (!row.messagingResourceSid) {
        const mp = await client.messagingProfiles.create({
            name: businessInfo.legalName,
            whitelisted_destinations: [BRAND_COUNTRY],
        });
        const mpId = mp.data?.id;
        if (!mpId) throw new Error('Telnyx messagingProfiles.create returned no id');
        row = await store.persist(tenantId, { messagingResourceSid: mpId });
    }

    // Step 2: buy a toll-free number (guarded on provisionedNumberSid). Persists
    // BEFORE returning so a crash after buy resumes by advancing to TFV, not
    // re-buying — same invariant as sp10dlc buy/assign split.
    if (!row.provisionedNumberSid) {
        row = await buyTollfreeNumber(client, tenantId, row.messagingResourceSid!, store);
    }

    // Step 3: submit toll-free verification. Guarded on tfvSid so a resume does
    // not re-submit. `tfvSid` stores the create response's `id` — that is the
    // path key `requests.retrieve(id)` consumes for sync polling, and the only
    // id present on the `VerificationRequestStatus` shape (the flat
    // `VerificationRequestEgress.verificationRequestId` is absent from the
    // status/retrieve response, so it cannot be the match key).
    if (!row.tfvSid) {
        // Completeness was checked before Step 1, so every field read here is
        // present; the non-null assertions restate that check for the compiler.
        const repParts = businessInfo.repName.trim().split(/\s+/);
        const firstName = repParts[0]!;
        const lastName = repParts.slice(1).join(' ');

        const tfv = await client.messagingTollfree.verification.requests.create({
            businessName: businessInfo.legalName.trim(),
            businessAddr1: businessInfo.address.trim(),
            businessCity: businessInfo.city!.trim(),
            businessState: businessInfo.state!.trim(),
            businessZip: businessInfo.zip!.trim(),
            businessContactEmail: businessInfo.email!.trim(),
            businessContactFirstName: firstName,
            businessContactLastName: lastName,
            businessContactPhone: businessInfo.contactPhone!.trim(),
            corporateWebsite: businessInfo.website!.trim(),
            messageVolume: '10,000',
            useCase: 'Real Estate Services',
            useCaseSummary: 'Inspection scheduling, report delivery, and follow-up notifications for residential and commercial property inspections.',
            optInWorkflow: 'Clients opt in via the inspection booking form when scheduling a property inspection.',
            optInWorkflowImageURLs: [],
            productionMessageContent: 'Your inspection report for [address] is now available. View it at: [link]',
            additionalInformation: '',
            phoneNumbers: [{ phoneNumber: row.provisionedNumber! }],
            ...(statusCallbackUrl ? { webhookUrl: statusCallbackUrl } : {}),
        });

        const tfvSid = tfv.id;
        if (!tfvSid) throw new Error('Telnyx TFV create returned no id');
        row = await store.persist(tenantId, {
            tfvSid,
            complianceStatus: 'tfv_pending',
        });
    }

    return { complianceStatus: row.complianceStatus, rejectionReason: row.rejectionReason ?? null };
}

/**
 * Search a US toll-free SMS-capable number and order it into the messaging
 * profile, then persist (provisionedNumber, provisionedNumberSid) BEFORE
 * returning — so a crash after the order resumes by submitting TFV, not
 * re-buying. Mirrors buyNumber but filters phone_number_type: toll_free and
 * omits national_destination_code (toll-free numbers have no area code).
 */
async function buyTollfreeNumber(
    client: TelnyxComplianceClient,
    tenantId: string,
    messagingProfileId: string,
    store: ComplianceStateStore,
): Promise<ComplianceRow> {
    const available = await client.availablePhoneNumbers.list({
        filter: {
            country_code: BRAND_COUNTRY,
            phone_number_type: 'toll_free',
            features: ['SMS'],
            limit: 1,
        },
    });
    const phone = available.data?.[0]?.phone_number;
    if (!phone) throw new Error('No available Telnyx toll-free numbers');

    const order = await client.numberOrders.create({
        phone_numbers: [{ phone_number: phone }],
        messaging_profile_id: messagingProfileId,
    });
    const ordered = order.data?.phone_numbers?.[0];
    const numberSid = ordered?.id ?? order.data?.id;
    const e164 = ordered?.phone_number ?? phone;
    if (!numberSid) throw new Error('Telnyx numberOrders.create returned no phone-number id for toll-free');

    return store.persist(tenantId, {
        provisionedNumber: e164,
        provisionedNumberSid: numberSid,
    });
}
