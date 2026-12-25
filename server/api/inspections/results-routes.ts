// Per-inspection results & editing sub-router: route definitions (OpenAPI
// route objects + the request/response schemas they carry). Extracted
// verbatim from ./results (this file sits on the size ratchet). Handlers
// stay in ./results; the router there imports these definitions.
// Behavior-preserving: bodies are byte-identical moves.

import { createRoute, z } from '@hono/zod-openapi';
import { requireRole } from '../../lib/middleware/rbac';
import { createApiResponseSchema, SuccessResponseSchema } from '../../lib/validations/shared.schema';
import {
    PropertyFactsWriteSchema,
    PropertyFactsResponseSchema,
    PropertyFactsAutofillRequestSchema,
    PropertyFactsAutofillResponseSchema,
    ResultsBatchSchema,
    ResultsBatchResponseSchema,
} from '../../lib/validations/inspection.schema';
import { PcaNarrativePatchSchema } from '../../lib/validations/pca-narrative.schema';
import { TemplateSchemaV2Schema } from '../../lib/validations/template.schema';
import { AggregatedRecommendationsResponseSchema } from '../../lib/validations/recommendation.schema';
import { withMcpMetadata } from '../../lib/route-metadata-standards';
import { addressedReportQuery } from '../../lib/validations/inspection/addressed-report.schema';
import { refuseStatutorySnapshotEdit } from '../../lib/middleware/refuse-statutory-template-edit';

/**
 * Round-2 backlog G1 — GET /api/inspections/:id/property-facts
 * Returns the six Property Facts columns for the strip + report banner.
 */
export const getPropertyFactsRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/{id}/property-facts',
    tags: ["inspections"],
    summary: "List inspection property facts",
    description: 'Returns the Property Facts strip payload (year built, sqft, foundation, lot, beds, baths).',
    request: {
        params: z.object({ id: z.string().trim().min(1).describe('Id of the inspection whose property facts are read.') }),
    },
    middleware: [requireRole('owner', 'manager', 'inspector')],
    responses: {
        200: {
            content: { 'application/json': { schema: PropertyFactsResponseSchema } },
            description: 'Success',
        },
    },
    operationId: "listInspectionPropertyFacts"
}, { scopes: ['read'], tier: 'extended' }));

/**
 * Round-2 backlog G1 — PATCH /api/inspections/:id/property-facts
 * Inline-edit handler for the Property Facts card. Accepts a partial payload
 * so a single-field save round-trips without touching the other columns.
 */
export const updatePropertyFactsRoute = createRoute(withMcpMetadata({
    method: 'patch',
    path: '/{id}/property-facts',
    tags: ["inspections"],
    summary: "Patch inspection property fact",
    description: 'Patches the Property Facts strip plus the commercial subtype-preset `metadata` envelope. Omitted keys are unchanged; null clears a field.',
    request: {
        params: z.object({ id: z.string().trim().min(1).describe('Id of the inspection whose property facts are changed.') }),
        body: { content: { 'application/json': { schema: PropertyFactsWriteSchema.describe('Property Facts strip fields plus a metadata envelope for non-dedicated commercial subtype-preset fields.') } } },
    },
    middleware: [requireRole('owner', 'manager', 'inspector')],
    responses: {
        200: {
            content: { 'application/json': { schema: PropertyFactsResponseSchema } },
            description: 'Success',
        },
    },
    operationId: "patchInspectionPropertyFact"
}, { scopes: ['write'], tier: 'extended' }));

/**
 * Commercial PCA Phase S — PATCH /api/inspections/:id/pca-narrative
 * Partial-patch handler for the report narrative panel. Omitted keys are
 * unchanged. Returns the resolved narrative (seed fallbacks applied).
 */
export const updatePcaNarrativeRoute = createRoute(withMcpMetadata({
    method: 'patch',
    path: '/{id}/pca-narrative',
    tags: ["inspections"],
    summary: "Patch inspection PCA report narrative",
    description: 'Patches the PCA report narrative blocks. Omitted keys are unchanged; empty strings fall back to seed copy on render. A key that is not one of the narrative blocks answers 400 naming it.',
    request: {
        params: z.object({ id: z.string().trim().min(1).describe('Inspection id whose PCA narrative is patched') }),
        body: { content: { 'application/json': { schema: PcaNarrativePatchSchema } } },
    },
    middleware: [requireRole('owner', 'manager', 'inspector')],
    responses: {
        200: { content: { 'application/json': { schema: createApiResponseSchema(z.record(z.string(), z.string())) } }, description: 'Resolved narrative' },
    },
    operationId: "patchInspectionPcaNarrative"
}, { scopes: ['write'], tier: 'extended' }));

/**
 * Sprint 3 S3-1 — POST /api/inspections/:id/property-facts/autofill
 *
 * Resolve property facts from an external public-records provider
 * (Estated.io). Body: { addressString }. Response: { facts, source }.
 * When no provider key is configured, returns
 * `{ facts: null, source: 'manual_required', reason: 'NO_API_KEY' }`
 * so the UI can show a polite "couldn't auto-fill" hint.
 *
 * Tenant ownership is verified via the inspection lookup. The endpoint
 * does NOT persist the facts — the inline-save flow already in
 * inspection-settings.js patches each field via the existing PATCH
 * /property-facts endpoint, preserving the inspector's manual overrides.
 */
export const autofillPropertyFactsRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/{id}/property-facts/autofill',
    tags: ["inspections"],
    summary: 'Auto-fill property facts from public records (Estated.io)',
    description: 'Returns mapped Property Facts payload or null + reason code. Inspector remains free to override fields manually after auto-fill. Available to owner, manager and inspector roles; an inspector is limited to the inspections they may see.',
    request: {
        params: z.object({ id: z.string().trim().min(1).describe('Id of the inspection the property-record lookup is run for.') }),
        body: { content: { 'application/json': { schema: PropertyFactsAutofillRequestSchema.describe('The street address to look up in public property records.') } } },
    },
    middleware: [requireRole('owner', 'manager', 'inspector')],
    responses: {
        200: {
            content: { 'application/json': { schema: PropertyFactsAutofillResponseSchema } },
            description: 'Auto-fill result',
        },
    },
    operationId: "autofillInspection"
}, { scopes: ['write'], tier: 'extended' }));

/**
 * GET /api/inspections/:id/results
 */
export const getResultsRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/{id}/results',
    tags: ["inspections"],
    summary: "List inspection results for current tenant",
    request: {
        params: z.object({ id: z.string().trim().min(1).describe('Inspection id.') }),
        // Commercial PCA Phase U (Batch C-lazy) — OPTIONAL per-unit read-slice:
        // present ⇒ only that scope's findings (unit id, or '_default' common);
        // omitted ⇒ full map, backward compatible for every existing caller.
        query: z.object({
            scope: z.string().min(1).optional().describe('Optional per-unit scope to slice the results map (unit id, or "_default" for the common scope). Omit for the full map.'),
            reportId: z.string().trim().min(1).optional().describe('Which report of the inspection to read; absent means the primary report. A report that is not on this inspection answers 404.'),
        }),
    },
    responses: {
        200: {
            content: {
                'application/json': {
                    schema: createApiResponseSchema(z.object({
                        results: z.record(z.string(), z.unknown()).describe('Saved findings keyed by item id.'),
                        // The `inspection_results` PRIMARY KEY, which the map itself
                        // does not carry. An `ai_content_reviews` row cites the row
                        // that received model-assisted text, and the editor is where
                        // that text lands — without the id here the review surface
                        // has no artifact to name, and a review that cannot name its
                        // artifact is not evidence of anything.
                        //
                        // Nullable only for inspections that predate the "every
                        // inspection starts with a results row" invariant in
                        // `inspection-core.service.ts`. Null means the AI review
                        // surface fails CLOSED rather than recording against a
                        // guessed id.
                        resultId: z.string().nullable().describe('Primary key of the inspection_results row backing this map, or null for legacy inspections that have none yet.'),
                    })),
                },
            },
            description: 'Success',
        },
        404: { description: 'Inspection not found in this tenant, or the named report is not on this inspection' },
    },
    operationId: "listInspectionResults",
    description: "Return the saved findings of one report of an inspection as a map keyed by item id: the report named by reportId, or the primary report when none is named. Pass scope to read the slice for one unit."
}, { scopes: ['read'], tier: 'extended' }));

/**
 * PATCH /api/inspections/:id/template-snapshot
 *
 * Feature #20 phase 1 — inline edits to the inspection's frozen template
 * structure. The inspector swaps rating system / adds / removes / renames
 * sections + items in the editor; we persist the whole next-state snapshot
 * here without touching the source template row. (Save-back-to-template
 * and save-as-new-template come in later phases.)
 */
const PatchTemplateSnapshotBodySchema = z.object({
    snapshot: TemplateSchemaV2Schema.describe('Full v2 template structure to overwrite the snapshot with'),
    reportId: z.string().trim().min(1).optional().describe('When set, the snapshot of this report of the inspection is replaced instead of the inspection snapshot, except for the primary report, whose structure is the inspection snapshot. The report must belong to the inspection.'),
});
export const updateTemplateSnapshotRoute = createRoute(withMcpMetadata({
    method: 'patch',
    path: '/{id}/template-snapshot',
    tags: ["inspections"],
    summary: 'Replace the per-inspection template snapshot',
    description: 'Replaces the templateSnapshot JSON wholesale. Validated against TemplateSchemaV2. Used by the inspection editor for inline structural edits (rating system swap, add/remove section/item). With reportId, replaces that report\'s own snapshot instead of the inspection snapshot, so editing an applied-template report never overwrites the primary structure; naming the primary report writes the inspection snapshot, which is its structure. Refused with 403 when the snapshot being replaced — or, for a report with no structure of its own, the inspection snapshot it renders — was made from a template that produces an official form supplied with the software: its structure is read-only.',
    // Ahead of the body validator: the editor round-trips the whole snapshot,
    // and `stripRuntimeKeys` does not filter top-level keys, so a statutory
    // declaration would otherwise be answered by `.strict()` as an unknown key.
    middleware: [requireRole('owner', 'manager', 'inspector'), refuseStatutorySnapshotEdit()] as const,
    request: {
        params: z.object({ id: z.string().trim().min(1).describe('Inspection ID') }),
        body: { content: { 'application/json': { schema: PatchTemplateSnapshotBodySchema } } },
    },
    responses: {
        200: { content: { 'application/json': { schema: SuccessResponseSchema } }, description: 'Snapshot replaced' },
    },
    operationId: 'patchInspectionTemplateSnapshot',
}, { scopes: ['write'], tier: 'extended' }));

/**
 * POST /api/inspections/:id/switch-rating-system
 *
 * Feature #20 phase 2 — swaps the rating system on a per-inspection snapshot
 * with controlled handling of existing item ratings (severity-bucket remap
 * or clear). Also clears inspection_results.ratingSystemSnapshot so the new
 * system re-freezes on next write. Notes / photos / canned comments are
 * always preserved.
 */
const SwitchRatingSystemSchema = z.object({
    ratingSystemId: z.string().trim().min(1).describe('Target rating system ID to apply to this inspection'),
    mode:           z.enum(['remap', 'clear']).default('remap').describe('How to handle existing ratings: remap by severity bucket or clear them'),
});
const SwitchRatingSystemResultSchema = z.object({
    remapped: z.number(),
    cleared:  z.number(),
    total:    z.number(),
});
export const switchRatingSystemRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/{id}/switch-rating-system',
    tags: ["inspections"],
    summary: 'Switch the rating system on the per-inspection snapshot',
    description: 'Swaps the per-inspection ratingSystem to the target system. mode="remap" maps existing item ratings by severity bucket; mode="clear" wipes them. Notes/photos/canned comments preserved. Clears the inspection_results.ratingSystemSnapshot freeze so the new system applies end-to-end.',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: {
        params: z.object({ id: z.string().trim().min(1).describe('Inspection ID') }),
        body: { content: { 'application/json': { schema: SwitchRatingSystemSchema } } },
    },
    responses: {
        200: { content: { 'application/json': { schema: createApiResponseSchema(SwitchRatingSystemResultSchema) } }, description: 'Rating system switched' },
    },
    operationId: 'switchInspectionRatingSystem',
}, { scopes: ['write'], tier: 'extended' }));

/**
 * GET /api/inspections/:id/recommendations
 * Flattens all attached recommendations across all items + computes totals.
 * Spec 3 report renderer will consume this to build the consolidated repair list.
 */
export const aggregateRecommendationsRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/{id}/recommendations',
    tags: ["inspections"],
    summary: 'Aggregate all attached recommendations + totals for repair list',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: {
        params: z.object({ id: z.string().trim().min(1).describe('Id of the inspection whose attached recommendations to aggregate.') }),
        query: addressedReportQuery('Report whose findings to aggregate; absent means the primary report.'),
    },
    responses: {
        200: { content: { 'application/json': { schema: AggregatedRecommendationsResponseSchema } }, description: 'Aggregated recommendations' },
        404: { description: 'The named report is not on this inspection' },
    },
    operationId: "listInspectionRecommendations",
    description: "Flattens every repair item (recommendation) attached to the inspection's findings into one list, with each item's recommendation id, summary, contractor type, attach time, the finding it is attached to, and the stored low and high estimates (null when none), plus totals: the count and the sums of the low and high estimates. The same recommendation attached to the same finding is listed once; attached to two findings it is listed twice. Unlike the repair list this includes every attached recommendation and ignores whether the related defect is marked included. Not paginated. With no report named, an inspection with no results, or an id not in this company, returns an empty list with zero totals rather than 404; a named report that is not on the inspection answers 404. Read-only. Available to owner, manager and inspector roles."
}, { scopes: ['read'], tier: 'extended' }));

// Design System 0520 subsystem E P1.3 — Publish pre-flight gates.
export const preflightRoute = createRoute(withMcpMetadata({
    method:  'get',
    path:    '/{id}/preflight',
    tags: ["inspections"],
    summary: 'Compute Publish pre-flight gates (rated / facts / cover / agreement)',
    request: { params: z.object({ id: z.string().min(1).describe('Id of the inspection to check before publishing.') }) },
    responses: {
        200: { description: 'ok' },
        404: { description: 'inspection not found in this tenant' },
    },
    operationId: "listInspectionPreflight",
    description: "Computes the checks that gate publishing a report, from the inspection's current data, without changing anything: allRated and unratedCount (every result item has a rating or a value; false when there are no items), propertyFactsComplete and missingFacts (year_built, sqft, foundation, bedrooms and bathrooms must all be filled in), coverPhotoSet, agreementSigned, and noOpenFields with openFieldCount (unfilled [PLACEHOLDER]-style fields left in item notes). Advisory only: this route does not publish or block anything. Returns 404 when the inspection is not in this company. The route applies no role check of its own beyond a signed-in session."
}, { scopes: ['read'], tier: 'extended' }));

// -----------------------------------------------------------------------------
// Vectorised result patches (bulk "Save" — MCP-exposed, any bulk caller).
// -----------------------------------------------------------------------------
// POST /{id}/results/batch — accepts an array of `{ itemId, sectionId, field,
// value }` patches and folds them into inspection_results.data in one
// round-trip with forced last-writer-wins semantics (NOT the retired CAS
// version-check path). See inspection-results.service for the upsert semantics.
export const resultsBatchRoute = createRoute(withMcpMetadata({
    method:     'post',
    path:       '/{id}/results/batch',
    tags:       ['inspections'],
    summary:    'Apply a batch of result patches to an inspection in one round-trip',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: {
        params: z.object({ id: z.string().min(1).describe('Inspection id whose results are patched') }),
        body:   { content: { 'application/json': { schema: ResultsBatchSchema } } },
    },
    responses: {
        200: {
            content: { 'application/json': { schema: ResultsBatchResponseSchema } },
            description: 'Batch applied',
        },
        404: { description: 'Inspection not found in this tenant, or the named report is not on this inspection' },
    },
    operationId: 'batchPatchInspectionResults',
    description: 'Folds an array of { itemId, sectionId, field, value } patches into the addressed report\'s inspection_results.data (the report named by reportId, or the primary report when none is named) using the same composite findingKey, with forced last-writer-wins per field. No other report of the inspection is touched.',
}, { scopes: ['write'], tier: 'extended' }));
