import type { createApi } from "~/lib/api-client.server";
import type { LoadContext } from "~/lib/load-context";
import { getCloudflareEnv } from "~/lib/load-context";
import { getDeploymentProfile } from "../../server/lib/deployment-profile";
import { m } from "~/paraglide/messages";
import {
  SMS_COMPLIANCE_FIELD_ORDER,
  toSmsComplianceBusinessInfo,
  validateSmsComplianceBusinessFields,
  type SmsComplianceBusinessField,
  type SmsComplianceFieldError,
} from "~/lib/sms-compliance-business-info";

type Api = ReturnType<typeof createApi>;

/**
 * Start or redo a company's own SMS number registration, for the deployments
 * that file it on the company's behalf. Validates the business details before
 * anything is sent.
 */
export async function runComplianceIntent(
  api: Api,
  context: LoadContext,
  intent: "sms-compliance-provision" | "sms-compliance-resubmit",
  form: FormData,
) {
  const fail = (error: string, field: string | null = null) => ({ intent, ok: false as const, error, field, test: null });

  // Gate: a deployment that files the registration has to exist. The API
  // enforces this too (403 otherwise); this short-circuits a direct POST.
  // Capability, not mode (OI #308).
  if (!getDeploymentProfile(getCloudflareEnv(context)).hasManagedCompliance) {
    return fail(m.settings_comms_managed_saas_only());
  }

  const field = (name: SmsComplianceBusinessField) => {
    const value = form.get(name);
    return typeof value === "string" ? value : "";
  };
  const fields = {
    legalName: field("legalName"),
    address: field("address"),
    repName: field("repName"),
    email: field("email"),
    areaCode: field("areaCode"),
    city: field("city"),
    state: field("state"),
    zip: field("zip"),
    website: field("website"),
    contactPhone: field("contactPhone"),
  };
  const channel: "sp10dlc" | "tollfree" = form.get("channel") === "tollfree" ? "tollfree" : "sp10dlc";

  // Same rules the form validates with: the structured business details are
  // required for toll-free verification, and a supplied website, ZIP or
  // contact phone must be well-formed on either channel.
  const errors = validateSmsComplianceBusinessFields(fields, channel);
  for (const name of SMS_COMPLIANCE_FIELD_ORDER) {
    const code = errors[name];
    if (code) return fail(fieldErrorMessage(name, code), name);
  }

  const businessInfo = toSmsComplianceBusinessInfo(fields);

  const res = await (intent === "sms-compliance-provision"
    ? api.smsAdmin.sms.compliance.provision.$post({ json: { businessInfo, channel } })
    : api.smsAdmin.sms.compliance.resubmit.$post({ json: { businessInfo, channel } }));
  if (!res.ok) {
    const errBody = (await res.json().catch(() => null)) as { error?: string } | null;
    const msg = errBody?.error === "managed_provision_unavailable"
      ? m.settings_comms_managed_provision_unavailable()
      : errBody?.error === "managed_not_configured"
        ? m.settings_comms_managed_not_configured()
        : errBody?.error ?? (intent === "sms-compliance-provision"
          ? m.settings_comms_provision_start_failed()
          : m.settings_comms_resubmit_failed());
    return fail(msg);
  }
  return { intent, ok: true as const, error: null, field: null, test: null };
}

/** Which carrier runs the registration. */
export async function saveManagedProvider(api: Api, form: FormData) {
  const intent = "save-managed-provider";
  const managedProvider: "twilio" | "telnyx" = form.get("managedProvider") === "telnyx" ? "telnyx" : "twilio";
  const res = await api.admin["tenant-config"].$patch({ json: { managedProvider } }).catch(() => null);
  if (!res || !res.ok) {
    return { intent, ok: false as const, error: m.settings_comms_managed_provider_save_error(), field: null, test: null };
  }
  return { intent, ok: true as const, error: null, field: null, test: null };
}

/** Localized message for one wizard field validation failure. */
function fieldErrorMessage(field: SmsComplianceBusinessField, code: SmsComplianceFieldError): string {
  switch (code) {
    case "email": return m.settings_comms_email_invalid();
    case "rep_full_name": return m.settings_comms_rep_full_name_required();
    case "zip": return m.settings_comms_zip_invalid();
    case "website": return m.settings_comms_website_invalid();
    case "contact_phone": return m.settings_comms_contact_phone_invalid();
    case "required":
      switch (field) {
        case "legalName": return m.settings_comms_legal_name_required();
        case "address": return m.settings_comms_business_address_required();
        case "repName": return m.settings_comms_rep_name_required();
        case "email": return m.settings_comms_email_required();
        case "city": return m.settings_comms_city_required();
        case "state": return m.settings_comms_state_required();
        case "zip": return m.settings_comms_zip_required();
        case "website": return m.settings_comms_website_required();
        case "contactPhone": return m.settings_comms_contact_phone_required();
        case "areaCode": return m.settings_mcw_required(); // never required; keeps the switch exhaustive
      }
  }
}
