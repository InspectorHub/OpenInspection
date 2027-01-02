import { z } from '@hono/zod-openapi';
import { postalOrNull } from '../postal-code';
import { createApiResponseSchema, SuccessResponseSchema } from '../shared.schema';
import { INSPECTION_STATUSES } from '../../../../packages/domain/src/status/inspection-status';
import { CANCELLATION_REASONS } from '../../cancellation-reason';
import { INSPECTION_PROPERTY_TYPES } from '@core/field-ui/shared/inspection-property-type';
import { RESERVED_INSPECTION_SEGMENTS } from '../../inspection/reserved-segments';
import { RevisionStatusSchema } from '../statutory-revision.schema';
import { INSPECTION_ROW_FIELDS, INSPECTION_COMPUTED_FIELDS } from './inspection-row';
import { TemplateSchemaV2Schema } from '../template.schema';

/**
 * Core Inspection Schema (Output)
 */
export const InspectionSchema = z.object({
    id: z.string().trim().min(1).openapi({ example: '550e8400-e29b-41d4-a716-446655440000' }).describe('Inspection id.'),
    propertyAddress: z.string().openapi({ example: '123 Main St, Anytown' }).describe('Street address of the inspected property.'),
    clientName: z.string().nullable().openapi({ example: 'John Doe' }).describe('Name of the primary client, or null when none is recorded.'),
    clientEmail: z.string().email().nullable().openapi({ example: 'john@example.com' }).describe('Email address of the primary client, or null when none is recorded.'),
    status: z.enum(INSPECTION_STATUSES).openapi({ example: 'requested' }).describe('Lifecycle status of the inspection.'),
    date: z.string().openapi({ example: '2024-03-20' }).describe('Scheduled inspection date.'),
    // A plain string, like `templateId` beside it and like the write schema
    // below: `users.id` is a `text` column and seeded, imported and
    // portal-synced rows need not be UUIDs. Response schemas are not validated
    // at runtime here (the router's defaultHook only covers requests), so this
    // never rejected a real payload — but it is published in the OpenAPI/MCP
    // contract, and a client generating a model from it would be handed a
    // constraint the database does not enforce and the PATCH does not require.
    inspectorId: z.string().min(1).nullable().openapi({ example: '550e8400-e29b-41d4-a716-446655440001' }).describe('Assigned inspector (users.id).'),
    templateId: z.string().min(1).nullable().openapi({ example: '550e8400-e29b-41d4-a716-446655440002' }).describe('Id of the template the inspection is built from, or null when none is attached.'),
    createdAt: z.string().datetime().openapi({ example: '2024-03-20T10:00:00Z' }).describe('When the inspection record was created (ISO 8601).'),
}).openapi('Inspection');

/**
 * The inspection record as a single read or a create returns it: the `Inspection` header plus the columns of the row.
 * Kept apart from `Inspection` because that one is the short DTO the list and the agent account track publish; the row fields are
 * shared with the staff report payload (inspection-row.ts), so the two cannot drift.
 */
export const InspectionRecordSchema = InspectionSchema.extend(INSPECTION_ROW_FIELDS).openapi('InspectionRecord');

/**
 * Validation schema for list filtering and pagination.
 */
export const InspectionListQuerySchema = z.object({
    limit: z.coerce.number().min(1).max(100).default(20).openapi({ example: 20 }).describe('Maximum number of inspections to return (1-100, default 20).'),
    cursor: z.string().optional().openapi({ example: 'eyJpZCI6IjU1MGU4NDAwLWUyOWItNDFkNC1hNzE2LTQ0NjY1NTQ0MDAwMCJ9' }).describe('Opaque pagination cursor from the previous page; omit for the first page.'),
    status: z.enum(INSPECTION_STATUSES).optional().openapi({ example: 'completed' }).describe('Return only inspections in this lifecycle status.'),
    search: z.string().optional().openapi({ example: '123 Main' }).describe('Case-insensitive text matched against the property address and the primary client name.'),
    inspectorId: z.string().trim().min(1).optional().openapi({ example: '550e8400-e29b-41d4-a716-446655440001' }).describe('Return only inspections assigned to this inspector (users.id).'),
    dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid date format (YYYY-MM-DD)').optional().openapi({ example: '2024-01-01' }).describe('Earliest inspection date to include (YYYY-MM-DD).'),
    dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid date format (YYYY-MM-DD)').optional().openapi({ example: '2024-12-31' }).describe('Latest inspection date to include (YYYY-MM-DD).'),
    // One filter vocabulary across the API and the workspace: a filter is named
    // for what it selects, never for a status value whose meaning it does not
    // share (`awaiting_report` is not the report status `in_progress`).
    tab: z.enum(['all', 'today', 'upcoming', 'past', 'needs_confirmation', 'awaiting_report']).optional().openapi({ example: 'today' }).describe('Named filter over the list: date buckets, or needs_confirmation / awaiting_report.'),
}).openapi('InspectionListQuery');

/**
 * Validation schema for creating a new inspection.
 */
export const CreateInspectionSchema = z.object({
    id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'Use 1-64 letters, digits, hyphens or underscores')
        .refine((id) => !RESERVED_INSPECTION_SEGMENTS.has(id), 'That id is reserved for a route name; choose another')
        .optional()
        .openapi({ example: '550e8400-e29b-41d4-a716-446655440000' })
        .describe('Client-generated identifier (opaque, safe characters only); repeating a create with the same id returns the existing inspection'),
    propertyAddress: z.string().min(5, 'Property address is too short').openapi({ example: '123 Main St, Anytown' }).describe('Street address of the property to inspect (at least 5 characters).'),
    clientName: z.string().min(1, 'Client name is required').default('Private Client').openapi({ example: 'John Doe' }).describe('Client name; defaults to Private Client when omitted.'),
    // iter-1 production bug #1 — the dashboard's New Inspection modal posts
    // `clientEmail: ""` when the inspector skips the field. The previous
    // chain `.email().optional().nullable()` rejected the empty string with
    // a raw Zod regex pattern. Accept "" as a sentinel for "missing" and
    // normalise it to null so the service layer sees one canonical shape.
    clientEmail: z.union([z.string().email('Invalid email address'), z.literal(''), z.null()])
        .optional()
        .transform((v) => (v === '' || v === undefined ? null : v))
        .openapi({ example: 'john@example.com' }).describe('Client email address; an empty string is treated as no email.'),
    clientPhone: z.string().max(30).optional().nullable().openapi({ example: '(555) 123-4567' }).describe('Client phone number.'),
    templateId: z.string().min(1, 'Template is required').openapi({ example: '550e8400-e29b-41d4-a716-446655440002' }).describe('Id of the inspection template to build the inspection from.'),
    // Rating-model scheme v11.6, §2 — offline create: the client carries the
    // whole template snapshot it cached when the inspection was created
    // offline (sections, items and embedded standard). When present the
    // server uses it verbatim as the inspection's templateSnapshot and never
    // reads the live template; a snapshot that fails validation fails the
    // replay with an error instead of silently falling back.
    templateSnapshot: TemplateSchemaV2Schema.optional().describe('Full template snapshot cached by the client at offline creation time. Used verbatim as the inspection templateSnapshot; the live template is not read.'),
    templateSnapshotVersion: z.number().int().min(1).optional().describe('Version of the cached template the snapshot came from; stored as templateSnapshotVersion. Defaults to the live template version.'),
    inspectorId: z.string().trim().min(1).optional().openapi({ example: '550e8400-e29b-41d4-a716-446655440001' }).describe('Inspector (users.id) to assign to the inspection.'),
    date: z.string().datetime().optional().openapi({ example: '2024-03-20T10:00:00Z' }).describe('Scheduled date and time as an ISO 8601 datetime.'),
    referredByAgentId: z.string().trim().min(1).optional().nullable().openapi({ example: '550e8400-e29b-41d4-a716-446655440003' }).describe('Contact id of the agent who referred the job.'),
    // R7-09: Buyer's Agent — separate from listing agent. Input-only DTO field;
    // mirrored into inspection_people (listing_agent role), not an inspections column (dropped, Task 13).
    sellingAgentId: z.string().trim().min(1).optional().nullable().openapi({ example: '550e8400-e29b-41d4-a716-446655440004' }).describe('Contact id of the selling-side agent; recorded as a person on the inspection rather than as an inspection column.'),
    // Spec 5D — geocoded address fields (set when client picked from Places autocomplete).
    addressPlaceId: z.string().min(1).max(200).optional().nullable().describe('Place identifier returned by the address autocomplete that supplied the geocoded fields.'),
    addressStreet:  z.string().max(200).optional().nullable().describe('Street line of the geocoded address.'),
    addressCity:    z.string().max(100).optional().nullable().describe('City of the geocoded address.'),
    addressState:   z.string().max(10).optional().nullable().describe('State or region code of the geocoded address.'),
    // Trimmed; a placeholder (nothing but punctuation or a single character, such as "-" or " ") is read as no postal code (null), never refused, so a queued write from an older client still applies.
    addressZip:     z.string().max(20).optional().nullable().transform(postalOrNull).describe('Postal code of the geocoded address.'),
    addressCounty:  z.string().max(100).optional().nullable().describe('County of the geocoded address.'),
    addressLat:     z.number().min(-90).max(90).optional().nullable().describe('Latitude of the geocoded address, from -90 to 90.'),
    addressLng:     z.number().min(-180).max(180).optional().nullable().describe('Longitude of the geocoded address, from -180 to 180.'),
    // The wizard's step-1 property type. Intake is the only moment the engine
    // learns whether this job is a house, a multi-unit building or a commercial
    // property, and the answer decides what the report becomes: resolveReportTier,
    // buildPcaReportBlock, the Building Profile preset and the editor's units
    // surface all branch on it. Omitted leaves the column NULL (unclassified),
    // which is what every pre-existing row holds — see lib/inspection-property-type.ts.
    propertyType:   z.enum(INSPECTION_PROPERTY_TYPES).optional().nullable()
        .openapi({ example: 'commercial' })
        .describe('What kind of property is being inspected. Decides report tier, PCA block, Building Profile preset and the per-unit editor surface. Omit for unclassified.'),
    serviceIds:     z.array(z.string()).optional().describe('Legacy flat service-id list. Kept for backward compat. When serviceSelections is also present, serviceSelections takes precedence for per-row price overrides; any serviceId listed here but absent from serviceSelections is linked without a priceOverride.'),
    // IA-1 People step: richer service selection with optional per-line price overrides.
    // Relationship to serviceIds: serviceSelections is the superset. Old callers that
    // only post serviceIds keep working unchanged. New wizard posts serviceSelections
    // which may carry priceOverrideCents per row. A serviceId present in serviceIds
    // but absent from serviceSelections is linked with priceOverride=null.
    serviceSelections: z.array(z.object({
        serviceId:          z.string().describe('Service catalog id to link to the inspection.'),
        priceOverrideCents: z.number().int().min(0).optional().describe('Per-line price override in cents. Omit to use the catalog price.'),
    })).optional().describe('IA-1: Richer service list that carries optional per-row price overrides. Superset of serviceIds.'),
    // IA-1 People step: client capture.
    client: z.object({
        name:  z.string().min(1).describe('Client full name.'),
        email: z.string().email().optional().describe('Client email — used to deduplicate against the contacts table.'),
        phone: z.string().optional().describe('Client phone number.'),
    }).optional().describe('IA-1: When present, upserts a contact row and links it as client_contact_id.'),
    // IA-1 People step: agent capture — exactly one of agentContactId or newAgent may be set.
    agentContactId: z.string().optional().describe('IA-1: Existing contacts.id to link as referred_by_agent_id.'),
    newAgent: z.object({
        name:  z.string().min(1).describe('Agent full name.'),
        email: z.string().email().optional().describe('Agent email — used to deduplicate against the contacts table.'),
    }).optional().describe('IA-1: When present, upserts a contact row of type=agent and links it as referred_by_agent_id.'),
    discountCodeId: z.string().nullable().optional().describe('Id of the discount code applied to the job, or null.'),
    discountAmount: z.number().int().nullable().optional().describe('Discount applied to the job, in cents, or null.'),
    price:          z.number().int().min(0).optional().describe('Inspection price in cents.'),
    // Round-2 backlog #10 — explicit override of tenant gating policy.
    // When omitted, createInspection inherits from tenant_configs.block_unpaid
    // / block_unsigned_agreement. When provided, this caller-level value wins.
    paymentRequired:   z.boolean().optional().openapi({ example: false }).describe('Overrides the company policy: when true the inspection is gated on payment. Omit to inherit the company setting.'),
    agreementRequired: z.boolean().optional().openapi({ example: false }).describe('Overrides the company policy: when true the inspection is gated on a signed agreement. Omit to inherit the company setting.'),
}).openapi('CreateInspection');

/**
 * Validation schema for patching inspection metadata.
 */
export const UpdateInspectionSchema = z.object({
    propertyAddress: z.string().min(5).optional().openapi({ example: '123 Main St, Anytown' }).describe('New street address of the property (at least 5 characters).'),
    // Task 13 — clientName/clientEmail removed. They mapped 1:1 to the now-dropped
    // inspections.client_name/client_email columns and the app never sends them
    // through this PATCH (client identity is managed via inspection_people /
    // the People card, not this metadata route). Zod strips unknown keys, so
    // any legacy caller still posting these two fields degrades to a no-op on
    // them (same "unrecognised field" no-op as templateId used to before B-22).
    //
    // `date` accepts a full ISO datetime (the settings sheet's shape) OR a bare
    // civil `YYYY-MM-DD` (what the calendar drag posts — MonthView/WeekView/
    // DayView all pass `dateStr`). The bare form was rejected by `.datetime()`,
    // which 400'd every drag while the calendar action swallowed `res.ok` — the
    // reschedule persisted nothing. The handler keeps the stored time suffix
    // and moves `scheduled_start_ms` with the civil day (roadmap §7.5 item 3).
    date: z.union([
        z.string().datetime(),
        z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    ]).optional().openapi({ example: '2024-03-20T10:00:00Z' }).describe('New date: ISO datetime or bare YYYY-MM-DD (calendar drag). Moves the scheduled instant with it, preserving tenant wall-clock time.'),
    // A plain string, and nullable — for the same two reasons `templateId`
    // below is:
    //   - `users.id` is a `text` column. Freshly registered users get a
    //     `crypto.randomUUID()`, but seeded, imported and portal-synced rows
    //     need not, and a `.uuid()` here rejected the WHOLE patch when one of
    //     them was picked — so changing the date in the same modal silently
    //     failed too. Format was never the safety property anyway: a UUID
    //     belonging to another tenant passes `.uuid()` just fine. Tenant
    //     membership is enforced in the handler, where it can be checked.
    //   - null is "Unassigned". The handler already syncs `?? null` into the
    //     assignment link table; without null in the schema the empty option
    //     was dropped before it ever reached the API, so an assignment could
    //     be changed but never cleared.
    inspectorId: z.string().min(1).nullable().optional().openapi({ example: '550e8400-e29b-41d4-a716-446655440001' }).describe('Assigned inspector (users.id) — must be a member of the caller\'s tenant; null unassigns.'),
    price: z.number().int().min(0).optional().openapi({ example: 450 }).describe('Inspection price in cents.'),
    status: z.enum(INSPECTION_STATUSES).optional().openapi({ example: 'completed' }).describe('New lifecycle status of the inspection.'),
    paymentRequired:   z.boolean().optional().openapi({ example: false }).describe('When true the inspection is gated on payment.'),
    agreementRequired: z.boolean().optional().openapi({ example: false }).describe('When true the inspection is gated on a signed agreement.'),
    // Reclassification. The create path sets this at intake; this is the only
    // way to correct it afterwards, and the only way an inspection that predates
    // intake capture can reach the commercial surface at all.
    //
    // NOT a neutral edit, and deliberately NOT guarded server-side: leaving
    // 'commercial' closes the units / cost-items / PCA / compliance surfaces, so
    // cost rows, narrative and deviations stop reaching the report while staying
    // in the database, and per-unit findings keep printing (the report gates those
    // on `unit_inspection_mode`) but lose their editor. Nothing cascades and
    // nothing is deleted, so the move is reversible by setting it back — which is
    // why the warning belongs in the UI (PropertyTypeControl) rather than as a
    // refusal here. `null` clears the classification.
    propertyType:   z.enum(INSPECTION_PROPERTY_TYPES).nullable().optional()
        .openapi({ example: 'commercial' })
        .describe('Reclassify the property. Decides report tier, PCA block, Building Profile preset and the per-unit editor surface. Moving off commercial hides commercial data without deleting it; null clears the classification.'),
    yearBuilt:      z.number().int().min(1800).max(2100).nullable().optional().openapi({ example: 1990 }).describe('Year the property was built, from 1800 to 2100; null clears it.'),
    sqft:           z.number().int().min(0).nullable().optional().openapi({ example: 1800 }).describe('Floor area in square feet; null clears it.'),
    foundationType: z.enum(['basement', 'slab', 'crawlspace', 'other']).nullable().optional().describe('Foundation type of the property; null clears it.'),
    bedrooms:       z.number().int().min(0).nullable().optional().openapi({ example: 3 }).describe('Number of bedrooms; null clears it.'),
    bathrooms:      z.number().min(0).max(20).nullable().optional().openapi({ example: 2.5 }).describe('Number of bathrooms, halves allowed; null clears it.'),
    // Round-2 backlog G1 — free-text lot size ("0.25 acres", "10,000 sqft").
    lotSize:        z.string().max(50).nullable().optional().openapi({ example: '0.25 acres' }).describe('Free-text lot size, for example 0.25 acres; null clears it.'),
    unit:           z.string().max(50).nullable().optional().describe('Unit or suite identifier within the property; null clears it.'),
    county:         z.string().max(100).nullable().optional().describe('County of the property; null clears it.'),
    // Round-2 backlog G2 — when does the buyer close on
    // the property. Used for follow-up CRM signals. ISO YYYY-MM-DD.
    closingDate:    z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid date (YYYY-MM-DD)').nullable().optional().openapi({ example: '2026-07-15' }).describe('Closing date of the property sale (YYYY-MM-DD); null clears it.'),
    // Round-2 backlog G3 — free-text Order ID for external order
    // integrations. Surfaced in PMS exports.
    referenceNumber:        z.string().max(64).nullable().optional().openapi({ example: 'REF-2026-0142' }).describe('External order or reference number for the job; null clears it.'),
    // Round-2 backlog G3 — referral source label. Free-text so the seed
    // list ("Realtor", "Past Client", ...) plus tenant custom values both
    // round-trip without a separate enum.
    referralSource: z.string().max(100).nullable().optional().openapi({ example: 'Realtor' }).describe('Free-text label for the referral channel; null clears it.'),
    // Task 8 (two-layer role model) — WHO sent us the job, distinct from the
    // channel above. Any contact, not only agent-kind ones.
    referredByContactId: z.string().nullable().optional().describe('Contact who referred this job. Any contact, not only agents; distinct from referral_source, which is the channel.'),
    profileOverride: z.string().nullable().optional().openapi({ example: 'meridian' }).describe('Per-inspection appearance profile override (built-in profile id); NULL inherits'),
    badgeLayoutOverride: z.enum(['strip', 'inline']).nullable().optional().openapi({ example: 'inline' }).describe('Per-inspection credential badge layout override; NULL inherits the profile'),
    reportPhotoColumns: z.number().int().min(1).max(4).nullable().optional().openapi({ example: 2 }).describe('Per-inspection report photo grid columns (1-4); NULL inherits the profile'),
    // DB-16 — report cover photo. References an inspection_media_pool row id
    // belonging to THIS inspection (validated in the PATCH handler via
    // isInspectionPhotoKey); null clears the cover. The value is an R2 photo
    // key (attached item photo or pool photo), not a UUID.
    coverPhotoId: z.string().min(1).nullable().optional().openapi({ example: 'tenant/insp/itemId_uuid.jpg' }).describe('Report cover photo — the R2 key of a photo belonging to this inspection (attached item photo or pool photo); null clears it.'),
    // Track H (IA-7) — per-inspection override of the tenant's
    // require_defect_fields publish-gate policy; null = inherit.
    requireDefectFieldsOverride: z.enum(['none', 'location', 'trade', 'both']).nullable().optional().describe('Per-inspection override of which defect fields the publish gate requires; null inherits the tenant default.'),
    // Per-inspection override of the tenant's auto-sign-on-publish default
    // (maps to inspections.auto_sign_on_publish). Toggled from the editor's
    // publish request via PATCH /{id}, ordered before the publish itself.
    autoSignOnPublish: z.boolean().optional().openapi({ example: true }).describe('Whether the inspector signature is auto-applied when the report is published.'),
    // The settings sheet's "Template" selector reassigns the inspection's
    // template (inspections.template_id). The column is a free-text id
    // (templates.id is `text`, not a UUID — seed/imported ids like
    // 'tpl-e2e-trackA' are valid), so this is a plain string, not `.uuid()`.
    // null detaches the template; omitted leaves it unchanged.
    templateId: z.string().min(1).nullable().optional().openapi({ example: '550e8400-e29b-41d4-a716-446655440002' }).describe('Template assigned to this inspection (free-text template id).'),
    // Tier 3 of the booking deposit — a human's number for THIS order, which is
    // the only tier the resolver cannot produce. Sending it also raises
    // `is_deposit_overridden` in the handler, so a later re-resolve cannot
    // quietly replace what an operator agreed with a client; null clears both.
    depositRequiredCents: z.number().int().min(0).nullable().optional().openapi({ example: 9000 })
        .describe('Deposit owed on this order, in integer cents. Setting it marks the order as operator-overridden; null clears the override.'),
}).openapi('UpdateInspection');

export const InspectionCountsSchema = z.object({
    all:         z.number().openapi({ example: 42 }),
    today:       z.number().openapi({ example: 3 }),
    upcoming:    z.number().openapi({ example: 12 }),
    past:        z.number().openapi({ example: 27 }),
    needsConfirmation: z.number().openapi({ example: 2 }).describe('Booked but not confirmed by the client yet.'),
    awaitingReport: z.number().openapi({ example: 1 }).describe('Inspection finished, report not published yet.'),
}).openapi('InspectionCounts');

/**
 * Validation schema for bulk operations.
 */
export const BulkInspectionSchema = z.object({
    ids: z.array(z.string().trim().min(1)).min(1).max(100).describe('Ids of the inspections the bulk action is applied to, all within the caller company.'),
    action: z.enum(['assignInspector', 'updateStatus']).describe('Which bulk operation to run: reassign the lead inspector on every listed inspection, or set a new status on all of them.'),
    inspectorId: z.string().trim().min(1).optional().describe('Inspector to assign to every listed inspection. Required when the action is assignInspector and ignored otherwise.'),
    status: z.enum(INSPECTION_STATUSES).optional().describe('Status to set on every listed inspection. Required when the action is updateStatus and ignored otherwise; cancelling is refused here and must go through the cancel route.'),
}).openapi('BulkInspection');

/**
 * Response Schemas
 */
/** One row of GET /api/inspections: the inspection header plus where its report stands (flat, so a client compares one object). */
const InspectionListEntrySchema = z.object({
    ...InspectionSchema.shape,
    publishedVersionNumber: z.number().int().nullable().describe('The version of the report clients read, or null while clients see none (never published, or retracted).'),
    editingAgain: z.boolean().describe('True while a published report is open for "Edit and republish": clients still read publishedVersionNumber and the inspector has unpublished edits.'),
}).openapi('InspectionListEntry');

export const InspectionListResponseSchema = createApiResponseSchema(z.array(InspectionListEntrySchema)).openapi('InspectionListResponse');

/** Response of GET /api/inspections/{id}. Inline-shaped (unnamed): the record is expanded in place, with the two computed keys a single read adds. */
export const GetInspectionResponseSchema = createApiResponseSchema(z.object({
    inspection: InspectionRecordSchema.extend(INSPECTION_COMPUTED_FIELDS).describe('The inspection record.'),
    template: z.unknown().openapi({ description: 'The associated template schema' }),
    publishedVersionNumber: z.number().int().nullable().describe('The version of the addressed report (the one named by reportId, or the primary) that clients read, or null while clients see none (never published, or retracted).'),
    editingAgain: z.boolean().describe('True while the published addressed report (the one named by reportId, or the primary) is open for "Edit and republish": clients still read publishedVersionNumber and the inspector has unpublished edits.'),
    contentLocked: z.boolean().describe('True when a write to the addressed report content (the one named by reportId, or the primary) is refused (409 REPORT_PUBLISHED): the report and the order are both published. The editor opens read-only exactly then.'),
    primaryReportId: z.string().nullable().describe('Id of the primary report of this inspection, or null when it has none yet. A native device writes it into the manifest of an exported package; the importer refuses a package for an existing inspection whose report id differs from this one. The key is always present on a server that supports it; a missing key means an older server.'),
    revisionStatus: RevisionStatusSchema.optional().describe('How the inspection date sits against the statutory form revision its template produces. Present only for an inspection whose template declares a statutory form and names its revision; absent means there is nothing to say, never that nobody looked. It changes with the date and with the current time, so a cached copy can show an earlier answer.'),
}));

// Sourced from the same constant as the drizzle enum on
// `inspections.cancel_reason`, so the wire and the column cannot drift.
const CancellationReasonSchema = z.enum(CANCELLATION_REASONS).openapi('CancellationReason');

export const CancelInspectionSchema = z.object({
    reason: CancellationReasonSchema.describe('Why the inspection was cancelled; also classifies the cancellation for the fee ladder.'),
    notes:  z.string().max(500).optional().describe('Optional free-text note about why the inspection was cancelled, stored with the cancellation and cleared again if the inspection is uncancelled.'),
    // The fee the caller was shown and is confirming. A cancellation that
    // silently charges 50% is a chargeback, so the server refuses to charge a
    // fee the caller has not echoed back: whoever cancels has to have seen the
    // number. Omit it when the quote says the cancellation is free.
    acknowledgedFeeCents: z.number().int().min(0).optional()
        .describe('Fee, in cents, shown to the caller by the cancellation quote. Required when the quote charges one.'),
}).openapi('CancelInspectionRequest');

// Round-2 F1 — per-recipient delivery selection. Each recipient row chooses
// zero-or-more channels. Empty `channels` means "skip this recipient".
const PublishRecipientSchema = z.object({
  contactId: z.string().nullable().describe('Contact the report is addressed to; null for an ad-hoc recipient. Accepted but not used by the publish route.'),
  channels:  z.array(z.enum(['email', 'text'])).default([]).describe('Channels to deliver through; empty skips the recipient. Accepted but not used by the publish route.'),
}).openapi('PublishRecipient');

// F79 — `notifyClient` / `notifyAgent` used to be accepted here, defaulted to true and read by nothing, so a publish
// marked "notify nobody" was recorded as such while every rule fired. That is why they were removed. `notifyClient` is back
// with a narrower meaning that IS honoured: it applies to an amendment only (see the field below). `notifyAgent` is still
// not a field: who else is told is the workspace's automation rules' call.
export const PublishInspectionSchema = z.object({
  theme: z.enum(['modern', 'classic', 'minimal']).default('modern').describe('Report theme. Accepted but not used: the publish route ignores it.'),
  requireSignature: z.boolean().default(false).describe('Signature requirement flag. Accepted but not used: the publish route ignores it.'),
  requirePayment: z.boolean().default(false).describe('Payment requirement flag. Accepted but not used: the publish route ignores it.'),
  // Round-2 F1 — multi-recipient publish modal payload. Optional because
  // legacy clients still post the flat shape above. When present, the
  // server uses this list to drive per-recipient delivery (email + text).
  recipients: z.array(PublishRecipientSchema).optional().describe('Per-recipient delivery choices. Accepted but not used: who is notified is decided by the report.published automation rules.'),
  // Whether the modal sent a copy of the agreement alongside the report.
  // Stored only for audit/notification fan-out — does not change how the
  // report itself is built.
  sendAgreementCopy: z.boolean().default(false).describe('Whether to send a copy of the agreement with the report. Accepted but not used by the publish route.'),
  // Design System 0520 subsystem D phase 9 — Republish summary.
  // Free-text "what changed" note attached to the new report_versions row
  // created by ReportVersionService.snapshotOnPublish during this publish.
  // Optional; max 500 chars. NULL on first publish.
  summary: z.string().max(500).optional().describe('Note on what changed, stored with the version snapshot this publish creates. Leave out on a first publish.'),
  // Which deliverable is being published. One order can carry several reports —
  // a standard inspection and a radon test — and they publish independently,
  // each with its own version chain. Omitted = the order's primary report,
  // which is what every caller predating multi-report delivery means.
  reportId: z.string().min(1).optional().describe('Report to publish; defaults to the inspection primary report.'),
  // The publisher's choice at REPUBLISH. Default false, so an amendment tells nobody unless asked. It is read by the
  // publish service and changes nothing about a first publish.
  notifyClient: z.boolean().default(false).describe('Amendments only (a re-publish of a report reopened with edit-again): true fires the report-updated notification rules for this publish (every one of them: the client rule, the buyer agent rule, custom and in-app rules), false (the default) fires none. Ignored on a first publish and on a republish after a retract, where the report.published rules decide as before.'),
  // #23 — the per-publish courtesy-translation opt-in. A locale, or absent.
  //
  // Absent is the DEFAULT and means "no", because producing a translation
  // spends money and the decision stays with whoever incurs it. It is a
  // request, not a guarantee: the workspace switch may refuse it, and a failure
  // to produce one never fails the publish — the English report is the record
  // and is published either way.
  translateTo: z.string().trim().min(2).max(20).optional()
    .describe('BCP-47 locale to produce a courtesy translation in on this publish, e.g. es-419. Absent means none. The English report is the inspection record either way.'),
}).openapi('PublishInspection');

/**
 * Issue #119 (Re-inspections) Task 4 — body for
 * POST /api/inspections/:id/reinspect. The inspector picks which still-open
 * flagged items carry forward into a new linked inspection off a published
 * baseline report.
 */
export const CreateReinspectionSchema = z.object({
  selectedItemIds: z.array(z.string().min(1)).min(1).describe('Item ids carried forward into the re-inspection (the still-open flagged items the inspector chose).'),
  inspectorId: z.string().optional().describe('Inspector assigned to the re-inspection; defaults to the baseline inspector.'),
  // F47 — the day the round is filed on. A CIVIL DAY and deliberately not an
  // instant: `inspections.date` carries the date and `scheduled_start_ms` stays
  // NULL, so the calendar and the ICS feed fall back to business-hours start
  // rather than publishing an hour nobody chose.
  //
  // Optional, because the dialog prefills today and the one-click path must keep
  // working. Absent means "today for this company" — which the service can only
  // answer for a workspace that has DECLARED a timezone, and refuses to guess at
  // otherwise (see InspectionReinspectionService.companyToday).
  scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'scheduledDate must be YYYY-MM-DD').optional()
    .describe('Civil day (YYYY-MM-DD) the re-inspection is scheduled for. Absent means today in the company timezone, which requires one to have been declared.'),
}).openapi('CreateReinspection');

/**
 * What PATCH /api/inspections/{id} answers with.
 *
 * `data.revisionStatus` appears only when the patch moved the date of an
 * inspection that produces an authority's own form: the reschedule was made,
 * and this is what it did to the revision governing it. Absent means there was
 * nothing to say -- never that nobody looked. See
 * `server/api/inspections/patch-revision-report.ts`.
 */
export const PatchInspectionResponseSchema = SuccessResponseSchema.extend({
    data: z.object({
        revisionStatus: z.unknown().optional()
            .describe('How the inspection\'s new date sits against the statutory revision its template produces'),
    }).optional(),
});
