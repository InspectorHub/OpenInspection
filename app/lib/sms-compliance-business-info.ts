/**
 * Business details collected by the Settings SMS compliance wizard, shared by
 * the form (client-side validation) and the action that forwards them to the
 * compliance API, so the two never disagree about what is required.
 *
 * The structured fields (city, state, ZIP, website, contact phone) are
 * optional for a local 10DLC registration but required for toll-free
 * verification: the carrier filing carries them verbatim, and the toll-free
 * path refuses to submit without them rather than substitute placeholder
 * values. Toll-free also needs a contact email and the representative's full
 * name, because the filing carries first and last name separately.
 */

export type SmsComplianceChannel = "sp10dlc" | "tollfree";

export interface SmsComplianceBusinessFields {
  legalName: string;
  address: string;
  repName: string;
  email: string;
  areaCode: string;
  city: string;
  state: string;
  zip: string;
  website: string;
  contactPhone: string;
}

export type SmsComplianceBusinessField = keyof SmsComplianceBusinessFields;

export type SmsComplianceFieldError =
  | "required"
  | "email"
  | "rep_full_name"
  | "zip"
  | "website"
  | "contact_phone";

/** Field order used when reporting the first validation failure. */
export const SMS_COMPLIANCE_FIELD_ORDER: SmsComplianceBusinessField[] = [
  "legalName",
  "address",
  "repName",
  "email",
  "city",
  "state",
  "zip",
  "website",
  "contactPhone",
  "areaCode",
];

/**
 * Normalize a website the way a person types it ("acme.example.com") into the
 * absolute URL the API schema and the carrier filing expect. Returns null
 * when the value is not a plausible public web address.
 */
export function normalizeWebsite(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!url.hostname.includes(".")) return null;
  return url.toString();
}

/**
 * Normalize a contact phone to E.164, accepting the punctuation people type
 * and a bare 10-digit (or 1-prefixed) US number. Returns null when the value
 * cannot be a phone number in that form.
 */
export function normalizeContactPhone(raw: string): string | null {
  const stripped = raw.trim().replace(/[\s().-]/g, "");
  if (!stripped) return null;
  const candidate = /^\d{10}$/.test(stripped)
    ? `+1${stripped}`
    : /^1\d{10}$/.test(stripped)
      ? `+${stripped}`
      : stripped;
  return /^\+[1-9]\d{6,14}$/.test(candidate) ? candidate : null;
}

export function validateSmsComplianceBusinessFields(
  fields: SmsComplianceBusinessFields,
  channel: SmsComplianceChannel,
): Partial<Record<SmsComplianceBusinessField, SmsComplianceFieldError>> {
  const errors: Partial<Record<SmsComplianceBusinessField, SmsComplianceFieldError>> = {};
  const tollfree = channel === "tollfree";

  if (!fields.legalName.trim()) errors.legalName = "required";
  if (!fields.address.trim()) errors.address = "required";
  if (!fields.repName.trim()) {
    errors.repName = "required";
  } else if (tollfree && fields.repName.trim().split(/\s+/).filter(Boolean).length < 2) {
    errors.repName = "rep_full_name";
  }

  if (!fields.email.trim()) {
    if (tollfree) errors.email = "required";
  } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email.trim())) {
    errors.email = "email";
  }

  if (tollfree && !fields.city.trim()) errors.city = "required";
  if (tollfree && !fields.state.trim()) errors.state = "required";

  if (!fields.zip.trim()) {
    if (tollfree) errors.zip = "required";
  } else if (!/^\d{5}(-\d{4})?$/.test(fields.zip.trim())) {
    errors.zip = "zip";
  }

  if (!fields.website.trim()) {
    if (tollfree) errors.website = "required";
  } else if (!normalizeWebsite(fields.website)) {
    errors.website = "website";
  }

  if (!fields.contactPhone.trim()) {
    if (tollfree) errors.contactPhone = "required";
  } else if (!normalizeContactPhone(fields.contactPhone)) {
    errors.contactPhone = "contact_phone";
  }

  return errors;
}

/**
 * The `businessInfo` object sent to the compliance API: trimmed, website and
 * contact phone normalized, blank optional fields omitted entirely (the API
 * schema treats a present-but-empty optional field as invalid).
 */
export function toSmsComplianceBusinessInfo(fields: SmsComplianceBusinessFields) {
  const website = normalizeWebsite(fields.website);
  const contactPhone = normalizeContactPhone(fields.contactPhone);
  return {
    legalName: fields.legalName.trim(),
    address: fields.address.trim(),
    repName: fields.repName.trim(),
    ...(fields.email.trim() ? { email: fields.email.trim() } : {}),
    ...(fields.areaCode.trim() ? { areaCode: fields.areaCode.trim() } : {}),
    ...(fields.city.trim() ? { city: fields.city.trim() } : {}),
    ...(fields.state.trim() ? { state: fields.state.trim() } : {}),
    ...(fields.zip.trim() ? { zip: fields.zip.trim() } : {}),
    ...(website ? { website } : {}),
    ...(contactPhone ? { contactPhone } : {}),
  };
}
