// Report-lifecycle route definitions for ./publish.ts. Kept in their own file
// so publish.ts stays under its size cap; the handlers and the registration
// order are in publish.ts. (Same pattern as ./publish-routes.ts.)
import { createRoute, z } from '@hono/zod-openapi';
import { requireRole, denyStaff } from '../../lib/middleware/rbac';
import { requireCapability } from '../../lib/middleware/require-capability';
import { answerUnchangedPublish } from '../../lib/middleware/publish-unchanged';
import { createApiResponseSchema, SuccessResponseSchema } from '../../lib/validations/shared.schema';
import { PublishInspectionSchema, CreateReinspectionSchema } from '../../lib/validations/inspection.schema';
import { withMcpMetadata } from '../../lib/route-metadata-standards';
import { addressedReportQuery } from '../../lib/validations/inspection/addressed-report.schema';
import { guardActOnJob } from './act-guard';
import { RecallReadinessSchema } from '../../lib/validations/recall.schema';
/**
 * POST /api/inspections/:id/complete
 */
export const completeInspectionRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/{id}/complete',
    tags: ["inspections"],
    summary: "Complete inspection for current tenant",
    request: {
        params: z.object({ id: z.string().trim().min(1).describe('Inspection id.') }),
    },
    middleware: [requireRole('owner', 'manager', 'inspector'), denyStaff, guardActOnJob],
    responses: {
        200: {
            content: {
                'application/json': {
                    schema: SuccessResponseSchema,
                },
            },
            description: 'Success',
        },
        400: { description: 'The inspection is cancelled. Bring it back with POST /{id}/uncancel first (#81).' },
    },
    operationId: "completeInspection",
    description: "Marks the on-site work as finished. Advisory: publishing a report does not require it. Idempotent, and refuses a cancelled inspection. Staff get 403. You must be on this inspection or hold the scheduleOthers permission; otherwise 403."
}, { scopes: ['write'], tier: 'extended' }));

/**
 * GET /api/inspections/:id/publish-readiness
 *
 * Task 12 — pre-publish gate: reports which included defects are missing
 * required fields (location + trade). The frontend pre-publish modal
 * consumes this before allowing the inspector to publish the report.
 */
const PublishDefectEntrySchema = z.object({
    sectionId:        z.string(),
    sectionTitle:     z.string(),
    itemId:           z.string(),
    itemLabel:        z.string(),
    cannedId:         z.string(),
    cannedTitle:      z.string(),
    missing:          z.array(z.enum(['location', 'trade'])),
    unresolvedTokens: z.array(z.string()),
});

/** Rating-model scheme v11.6, §4 — one row of the summary check: a
 *  defect-rated item with no included driving defect comment (pending), or
 *  an ignored one. `kind` says what is missing; which dismissal put the
 *  row on the ignored list is exactly `kind` (no-comment/defect,
 *  category/category, monitor/monitor), so no second field is carried. */
const PublishSummaryCheckRowSchema = z.object({
    itemId: z.string(),
    sectionId: z.string(),
    label: z.string(),
    kind: z.enum(['no-comment', 'category', 'monitor']),
    categoryName: z.string().optional(),
    excluded: z.boolean().optional(),
});

export const publishReadinessRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/{id}/publish-readiness',
    tags: ['inspections'],
    summary: 'Check whether an inspection is ready to publish (required defect fields filled)',
    request: {
        params: z.object({ id: z.string().min(1).describe('Inspection identifier to evaluate for publish readiness') }),
        query: addressedReportQuery('Report whose readiness to evaluate; absent means the primary report.'),
    },
    responses: {
        200: {
            description: 'Readiness payload',
            content: {
                'application/json': {
                    schema: z.object({
                        ready: z.boolean(),
                        blockingDefects: z.array(PublishDefectEntrySchema),
                        // Track H (IA-7) — incomplete-but-not-required defects:
                        // yellow warning on the gate, never a block.
                        warningDefects: z.array(PublishDefectEntrySchema),
                        // Rating-model scheme v11.6, §4 — the summary check:
                        // defect-rated items with no included driving defect
                        // comment (pending) and ignored ones. Optional: only
                        // present when the service computed it.
                        summaryCheck: z.object({
                            pending: z.array(PublishSummaryCheckRowSchema),
                            ignored: z.array(PublishSummaryCheckRowSchema),
                            pendingCount: z.number(),
                            ignoredCount: z.number(),
                        }).optional(),
                        // Equipment recall readiness, embedded so the
                        // publish pre-flight is one call. Optional: a
                        // recall-side failure omits it and never sinks
                        // the gate itself. Never blocks publishing.
                        recallCheck: RecallReadinessSchema.optional(),
                    }),
                },
            },
        },
    },
    operationId: 'getInspectionPublishReadiness',
    description: 'Returns ready=true when every included defect has its REQUIRED fields filled (configurable per tenant/inspection — Track H IA-7); non-required gaps surface as warningDefects. The response also carries the summary check (defect-rated items with no included driving defect comment, pending and ignored) and, when it can be computed, recallCheck: equipment items not checked for recalls plus duplicate serials, a non-blocking prompt.',
}, { scopes: ['read'], tier: 'extended' }));

/**
 * POST /api/inspections/:id/submit
 * Submits a completed report for review (in_progress → submitted).
 * Does NOT require the `publish` capability — any inspector/manager/owner can submit.
 */
export const submitReportRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/{id}/submit',
    tags: ['inspections'],
    summary: 'Submit report for review',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: {
        params: z.object({ id: z.string().describe('Inspection id') }),
    },
    responses: {
        200: {
            content: { 'application/json': { schema: createApiResponseSchema(z.object({ reportStatus: z.string() })) } },
            description: 'Report submitted for review',
        },
        400: { description: 'Invalid precondition (e.g. report already submitted, inspection not completed)' },
    },
    operationId: 'submitReport',
    description: 'Transitions reportStatus from in_progress → submitted. Requires inspection.status === completed.',
}, { scopes: ['write'], tier: 'extended' }));

/**
 * POST /api/inspections/:id/return
 * Returns a submitted report to the inspector for revision (submitted → in_progress).
 * Requires the `publish` capability (owner/manager by default; inspector only if not overridden).
 */
export const returnReportRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/{id}/return',
    tags: ['inspections'],
    summary: 'Return submitted report to inspector for revision',
    middleware: [requireRole('owner', 'manager', 'inspector'), requireCapability('publish'), guardActOnJob] as const,
    request: {
        params: z.object({ id: z.string().describe('Inspection id') }),
    },
    responses: {
        200: {
            content: { 'application/json': { schema: createApiResponseSchema(z.object({ reportStatus: z.string() })) } },
            description: 'Report returned to inspector',
        },
        400: { description: 'Invalid precondition (report is not in submitted state)' },
        403: { description: 'Missing publish capability' },
    },
    operationId: 'returnReport',
    description: 'Transitions reportStatus from submitted → in_progress. Requires publish capability. You must be on this inspection or hold the scheduleOthers permission; otherwise 403.',
}, { scopes: ['write'], tier: 'extended', capability: 'publish' }));

/**
 * POST /api/inspections/:id/unpublish
 * Unpublishes a published report, reverting it to in_progress (published → in_progress).
 * Requires the `publish` capability.
 */
export const unpublishReportRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/{id}/unpublish',
    tags: ['inspections'],
    summary: 'Retract (unpublish) a published report',
    middleware: [requireRole('owner', 'manager', 'inspector'), requireCapability('publish'), guardActOnJob] as const,
    request: {
        params: z.object({ id: z.string().describe('Inspection id') }),
    },
    responses: {
        200: {
            content: { 'application/json': { schema: createApiResponseSchema(z.object({ reportStatus: z.string() })) } },
            description: 'Report unpublished',
        },
        400: { description: 'Invalid precondition (report is not published)' },
        403: { description: 'Missing publish capability' },
    },
    operationId: 'unpublishReport',
    description: 'Retracts a published report: it is withdrawn from clients and goes back to a draft (reportStatus published → in_progress, every report of the inspection back to a draft), and every client and agent link to the inspection expires at once. To keep working on a report WITHOUT withdrawing it, use the edit-again route instead. Requires publish capability. You must be on this inspection or hold the scheduleOthers permission; otherwise 403.',
}, { scopes: ['write'], tier: 'extended', capability: 'publish' }));

/**
 * POST /api/inspections/:id/publish
 */
export const publishRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/{id}/publish',
    tags: ["inspections"],
    summary: "Publish inspection for current tenant",
    // Task 10 — publish capability layered on top of the role gate. owner/admin
    // always pass; an inspector with permission_overrides {publish:false}
    // ("requires review") is 403'd here.
    middleware: [requireRole('owner', 'manager', 'inspector'), requireCapability('publish'), guardActOnJob, answerUnchangedPublish] as const,
    request: {
        params: z.object({ id: z.string().describe('Inspection whose report is published.') }),
        body: {
            content: {
                'application/json': {
                    schema: PublishInspectionSchema.describe('Which report to publish and the optional republish note and translation request.'),
                },
            },
        },
    },
    responses: {
        200: {
            content: {
                'application/json': {
                    schema: createApiResponseSchema(z.object({ reportUrl: z.string(), reportStatus: z.string(), isnSync: z.object({ ok: z.boolean(), isnReportId: z.string().optional(), error: z.string().optional() }).nullable().describe('Outcome of adding the report link to the ISN order named in Reference Number; null when ISN is not configured or the inspection has no Reference Number.'), unchangedSinceVersion: z.number().int().optional().describe('Present only when nothing had changed since this version, so nothing was published: no new version, no notices. Absent on a real publish.') })),
                },
            },
            description: 'Published',
        },
    },
    operationId: "publishInspection",
    description: "Publish an inspection report: sets reportStatus to published and returns the report URL. Fires the workspace's report.published automation rules on a first publish, so any client or agent notification is decided by those rules; a first publish close to a sibling report's delivery may be coalesced into that notification. A re-publish of a report that was opened with edit-again (clients still read its last version) is an amendment: it fires the report.amended rules only when notifyClient is true (default false). The choice covers every report-updated rule, not just the client's: with false none fire (the client's, the buyer's agent's, any custom or in-app one) and the report's notified-at stamp is left untouched, so an API or MCP caller that omits notifyClient on an amendment sends no report-updated notices. The response does not say whether notices were suppressed. When the publish is answered as unchanged, unchangedSinceVersion names the version still current. A republish after a retract is a fresh delivery and is decided by the rules as a first publish is. Also applies the automatic signature if one is configured, saves a frozen version snapshot (recorded with the optional summary; a report whose frozen copy would exceed 1 MB is refused with 413 before anything is published; the snapshot write is retried once and a second failure is logged as an error without failing the publish), writes an inspection.published audit entry, and in the background queues the Summary and Full PDFs (only when the PDF pipeline is enabled), produces the optional courtesy translation, and syncs the report link to an ISN connection if one exists (isnSync). The theme, requireSignature, requirePayment, recipients and sendAgreementCopy fields are accepted but not used. This call does not check publish readiness; read the readiness route first. Calling it again republishes and creates a new version, except when nothing has changed: if the results, the report status and the summary are the same as in the latest version and no translation is requested, the call answers 200 in the same shape without publishing again (no new version, automation, audit entry, translation, PDF or ISN sync; isnSync is null). Requires the publish capability on top of the owner, manager or inspector role. You must be on this inspection or hold the scheduleOthers permission; otherwise 403."
}, { scopes: ['write'], tier: 'extended', capability: 'publish' }));

/**
 * Issue #119 (Re-inspections) Task 4 — POST /api/inspections/:id/reinspect
 * Creates a new linked inspection that carries forward the selected still-open
 * flagged items from a published baseline report. 400 when the baseline is not
 * published.
 */
export const reinspectRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/{id}/reinspect',
    tags: ['inspections'],
    summary: 'Create a re-inspection from this (published) baseline report',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: {
        params: z.object({ id: z.string().describe('Baseline inspection id (original or a prior re-inspection; must be published).') }),
        body: { content: { 'application/json': { schema: CreateReinspectionSchema } } },
    },
    responses: {
        200: { content: { 'application/json': { schema: createApiResponseSchema(z.object({ id: z.string(), reinspectionRound: z.number() })) } }, description: 'Re-inspection created' },
        400: { description: 'Baseline not published / invalid' },
    },
    operationId: 'createReinspection',
    description: 'Creates a new linked inspection that carries forward the selected still-open flagged items from a published baseline report. A named inspector must be a member who can inspect (400 otherwise). Available to owner, manager, inspector and staff roles.',
}, { scopes: ['write'], tier: 'extended' }));

/**
 * Issue #119 (Re-inspections) Task 6 — GET /api/inspections/:id/reinspect-candidates
 * The still-open flagged items off a published baseline, so the hub's
 * "Create re-inspection" modal can list them with the carry-forward set
 * pre-checked. Empty array when the baseline is unpublished.
 */
export const reinspectCandidatesRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/{id}/reinspect-candidates',
    tags: ['inspections'],
    summary: 'Candidate carry-forward items for a re-inspection',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: { params: z.object({ id: z.string().min(1).describe('Baseline inspection id (the published report to re-inspect).') }) },
    responses: {
        200: {
            content: { 'application/json': { schema: createApiResponseSchema(z.object({
                candidates: z.array(z.object({
                    itemId: z.string(),
                    label: z.string(),
                    originalNotes: z.string().nullable(),
                    open: z.boolean(),
                })),
            })) } },
            description: 'Re-inspection candidate items',
        },
    },
    operationId: 'getReinspectCandidates',
    description: 'Returns the baseline report\'s flagged items (still-open ones pre-flagged) so the inspector can choose which to carry forward into a new re-inspection.',
}, { scopes: ['read'], tier: 'extended' }));
