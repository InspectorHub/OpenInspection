import { z } from '@hono/zod-openapi';
import { createApiResponseSchema } from '../shared.schema';

/**
 * Round-2 backlog G1 — Property Facts strip payload.
 * Six structured fields. All optional so inspectors can fill them in over
 * time. `null` clears a field; omitted = leave existing value untouched.
 *
 * `yearBuilt`, `sqft`, `bedrooms`, `bathrooms` and `foundationType` map to
 * dedicated columns on `inspections`. `lotSize` maps to the `lot_size`
 * column on `inspections`.
 */
export const PropertyFactsSchema = z.object({
    yearBuilt:      z.number().int().min(1800).max(2100).nullable().optional().openapi({ example: 1990 }).describe('Year the building was built.'),
    sqft:           z.number().int().min(0).max(1_000_000).nullable().optional().openapi({ example: 1800 }).describe('Building floor area in square feet.'),
    foundationType: z.enum(['basement', 'slab', 'crawlspace', 'other']).nullable().optional().openapi({ example: 'basement' }).describe('Type of foundation under the building, shown in the Property Facts strip.'),
    lotSize:        z.string().max(50).nullable().optional().openapi({ example: '0.25 acres' }).describe('Size of the lot as free text including its unit, for example 0.25 acres or 10,000 sqft; it is stored without parsing.'),
    bedrooms:       z.number().int().min(0).max(50).nullable().optional().openapi({ example: 3 }).describe('Number of bedrooms in the building.'),
    bathrooms:      z.number().min(0).max(50).nullable().optional().openapi({ example: 2.5 }).describe('Number of bathrooms in the building; half baths are written as .5.'),
    unit:           z.string().max(120).nullable().optional().openapi({ example: 'Suite 200' }).describe('Unit / suite designation for the subject property (maps to the inspections.unit column). Null on properties with no unit.'),
    county:         z.string().max(120).nullable().optional().openapi({ example: 'Travis County' }).describe('County the subject property sits in (maps to the inspections.county column). Autofilled at intake; editable in the Property Facts strip.'),
    // Commercial PCA Phase T — tier elevation from the editor. Validated
    // against REPORT_TIERS; never accepted un-validated (CLAUDE.md Input
    // Validation Rules).
    reportTier:     z.enum(['light_commercial', 'full_pca']).nullable().optional().openapi({ example: 'light_commercial' }).describe('Commercial report tier: light_commercial or full_pca. Null falls back to the resolver default.'),
    // Commercial PCA Phase T — commercial subtype capture. Plain text, not an
    // enum: the 6 locked platform ids (office/retail/hospitality/industrial/
    // institutional/mixed-use) cover the common case, but org-custom subtypes
    // also live here (commercial_subtypes table), so this is deliberately
    // permissive rather than a hard-rejecting z.enum.
    commercialSubtype: z.string().max(64).nullable().optional().openapi({ example: 'office' }).describe('Commercial subtype id (platform id or org-custom). Only meaningful when propertyType = commercial.'),
}).openapi('PropertyFacts');

// Write-only superset of PropertyFactsSchema. The `metadata` envelope carries
// non-dedicated commercial subtype-preset fields (nra, floorCount,
// occupancyClass, sprinklered, gla, parkingSpaces, roomCount, clearHeight,
// dockCount, ...). Open-ended id set (org-custom subtypes exist — see the
// commercial_subtypes table), so a bounded record of primitives rather than a
// per-id enum. Merged into inspections.property_facts by updatePropertyFacts;
// null clears a key. The read schema stays strict (no metadata) so responses
// never leak the raw envelope shape. See design doc
// 2026-07-13-oi-property-facts-commercial-persist.
const PropertyFactValue = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export const PropertyFactsWriteSchema = PropertyFactsSchema.extend({
    metadata: z.record(z.string(), PropertyFactValue).optional()
        .describe('Non-dedicated commercial subtype-preset fields, merged into the property_facts JSON envelope. null clears a key.'),
}).openapi('PropertyFactsWrite');

export const PropertyFactsResponseSchema = createApiResponseSchema(PropertyFactsSchema).openapi('PropertyFactsResponse');

/**
 * Sprint 3 S3-1 — POST /api/inspections/:id/property-facts/autofill
 * Body: free-text address. Server-side proxy hits Estated.io public-records
 * API and returns a normalised PropertyFacts payload (or `null` + reason
 * code when the provider can't supply data — graceful degrade pattern).
 */
export const PropertyFactsAutofillRequestSchema = z.object({
    addressString: z.string().min(5, 'Address is too short').max(200).describe('Full street address to look up in public property records. The lookup result is returned for the inspector to review and is not saved by this call.'),
}).openapi('PropertyFactsAutofillRequest');

export const PropertyFactsAutofillResponseSchema = z.object({
    success: z.literal(true),
    data: z.object({
        facts:  PropertyFactsSchema.nullable(),
        source: z.enum(['estated', 'manual_required']),
        reason: z.enum(['NO_API_KEY', 'NOT_FOUND', 'PROVIDER_ERROR']).optional(),
    }),
}).openapi('PropertyFactsAutofillResponse');

// Round-2 F1 — recipient list returned by GET /api/inspections/:id/recipients.
const InspectionRecipientSchema = z.object({
  contactId: z.string().nullable(),
  name:      z.string(),
  role:      z.enum(['client', 'agent_buyer', 'agent_listing']),
  email:     z.string().nullable(),
  phone:     z.string().nullable(),
}).openapi('InspectionRecipient');

export const InspectionRecipientsResponseSchema = createApiResponseSchema(
  z.array(InspectionRecipientSchema)
).openapi('InspectionRecipientsResponse');

// Round-2 F3 — People card payload.
const PeopleAgentSchema = z.object({
  id:     z.string(),
  name:   z.string(),
  email:  z.string().nullable(),
  phone:  z.string().nullable(),
  agency: z.string().nullable(),
});

const InspectionPeopleSchema = z.object({
  inspector: z.object({
    id:    z.string(),
    name:  z.string().nullable(),
    email: z.string(),
    phone: z.string().nullable(),
  }).nullable(),
  client: z.object({
    name:  z.string(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
  }).nullable(),
  buyerAgents:   z.array(PeopleAgentSchema),
  listingAgents: z.array(PeopleAgentSchema),
}).openapi('InspectionPeople');

/**
 * The hub's invoice block AS THE SERVICE PRODUCES IT: the ROUTE adds `payUrl` (the
 * tokenized link needs portal-access, which this aggregate deliberately does not
 * depend on) and runs `redactMoney`, which DROPS every `*Cents` key for a caller
 * without the matching money capability — which is why money below is `.optional()`
 * even though the service always computes it. Neither difference is drift, and
 * splitting the schema is what makes the compiler say so.
 */
export const HubInvoiceCoreSchema = z.object({
  id:         z.string().describe('Invoice id'),
  status:     z.string().describe('draft | sent | partial | paid'),
  amountCents: z.number().optional().describe('Invoice total in cents. ABSENT without the companyFinance capability.'),
  // Cumulative amount RECEIVED, not a remaining balance — the remainder is
  // derived against our own authoritative total (`amountCents`), never against
  // an external system's. Null when the invoice is partial but no figure was
  // recorded, which the UI must render as "unknown" rather than as zero.
  amountPaidCents: z.number().nullable().optional().describe('Cumulative amount received in cents; null when unrecorded. ABSENT without the companyFinance capability.'),
  currency:   z.string().optional().describe("ISO 4217 currency snapshot the invoice was created in — what its figures must be formatted in, not the viewer's default."),
  sentAt:     z.string().nullable().describe('ISO sent timestamp'),
  paidAt:     z.string().nullable().describe('ISO paid timestamp'),
});
export type HubInvoiceCore = z.infer<typeof HubInvoiceCoreSchema>;

/** As it reaches the browser: the core plus the pay link the route issues. */
const HubInvoiceSchema = HubInvoiceCoreSchema.extend({
  // IA-34 — the public pay page is token-gated, so a bare `/invoice/:id` is
  // refused. The inspector's "copy pay link" must hand out the SAME tokenized
  // URL the emailed link carries; null when no primary client email exists to
  // bind a token to (the UI hides the action rather than copy a dead link).
  payUrl:     z.string().nullable().describe('Tokenized public pay link, or null when unavailable'),
  payUrlUnavailable: z.enum(['no_client_email', 'link_error']).nullable().optional().describe('Why payUrl is null when a link was due: the primary client has no email, or minting it failed. Null when a link is present or none is due. Only set for callers who hold companyFinance.'),
});

// Issue #111 — single aggregate payload for the `/inspections/:id` hub page.
// One round trip drives six blocks (People / Schedule / Services / Agreement /
// Invoice / Report status). Every field is explicit (no z.any()).
/**
 * Exported so the hub page's helpers can DERIVE their payload type from this
 * schema (`z.infer`) instead of hand-copying its fields. A hand-written mirror
 * silently rots: adding `invoice.payUrl` here left the frontend copy behind
 * until tsc happened to catch it, and an optional field would not have been
 * caught at all. One schema, one type.
 */
export const InspectionHubSchema = z.object({
  inspection: z.object({
    id:                z.string().describe('Inspection identifier'),
    propertyAddress:   z.string().describe('Subject property address'),
    clientName:        z.string().nullable().describe('Denormalized client name cache'),
    clientEmail:       z.string().nullable().describe('Denormalized client email cache'),
    clientPhone:       z.string().nullable().describe('Denormalized client phone cache'),
    clientContactId:   z.string().nullable().describe('contacts.id of the client, when linked'),
    clientLocale:      z.string().nullable().describe("The client's preferred language (contacts.locale), or null. Surfaced so a publish surface can NUDGE toward a courtesy translation; the decision stays explicit and nothing is produced automatically."),
    courtesyTranslationEnabled: z.boolean().describe('Whether this workspace may PRODUCE a courtesy translation. Gates the publish opt-in. It never gates a reader: a translation already delivered stays visible when this is switched off.'),
    status:            z.string().describe('Inspection lifecycle status'),
    // The service has always returned this (it drives the hub's report pill),
    // but the schema omitted it — so the published OpenAPI/MCP contract
    // under-described the payload. Deriving the frontend type from this schema
    // is what surfaced the gap.
    reportStatus:      z.string().describe('Report lifecycle status: in_progress | submitted | published'),
    date:              z.string().nullable().describe('Scheduled inspection date (YYYY-MM-DD)'),
    inspectorId:       z.string().nullable().describe('Assigned inspector users.id'),
    templateId:        z.string().nullable().describe('Selected template id'),
    price:             z.number().optional().describe('Denormalized price cache in cents (authority chain tier 3). ABSENT when the caller lacks the inspectionFees capability (IA-95).'),
    paymentStatus:     z.string().describe('Payment status: unpaid | partial | paid'),
    paymentRequired:   z.boolean().describe('Whether report is payment-gated'),
    agreementRequired: z.boolean().describe('Whether report is agreement-gated'),
    // #506 — whether the inspector signature is auto-applied when the report
    // is published. The hub publish dialog offers the same auto-sign choice
    // the editor's does, so it needs the stored flag for the default.
    autoSignOnPublish: z.boolean().describe('Whether the inspector signature is auto-applied when the report is published.'),
    unlockedAt: z.string().nullable().describe('When the order-wide report gate was manually released; null when still gated.'),
    unlockedByName: z.string().nullable().describe('Who released the gate, resolved to a name for reading.'),
    unlockReason: z.string().nullable().describe('Why the gate was released.'),
    coverPhoto:        z.string().nullable().describe('R2 key of the photo used as the report cover image'),
    referredByAgentId: z.string().nullable().describe('Buyer agent contacts.id'),
    sellingAgentId:    z.string().nullable().describe('Listing agent contacts.id'),
    createdAt:         z.string().nullable().describe('ISO creation timestamp'),
    closingDate:       z.string().nullable().describe('Buyer closing date (YYYY-MM-DD), null when unset'),
    referenceNumber:   z.string().nullable().describe('Operator-facing order reference, null when unset'),
    referralSource:    z.string().nullable().describe('Where the order came from, null when unset'),
    referredByContactId: z.string().nullable().describe('Contact who referred this job (any contact, not only agents); null when unattributed.'),
    referredByName:      z.string().nullable().describe('Display name of the referrer, resolved for the card; null when unattributed or the contact was deleted.'),
  }).describe('Core inspection fields for the hub header'),
  tenantSlug: z.string().describe('Tenant slug, for building /report/:tenantSlug/:id links'),
  people: InspectionPeopleSchema.describe('Inspector + client + agents (reuses the people-card aggregation)'),
  services: z.array(z.object({
    id:        z.string().describe('inspection_services row id'),
    serviceId: z.string().describe('Catalog service this line came from — lets a picker mark what is already booked'),
    name:      z.string().describe('Service name snapshot'),
    priceCents: z.number().optional().describe('Effective line price (priceOverride ?? priceSnapshot). ABSENT without the inspectionFees capability.'),
    priceSnapshot: z.number().optional().describe('Catalog price in cents when the line was added. ABSENT without the inspectionFees capability.'),
    priceOverride: z.number().nullable().optional().describe('Per-inspection price override in cents, or null. ABSENT without the inspectionFees capability.'),
  })).describe('Booked service lines'),
  agreements: z.array(z.object({
    id:   z.string().describe('Agreement template id'),
    name: z.string().describe('Agreement template name'),
  })).describe("Tenant's agreement templates (for a send-agreement dropdown)"),
  agreementRequests: z.array(z.object({
    id:            z.string().describe('agreement_requests row id'),
    status:        z.string().describe('pending | sent | viewed | signed | declined | expired'),
    clientEmail:   z.string().describe('Recipient email'),
    signedAt:      z.string().nullable().describe('ISO sign timestamp, null until signed'),
    createdAt:     z.string().nullable().describe('ISO creation timestamp'),
    agreementName: z.string().nullable().describe('Name of the agreement template this envelope was sent from'),
    signersTotal:  z.number().describe('How many signers the envelope has'),
    signersSigned: z.number().describe('How many of them have signed'),
  })).describe('Agreement requests for this inspection, newest first'),
  invoice: HubInvoiceSchema.nullable().describe('Most recent invoice for the inspection, or null'),
  publishReadiness: z.object({
    ready:         z.boolean().describe('True when every required defect field is filled'),
    blockingCount: z.number().describe('Count of defects blocking publish'),
  }).describe('Report-status gate summary (reuses computePublishReadiness)'),
  reports: z.array(z.object({
    id:     z.string().describe('reports.id'),
    kind:   z.enum(['primary', 'ancillary']).describe("'primary' is the one a client means by \"my report\"; there is exactly one."),
    title:  z.string().describe('Report title, snapshotted from the service line that produced it'),
    status: z.string().describe('in_progress | published'),
    publishedAt: z.string().nullable().describe('ISO instant THIS deliverable went out; null while unpublished'),
    editingAgain: z.boolean().describe('True when a published report is open for editing again ("Edit and republish"): clients still read its latest published version, and its content accepts edits. False while it is published (locked) or a draft.'),
    versionCount: z.number().describe('Signed versions this report owns — part of what deleting it would destroy'),
    latestVersionNumber: z.number().int().nullable().describe('The highest version number this report has signed, or null. Version numbers are monotonic per inspection, so with several reports they have gaps: this, not versionCount, is the "vN" a reader means.'),
    hasContent: z.boolean().describe('Whether its document has been written into ("information you already filled out")'),
    hasNarrative: z.boolean().describe("Whether the inspector has written the report-level narrative (reports.inspector_narrative). The FLAG, not the prose — the text is unbounded free text and comes from GET /{id}/reports/{reportId}/narrative."),
    canDelete: z.boolean().describe('Decided server-side by the same function the DELETE endpoint enforces, so the UI cannot offer an action the API refuses'),
    deleteBlockedReason: z.enum(['primary', 'published']).nullable().describe('Why deletion is refused, for the disabled control reason; null when it is allowed'),
  })).describe("The order's deliverables. One order, several reports — each with its own document, signature chain and notification."),
  communication: z.object({
    delivered:      z.number().describe('Platform notices delivered (status sent, due rows only).'),
    needsAttention: z.number().describe('Platform notices skipped or failed — the count that auto-expands the block.'),
    unread:         z.number().describe('Unread counterparty-authored messages on this inspection.'),
    rulesActive:    z.number().describe("Active automation rules in the tenant — distinguishes the Outbox's three empty states."),
  }).describe('Communication section header counts, so the section summary renders without a second round trip.'),
  heldDeposit: z.object({
    amountCents: z.number().describe('Net deposit collected at booking and not yet applied to an invoice, in cents.'),
    paidAt: z.string().describe('ISO instant the latest deposit receipt moved.'),
  }).nullable().optional().describe('A booking deposit that has been paid and is still held against the order. Display only: it never marks the order paid. Null when none is held; ABSENT without the companyFinance capability.'),
  receivedCents: z.number().int().optional().describe('Net money already received against what the client is billed, in cents: the ledger receipts of the invoice when an invoice exists, otherwise the held booking deposit. The request-payment amount is the billed total minus this. ABSENT without the companyFinance capability.'),
  lifecycle: z.object({
    moneyCollected: z.boolean().describe('Whether any payment has been collected (on the invoice or as a held deposit). A yes or no, never an amount; office staff cannot cancel once it is true.'),
    statusBeforeCancel: z.enum(['requested', 'scheduled', 'confirmed', 'completed']).nullable().describe('For a cancelled inspection, the status it had before it was cancelled; null when it is not cancelled or the cancellation recorded none.'),
    mayDelete: z.boolean().describe('Whether the caller may delete this inspection: the deleteInspection capability, and being its lead inspector or holding scheduleOthers (an owner always may). The delete route enforces the same rule; this only keeps the page from offering what it would refuse.'),
  }).describe('Facts the hub uses to stop offering a cancel, a restore or a delete the API would refuse.'),
}).openapi('InspectionHub');

export const InspectionHubResponseSchema = createApiResponseSchema(InspectionHubSchema).openapi('InspectionHubResponse');

/**
 * Task 7 (Issue #111) — body for POST /api/inspections/:id/agreement-requests.
 * Every field optional: agreementId defaults to the tenant's first agreement
 * template, and the recipient defaults to the inspection's primary client.
 *
 * IA-65 — `signers` carries the multi-party set the inspection workspace now
 * sends (name + email + role, plus a completion policy). `email` is the older
 * single-recipient shorthand and is still accepted; when both are given the
 * explicit signer list wins. Multi-signer sending used to be reachable only
 * from the tenant-wide Library page, which meant an inspector — who may send
 * agreements but is not an admin — could only ever send to one person.
 */
export const SendAgreementRequestSchema = z.object({
  // Canonical UUID: agreements.id is always crypto.randomUUID() in production
  // (an import preserves external ids only for template-internal items,
  // never as the agreements PK). Pre-launch we enforce the canonical format rather
  // than tolerate non-UUID ids — only test seeds were ever non-UUID.
  agreementId: z.string().trim().min(1).optional().describe('Agreement template id; defaults to the tenant first agreement'),
  email: z.string().email().optional().describe('Single recipient email; defaults to the inspection primary client. Ignored when `signers` is present.'),
  signers: z.array(z.object({
    name: z.string().min(1).max(200).describe('Signer display name'),
    email: z.string().email().describe('Signer email; each signer gets their own private signing link'),
    role: z.enum(['client', 'co_client', 'agent', 'other']).optional().describe('Signer role on this inspection; defaults to client'),
  })).min(1).max(10).optional().describe('Multi-party signer set. Signers already on the live envelope are left untouched; new ones are added to it.'),
  completionPolicy: z.enum(['all', 'one']).optional().describe("'all' = every signer must sign; 'one' = the first signature completes the envelope"),
}).openapi('SendAgreementRequest');

export const AgreementRequestCreatedSchema = createApiResponseSchema(
  z.object({
    id:          z.string().describe('agreement_requests row id'),
    status:      z.string().describe('Request status (sent)'),
    clientEmail: z.string().describe('First signer email (the envelope recipient)'),
    createdAt:   z.string().nullable().describe('ISO creation timestamp'),
    // IA-65 — a send against a live envelope reports what it actually changed,
    // so a caller can tell "added two co-signers" from "re-sent to the same one".
    signerCount:  z.number().describe('Total signers on the envelope after this send'),
    addedSigners: z.number().describe('How many signers this send added to an existing envelope (0 for a fresh envelope)'),
  }),
).openapi('AgreementRequestCreatedResponse');

export { ReportDataResponseSchema, ReportDataFullSchema } from './report-data.schema';

const InspectionListItemSchema = z.object({
    id:           z.string(),
    date:         z.string().nullable(),
    address:      z.string().nullable().optional(),
    clientName:   z.string().nullable().describe('Primary client on this inspection. Null when no client is recorded.'),
    // Optional only because money redaction deletes the key for a caller
    // without the inspection-fees capability; when present, null means no
    // price has been set yet (no invoice, no service lines, cached price 0
    // nobody explicitly set), while 0 is a price somebody set — a
    // zero-value invoice or bundle, or an explicit $0 order price.
    price:        z.number().nullable().optional().describe('Effective price in cents (invoice, else service lines, else the cached price). Null when no price is set yet; absent when withheld from the caller.'),
    status:       z.string(),
    confirmedAt:  z.string().nullable().optional(),
    cancelReason: z.string().nullable().optional(),
    cancelNotes:  z.string().nullable().optional(),
    createdAt:    z.string().nullable().optional(),

    /**
     * The four keys `decorate()` adds in `inspection-analytics.service.ts`.
     * They were reaching the wire through `.passthrough()` — sent, but
     * undocumented in the published contract.
     *
     * They are `nullable`, not `optional`, and that is not a style preference.
     * Passthrough's index signature is `JSONValue`, and every property of the
     * value being returned must satisfy it — including declared ones. `JSONValue`
     * cannot express "this key may be absent", so an optional property is not
     * assignable to it, and the handler could not be typed against its own
     * response schema at all. The service therefore emits these keys always,
     * null when they do not apply.
     */
    agentName:     z.string().nullable().describe('Listing agent, else buyer agent, on this inspection. Null when neither is recorded.'),
    inspectorName: z.string().nullable().describe('Display name of the assigned inspector. Null when unassigned.'),
    requestId:     z.string().nullable().describe('Multi-inspection request this booking belongs to. Null for a standalone booking.'),
    siblingCount:  z.number().nullable().describe('How many inspections share this `requestId`, including this one. Null when there is no request.'),
    publishedVersionNumber: z.number().int().nullable().describe('The version of the report clients read, or null while clients see none (never published, or retracted).'),
    editingAgain: z.boolean().describe('True while a published report is open for "Edit and republish": clients still read publishedVersionNumber and the inspector has unpublished edits.'),
}).passthrough().openapi('InspectionListItem');

// Sub-spec B Task 5 (B-4) — portfolio defectStats aggregated per top card.
const DefectAggregateBucketSchema = z.object({
    safety:         z.number(),
    recommendation: z.number(),
    maintenance:    z.number(),
});

export const DashboardResponseSchema = z.object({
    needsAttention: z.array(InspectionListItemSchema),
    today:          z.array(InspectionListItemSchema),
    thisWeek:       z.array(InspectionListItemSchema),
    later:          z.array(InspectionListItemSchema),
    laterTotal:     z.number(),
    recentReports:  z.array(InspectionListItemSchema),
    cancelled:      z.array(InspectionListItemSchema),
    defectAggregate: z.object({
        later:          DefectAggregateBucketSchema,
        thisWeek:       DefectAggregateBucketSchema,
        needsAttention: DefectAggregateBucketSchema,
        recentReports:  DefectAggregateBucketSchema,
    }).optional(),
    // Agent Accounts A3 — concierge pending count for the UPCOMING substate.
    // Counts inspections where concierge_status = 'awaiting_inspector'. Optional
    // so older clients/cached responses still validate.
    conciergePending: z.number().optional(),
}).openapi('DashboardResponse');
