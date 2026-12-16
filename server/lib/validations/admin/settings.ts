import { z } from '@hono/zod-openapi';
import { createApiResponseSchema } from '../shared.schema';
import { isValidTimeZone } from '../../tz';
import { isValidLocale } from '../../locale';
import { DATE_FORMATS, TIME_FORMATS } from '@core/field-ui/shared/display-prefs';
import { DepositPolicySchema } from '../deposit-policy.schema';

/**
 * One rung of the cancellation ladder.
 *
 * A discriminated union, not `{ type, value }`: a bare `value` on a money field
 * carries no unit, so the same 50 is half the price in one arm and fifty cents
 * in the other and nothing objects. Split, "a percent above 100" is a range on
 * a field that only exists in the percent arm — the schema rejects it, and a
 * caller cannot even construct the nonsense in a typed client.
 */
const CancellationFeeSchema = z.discriminatedUnion('type', [
    z.object({
        type: z.literal('percent').describe('Fee expressed as a share of the inspection price.'),
        percent: z.number().min(0).max(100).describe('0-100. Of the PRICE; the resolver caps the charge at what was collected.'),
    }),
    z.object({
        type: z.literal('fixed').describe('Fee expressed as a fixed amount.'),
        amountCents: z.number().int().min(0).describe('Integer cents.'),
    }),
]).openapi('CancellationFee');

/**
 * The ladder itself. Hours only in v1 — see the column comment for why
 * "2 business days" is deferred rather than approximated.
 */
const CancellationPolicySchema = z.object({
    noticeHours: z.number().int().min(0).max(720).openapi({ example: 24 })
        .describe('Notice threshold in hours. Cancelling with at least this much notice is free.'),
    lateFee: CancellationFeeSchema.describe('Charged when the client cancels inside the notice window.'),
    noShowFee: CancellationFeeSchema.describe('Charged when the client does not show. Commonly 100%.'),
    remedy: z.literal('refund').describe("Cash refund. 'credit' toward a future inspection is deferred."),
}).openapi('CancellationPolicy');

/**
 * Validation schema for the branding configuration update.
 */
export const UpdateBrandingSchema = z.object({
    companyName: z.string().trim().min(1, 'Company name is required').max(50).optional().openapi({ example: 'My Inspection Pro' }).describe('Trading name shown to clients on reports, emails and booking pages (1-50 characters)'),
    // `max(120)` rather than companyName's `max(50)`: registered entity names
    // are longer than brands ("Acme Home Inspections of Greater Cincinnati, LLC").
    legalName: z.string().max(120).nullable().optional().openapi({ example: 'Acme Holdings LLC' }).describe('Registered legal entity name, as it appears on the licence. Distinct from companyName (the trading brand). Blank means "same as the company name" and is the correct answer for a sole proprietor. Appears on agreements, signature certificates, invoices and the TCPA disclosure.'),
    primaryColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Invalid hex color').optional().openapi({ example: '#4f46e5' }).describe('Brand colour as a six-digit hex value with a leading #, for example #4f46e5'),
    supportEmail: z.string().email('Invalid email address').optional().openapi({ example: 'support@example.com' }).describe('Support email address shown to clients for questions about their inspection'),
    billingUrl: z.string().url('Invalid URL').or(z.literal('')).optional().openapi({ example: 'https://example.com/billing' }).describe('URL of the company billing page; an empty string clears it'),
    defaultProfileId: z.string().optional().openapi({ example: 'signature' }).describe('Default report appearance profile id (built-in: signature|meridian|terra)'),
    // Sprint 3 S3-2 — gate the customer-driven "Generate repair request"
    // export link on the published report. This is the ONLY repair-feature
    // switch a request may set: `enableRepairList`
    // (`tenant_configs.is_repair_list_enabled`) was removed from this schema,
    // which is what drains the column — `WRITABLE_TENANT_CONFIG_COLUMNS` is
    // derived from these shapes, so an absent field is a refused write.
    enableCustomerRepairExport: z.boolean().optional().openapi({ example: true }).describe('Whether clients may generate a repair request from the published report. When false, that export is refused'),
    // Round-2 backlog #10 — tenant-wide default for the per-inspection
    // paywall introduced in Sprint 1 D-7 (ReportGatePage). When true, every
    // newly created inspection inherits paymentRequired=true. Per-inspection
    // override remains the source of truth at gate time.
    blockUnpaid: z.boolean().optional().openapi({ example: false }).describe('Company default for new inspections: when true, each newly created inspection is marked payment-required. A per-inspection setting still overrides it, and existing inspections are not changed'),
    // Round-2 backlog #10 — tenant-wide default for the per-inspection
    // agreement gate. When true, every newly created inspection inherits
    // agreementRequired=true.
    blockUnsignedAgreement: z.boolean().optional().openapi({ example: false }).describe('Company default for new inspections: when true, each newly created inspection is marked agreement-required. A per-inspection setting still overrides it, and existing inspections are not changed'),
    // Round-2 backlog G3 — extra referral-source labels the
    // tenant wants on the inspection settings dropdown. The seed list of
    // seven values (Realtor / Past Client / …) is hardcoded; this array
    // appends to it. Trimmed entries; max 32 to keep the dropdown usable.
    customReferralSources: z.array(z.string().min(1).max(50)).max(32).optional().openapi({ example: ['Magazine ad', 'Trade show'] }).describe('Extra referral-source labels appended to the built-in list in the inspection referral dropdown. Up to 32 labels of 1-50 characters'),
    // #275 — quick-insert phrases the client can tap into a repair-request note.
    // The caps are LAYOUT constraints, not policy: these render as a wrapping row
    // of inline buttons directly under a 2-row textarea, so a paragraph-length
    // phrase or a twentieth button breaks the row rather than helping anyone.
    // An empty array is valid and meaningful — it is how a tenant turns the
    // buttons off (NULL means "never configured", which shows the defaults).
    repairQuickPhrases: z.array(z.string().min(1).max(40)).max(8).optional().openapi({ example: ['Repair requested', 'Replacement requested'] }).describe('Quick-insert phrases offered under the repair-request note field. Empty array = show no buttons; omit the field to leave the stored list unchanged.'),
    // Workers Paid PDF pipeline opt-in. Default OFF.
    enablePdfPipeline: z.boolean().optional().openapi({ example: false }).describe('Whether report PDFs are rendered by the server-side Browser Run pipeline. Leave false unless that binding is provisioned'),
    // Report PDF print-layout settings. companyAddress is shown
    // in the PDF footer/header; the three booleans gate footer / page-number /
    // inspector-license rendering. All default ON when unset.
    companyAddress: z.string().max(300, 'Company address is too long').or(z.literal('')).nullable().optional().openapi({ example: '123 Main St, Springfield, IL' }).describe('Company mailing address rendered in the report PDF footer/header block.'),
    // #479 — the NC summary-page statement (G.S. 143-151.58(a1)), as the company
    // words it. Free text, stored verbatim and rendered verbatim, never
    // translated. Null (or blank) means "not configured" and the report renders
    // the verbatim statute text as the default. Max 2000: a statement paragraph,
    // not a field for a whole page.
    ncSummaryStatement: z.string().max(2000, 'NC summary statement is too long').or(z.literal('')).nullable().optional().openapi({ example: 'This summary page is not the entire report.' }).describe('Company wording for the North Carolina summary page (G.S. 143-151.58(a1)). Null or blank means not configured and the report renders the verbatim statute text.'),
    pdfShowFooter: z.boolean().optional().openapi({ example: true }).describe('When true, the report PDF renders the company footer block.'),
    pdfShowPageNumbers: z.boolean().optional().openapi({ example: true }).describe('When true, the report PDF renders page numbers.'),
    pdfShowLicense: z.boolean().optional().openapi({ example: true }).describe('When true, the report PDF renders the inspector license number.'),
    // Tenant display timezone (IANA name). Anchors reports, reminders, and
    // calendar events. Validated to a resolvable IANA id; UI constrains it to a
    // <select> of Intl.supportedValuesOf('timeZone').
    defaultTimezone: z.string().refine(isValidTimeZone, 'Invalid timezone').optional().openapi({ example: 'America/New_York' }).describe('Tenant default IANA timezone.'),
    // Tenant default display locale (BCP-47). Drives date/time/number/currency
    // formatting (and later UI language). Validated to a canonicalizable tag;
    // the UI constrains it to a <select> of the supported LOCALE_OPTIONS.
    defaultLocale: z.string().refine((v) => v === '' || isValidLocale(v), 'Invalid locale').optional().openapi({ example: 'es-419' }).describe('Tenant default display locale (BCP-47).'),
    // Tenant transaction/display currency (ISO 4217). Constrained to the
    // supported set; tenant-scoped only (no per-user override).
    currency: z.enum(['USD']).optional().openapi({ example: 'USD' }).describe('Tenant currency (ISO 4217).'),
    // #270 — date/time SHAPE, a separate axis from `defaultLocale`: the locale
    // decides what language "September" is written in, these decide whether the
    // day comes before it and whether 14:30 is spelled 2:30 PM. Tenant-level and
    // NOT nullable — this is the bottom of the resolution chain. `.optional()`
    // with no `.default()`: a default would make an omitted key overwrite a
    // stored preference the caller never mentioned.
    dateFormat: z.enum(DATE_FORMATS).optional().openapi({ example: 'us' }).describe('Tenant default date order (us|iso|eu).'),
    timeFormat: z.enum(TIME_FORMATS).optional().openapi({ example: '12h' }).describe('Tenant default clock (12h|24h).'),
    // IA-100 — whether archiving a contact also revokes the report links they
    // still hold. Off by default; see the column comment for why archiving is
    // treated as list hygiene rather than offboarding.
    archiveRevokesAccess: z.boolean().optional().openapi({ example: false }).describe('Archiving a contact also revokes their live report links.'),
    // Phase B — transient (NOT persisted) acknowledgement that the caller accepts
    // changing the tenant currency while invoices already exist. Without it the
    // save is blocked (409 CURRENCY_CHANGE_NEEDS_CONFIRM); existing invoices keep
    // their snapshot currency, new ones use the new tenant currency.
    confirmCurrencyChange: z.boolean().optional().openapi({ example: true }).describe('Acknowledge changing tenant currency with invoices present.'),
    // The cancellation ladder. `null` clears it back to "no policy configured",
    // which is where every workspace starts and where nothing is ever charged.
    // `.optional()` with NO `.default()`: a default here would make a save that
    // never mentions the policy silently overwrite a configured one.
    //
    // A fee-bearing policy is REFUSED unless the attestation below is on file
    // and still matches. That check reads DB state, so it is not expressible
    // here — it lives in `BrandingService.updateBranding`.
    cancellationPolicy: CancellationPolicySchema.nullable().optional()
        .describe('Cancellation ladder; null clears it. Fees require an attested agreement clause.'),
    // Transient (NOT a column): the id of the agreement template the tenant
    // confirms contains their cancellation clause. Sending it stamps the
    // attestation at that template's CURRENT version; sending null withdraws it.
    // Applied BEFORE the policy in the same request, so enabling fees and
    // attesting can be one save.
    attestCancellationClause: z.string().min(1).nullable().optional()
        .describe("Agreement template id the tenant attests contains their cancellation clause; null withdraws it."),
    // Tier 1 of the booking deposit — the workspace default. `null` clears it
    // back to "no deposit anywhere", which is where every workspace starts.
    // `.optional()` with NO `.default()`, for the same reason the policy above
    // has none: a default would make a save that never mentions the deposit
    // silently wipe a configured one.
    depositPolicy: DepositPolicySchema.nullable().optional()
        .describe('Default deposit taken at booking; null clears it. A service may override or opt out.'),
}).openapi('UpdateBranding');

/**
 * Body schema for PATCH /api/admin/tenant-config — the settings surfaces that
 * write `tenant_configs` columns directly rather than through branding.
 *
 * Lives here rather than inline in the route (CLAUDE.md "Schema location") for
 * a second reason since #292: `lib/tenant-config-write-policy.ts` derives the
 * writable-column allowlist from this shape, and a service may not import a
 * router module. The schema is the fact; the allowlist is a projection of it.
 */
export const TenantConfigPatchSchema = z.object({
    conciergeReviewRequired: z.boolean().optional().describe('Whether agent-submitted bookings require owner/admin approval before the client receives a confirmation link.'),
    blockUnsignedAgreement: z.boolean().optional().describe('Whether clients must sign the inspection agreement before a booking is confirmed.'),
    allowInspectorChoice: z.boolean().optional().describe('Toggle the public inspector-choice dropdown (IA-26)'),
    agreementRetentionYears: z.number().int().min(1).max(99).optional().describe('How many years signed agreements / signatures are retained before the GDPR retention sweep destroys them (Track I-a). Integer 1–99; default 6 ≈ UK simple-contract limitation period.'),
    // min(0), not min(1): zero carries meaning here — it is the tenant
    // instructing indefinite retention, not an empty field.
    reportPdfRetentionYears: z.number().int().min(0).max(99).optional().describe('Years a rendered report PDF is kept before the retention sweep destroys the object and its row. 0 = indefinite (an explicit controller instruction). Default 7 is a disclosed PLATFORM default, not a statutory requirement — see lib/compliance/report-pdf-retention.ts.'),
    reportViewCountingEnabled: z.boolean().optional().describe('Whether this workspace counts report opens. Default false — the legitimate-interests assessment assigns the interest to the company, so the company has to be able to decline it.'),
    offlineMaxDays: z.number().int().min(1).max(365).optional().describe('Days a native client may stay offline before it locks local data. Integer 1-365; default 30.'),
    reviewUrl: z.string().url().max(500).nullish().describe('Track J (#122) — company review link (Google/Yelp/Facebook). null/empty clears it.'),
    smsMode: z.enum(['own', 'managed_dedicated']).optional().describe('Tenant SMS sender mode: your own provider account, or a dedicated registered number. "platform" is reserved for first-party use and is rejected when submitted by a tenant; the shared sender is retired and is rejected too.'),
    companyPhone: z.string().max(40).nullish().describe('Track L — call-back number shown in SMS copy ({{company_phone}}). null/empty clears it.'),
    videoMode: z.enum(['r2', 'stream']).optional().describe('Self-host video backend: r2 (default, free) or stream (requires STREAM binding + customer subdomain).'),
    smsByoProvider: z.enum(['twilio', 'telnyx']).optional().describe('BYO SMS provider selection — which provider adapter to use when smsMode is "own".'),
    managedProvider: z.enum(['twilio', 'telnyx']).optional().describe('Managed-compliance carrier — which ISV provider runs managed provisioning/sweep/webhook when smsMode is "managed_shared"/"managed_dedicated". Separate from smsByoProvider.'),
    emailByoProvider: z.enum(['resend', 'sendgrid', 'postmark', 'mailgun']).optional().describe('BYO email provider — which adapter to use when email mode is "own".'),
    bookingSlotMode: z.enum(['open', 'fixed']).optional().describe('Public booking slot grid mode: open (clock-aligned) or fixed (window-aligned).'),
    bookingSlotIntervalMin: z.union([z.literal(15), z.literal(30), z.literal(60)]).optional().describe('Slot grid step in minutes.'),
    holidayRegion: z.union([
        z.literal('US'),
        z.string().regex(/^US-[A-Z]{2}$/),
        z.null(),
    ]).optional().describe('Holiday catalog region. null disables the catalog.'),
    holidayPublicPolicy: z.enum(['open', 'block', 'advisory']).optional().describe('Public booking holiday policy.'),
    holidayInternalPolicy: z.enum(['advisory', 'block']).optional().describe('Internal scheduling holiday policy.'),
    bookingConflictPolicy: z.enum(['advisory', 'block']).optional().describe('Double-booking policy for internal scheduling: advisory warns, block refuses the write.'),
    legalMode: z.enum(['hosted', 'custom']).optional().describe('Privacy/Terms source.'),
    customPrivacyUrl: z.string().url().max(500).nullish().describe('Custom Privacy URL; required with customTermsUrl when legalMode=custom. null clears.'),
    customTermsUrl: z.string().url().max(500).nullish().describe('Custom Terms URL; required with customPrivacyUrl when legalMode=custom. null clears.'),
    privacyBody: z.string().max(50_000).nullish().describe('Hosted Privacy body override; null/empty clears to template.'),
    termsBody: z.string().max(50_000).nullish().describe('Hosted Terms body override; null/empty clears to template.'),
}).openapi('TenantConfigPatch');

/**
 * Body schema for PATCH /api/admin/communication.
 *
 * `googleOAuthMode` is NOT a `tenant_configs` column — it is merged into the
 * `integration_config` JSON by a separate service call. It stays in the schema
 * because the endpoint accepts it; the write allowlist filters it out on the
 * only ground that matters (it is not a column).
 */
export const CommunicationPatchSchema = z.object({
    senderEmail:          z.string().nullable().describe('From: address, or null to clear.'),
    replyTo:              z.string().nullable().describe('Reply-To: address, or null to clear.'),
    emailMode:            z.enum(['platform', 'own']),
    senderDisplayName:    z.string().nullable(),
    pointOfContact:       z.enum(['inspector', 'company']),
    googleOAuthMode:      z.enum(['platform', 'own']).optional(),
}).openapi('CommunicationPatch');

/**
 * Body schema for PUT /api/team/defaults (Design System 0520 subsystem C P10.2).
 * Deliberately NOT `.openapi()`-registered: it was an inline, unnamed schema
 * before it moved here, and naming it now would change the published document.
 */
export const TeamDefaultsSchema = z.object({
    teamModeDefault:          z.boolean().optional().describe('Company-wide default for team mode, the setting that enables a lead inspector plus helpers on inspections. Stored on the team page defaults; it is read and written there, and sending nothing leaves it unchanged.'),
    newInspectorsViewAll:     z.boolean().optional().describe('Whether an inspector invited from now on can see every inspection in the company (true, the default) or only the inspections assigned to them (false). It is applied when an invite is created, only if the invite does not say otherwise; existing members and pending invites keep what they have, and sending nothing leaves it unchanged.'),
});

/**
 * Body schema for inspector-facing PUT /api/admin/stripe-connect.
 * Validates the account ID matches Stripe's `acct_*` format.
 */
export const StripeConnectAccountSchema = z.object({
    accountId: z.string().regex(/^acct_[a-zA-Z0-9]{10,}$/, 'Invalid Stripe account ID — must look like acct_xxxxx').openapi({ example: 'acct_1AbCdEfGhIjKlMnO' }).describe('Stripe Connect account id in the form acct_ followed by at least 10 letters or digits. Must be the company\'s own Stripe account'),
}).openapi('StripeConnectAccount');

/**
 * What the settings panel needs to know about the cancellation attestation.
 *
 * `current` is NOT a stored column. It is
 * `BrandingService.getCancellationAttestation() !== null`, which re-checks the
 * attested version against the agreement's version at the moment it is asked —
 * so an agreement edited after the attestation reads as no longer attested.
 *
 * ⚠️ It is computed on the SERVER and shipped, rather than left for the panel to
 * derive from the raw columns plus the agreement list. Deriving it client-side
 * would put a second copy of the invalidation rule somewhere that has to
 * remember to run it, which is exactly what the service comment says this design
 * avoids: the check cannot be forgotten because it is evaluated where the answer
 * is used. Two copies of it would eventually disagree, and the one the fee gate
 * reads is not the one the panel shows.
 *
 * `everAttested` is the raw timestamp being present, and it is a separate fact:
 * together the two distinguish "never confirmed" from "confirmed, then the
 * agreement changed" — which need different words in front of a person.
 */
/* Not exported: only `BrandingResponseSchema` below composes it, and an exported
   symbol nothing imports is what `gate -- deadcode` counts. */
const CancellationClauseStateSchema = z.object({
    current: z.boolean().describe('The attestation exists AND still matches the agreement version.'),
    everAttested: z.boolean().describe('An attestation was recorded at some point, valid or not.'),
    agreementId: z.string().nullable().describe('Agreement template the attestation names, if any.'),
}).openapi('CancellationClauseState');

export const BrandingResponseSchema = createApiResponseSchema(z.object({
    branding: z.object({
        companyName: z.string(),
        primaryColor: z.string(),
        logoUrl: z.string().nullable(),
        supportEmail: z.string(),
        billingUrl: z.string().nullable(),
        defaultTimezone: z.string().describe('Tenant default IANA timezone (e.g. America/New_York); UTC when unset.'),
        defaultLocale: z.string().describe('Tenant default display locale (BCP-47, e.g. es-419); en-US when unset.'),
        currency: z.string().describe('Tenant currency (ISO 4217, e.g. USD); USD when unset.'),
        dateFormat: z.string().describe('Tenant default date order (us|iso|eu); us when unset.'),
        timeFormat: z.string().describe('Tenant default clock (12h|24h); 12h when unset.'),
        archiveRevokesAccess: z.boolean().optional()
            .describe('Whether archiving a contact also revokes the report links they still hold. False by default: archiving is list hygiene, not offboarding.'),
        cancellationPolicy: CancellationPolicySchema.nullable().optional()
            .describe('The tenant cancellation ladder, or null when none is configured.'),
        cancellationClause: CancellationClauseStateSchema.optional()
            .describe('Whether the agreement-clause attestation the fee gate reads is currently valid.'),
    }),
})).openapi('BrandingResponse');

// handoff-decisions §1 — attention thresholds (in hours, 1..720 = 30 days max)
export const AttentionThresholdsSchema = z.object({
    agreement_unsigned_h: z.number().int().min(1).max(720).describe('Hours after an inspection is created without a signed agreement before it appears in Needs Attention (1-720)'),
    invoice_overdue_h:    z.number().int().min(1).max(720).describe('Hours past its due date that an unpaid, unvoided invoice may go before its inspection appears in Needs Attention (1-720)'),
    report_unpublished_h: z.number().int().min(1).max(720).describe('Hours after creation before a completed inspection whose report is not yet published appears in Needs Attention (1-720)'),
}).openapi('AttentionThresholds');

export const AttentionThresholdsResponseSchema = z.object({
    success: z.literal(true),
    data: z.object({ thresholds: AttentionThresholdsSchema }),
}).openapi('AttentionThresholdsResponse');

export const ATTENTION_THRESHOLDS_DEFAULTS = {
    agreement_unsigned_h: 72,
    invoice_overdue_h:    72,
    report_unpublished_h: 72,
} as const;

// Round-2 backlog #2 — per-tenant default for the
// inspection dashboard column visibility set. The actual id whitelist lives
// in server/lib/dashboard-columns.ts; we constrain length here so a malicious
// payload can't blow up the JSON envelope, but accept any string id and
// drop unknown ones server-side via `normalizeDashboardColumns`.
export const DashboardColumnPrefsSchema = z.object({
    columns: z.array(z.string().min(1).max(64)).max(64)
        .openapi({ example: ['propertyAddress', 'clientName', 'date', 'price'] }).describe('Ordered ids of the columns the inspection dashboard shows by default for the company. Ids the server does not recognise are dropped when the preference is saved.'),
}).openapi('DashboardColumnPrefs');

export const DashboardColumnPrefsResponseSchema = z.object({
    success: z.literal(true),
    data: z.object({ columns: z.array(z.string()) }),
}).openapi('DashboardColumnPrefsResponse');
