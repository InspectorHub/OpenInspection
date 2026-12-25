// Route definitions for the report-delivery sub-router: structured report data,
// repair list, recipients, hub payload, PDF refresh/download and Word export.
// Split out of ./report-delivery.ts at the 400-line ceiling; the handlers and
// the registration order stay there. Behavior-preserving move: no logic changed.
import { createRoute, z } from '@hono/zod-openapi';
import { requireRole } from '../../lib/middleware/rbac';
import { createApiResponseSchema } from '../../lib/validations/shared.schema';
import { withMcpMetadata } from '../../lib/route-metadata-standards';
import { guardSendReport } from './report-send-guards';
import {
    InspectionRecipientsResponseSchema,
    InspectionHubResponseSchema,
    ReportDataFullSchema,
} from '../../lib/validations/inspection.schema';
import { SendReportSchema, SendReportResponseDataSchema } from '../../lib/validations/send-report.schema';

export const sendReportPdfRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/{id}/send-report-pdf',
    tags: ["inspections"],
    summary: 'Send the inspection report to one or more role-keyed recipients',
    middleware: [requireRole('owner', 'manager', 'inspector'), guardSendReport],
    request: {
        params: z.object({ id: z.string().trim().min(1).describe('Inspection whose report is sent.') }),
        body: {
            content: {
                'application/json': { schema: SendReportSchema },
            },
        },
    },
    responses: {
        200: {
            content: { 'application/json': { schema: createApiResponseSchema(SendReportResponseDataSchema) } },
            description: 'Report email(s) sent (see data.sentTo / data.skipped for per-recipient outcome)',
        },
        400: { description: 'Malformed request body (no recipients, or a recipient with neither contactId nor email)' },
        404: { description: 'Inspection not found' },
    },
    security: [{ bearerAuth: [] }],
    operationId: "createInspectionSendReportPdf",
    description: "Renders the report PDF once and sends it (or a text-only fallback if rendering fails) to every recipient in the request body, each with their own role-keyed portal link. Per-recipient failures (no resolvable email, unknown roleKey, send failure) are collected in the response and do not fail the whole request. Available to owner and manager roles, and to inspectors assigned to the inspection or granted the scheduleOthers capability. The report must be published (409 NOT_PUBLISHED otherwise). At most 10 recipients per request, each a person already on the inspection (matched by contact id, or by that person's email); anything else is refused with 400. The same recipient is sent the same inspection at most 3 times per hour (429 after that); only reports that were actually delivered count, so a request refused or failed for that recipient does not use up the allowance."
}, { scopes: ['write'], tier: 'extended' }));

/**
 * GET /api/inspections/:id/report-data
 */
export const getReportDataRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/{id}/report-data',
    tags: ["inspections"],
    summary: 'Get structured report data',
    request: {
        params: z.object({ id: z.string().describe('Inspection id.') }),
        query: z.object({
            reportId: z.string().min(1).optional().describe('Which report of the inspection to render; absent means the primary report. A report applied from its own template renders that template\u2019s snapshot.'),
        }),
    },
    responses: {
        200: {
            content: {
                'application/json': {
                    schema: createApiResponseSchema(ReportDataFullSchema),
                },
            },
            description: 'Report data',
        },
    },
    operationId: "listInspectionReportData",
    description: "Return the structured report payload of an inspection: header facts, rating levels, rating counts and sections with their items. Pass reportId to render a specific report of the inspection instead of the primary one."
}, { scopes: ['read'], tier: 'extended' }));

/**
 * GET /api/inspections/:id/repair-list
 *
 * Track E1 — flat punch-list of every defect-rated
 * item across the inspection, suitable for handing to a contractor or
 * realtor. Authenticated route; the public viewer page hits the same
 * service via a server-side render at /inspections/:id/repair-list.
 */
const RepairListEntrySchema = z.object({
    sectionId:           z.string(),
    sectionTitle:        z.string(),
    itemId:              z.string(),
    itemLabel:           z.string(),
    comment:             z.string(),
    location:            z.string().nullable(),
    category:            z.enum(['safety', 'recommendation', 'maintenance']),
    recommendationId:    z.string().nullable(),
    recommendationLabel: z.string().nullable(),
    // No estimateLow / estimateHigh: the platform publishes no repair price,
    // and this response is on the MCP `extended` tier (see
    // scripts/check-price-capability.mjs).
    photos:              z.array(z.object({ key: z.string(), url: z.string() })),
    source:              z.enum(['canned', 'custom']),
});
const RepairListResponseSchema = z.object({
    inspection: z.object({
        id:              z.string(),
        propertyAddress: z.string(),
        date:            z.string().nullable(),
        inspectorName:   z.string().nullable(),
    }),
    defects: z.array(RepairListEntrySchema),
    totals: z.object({
        count:           z.number(),
        safety:          z.number(),
        recommendation:  z.number(),
        maintenance:     z.number(),
        // Counts, not money — `estimateLowSum` / `estimateHighSum` are gone.
    }),
    showEstimates: z.boolean(),
});

export const getRepairListRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/{id}/repair-list',
    tags: ["inspections"],
    summary: 'Get aggregated repair list (defects-only punch list)',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: { params: z.object({ id: z.string().describe('Id of the inspection whose repair list to return.') }) },
    responses: {
        200: {
            content: { 'application/json': { schema: createApiResponseSchema(RepairListResponseSchema) } },
            description: 'Repair list',
        },
    },
    operationId: "listInspectionRepairList",
    description: "Returns the inspection's repair list: a flat list of every defect marked as included in the report, both defects picked from the template's canned comments and custom ones the inspector added, each with section and item, comment, location, category (safety, recommendation or maintenance), recommendation, photos and a source flag (canned or custom). Defects marked as not included are omitted. totals gives the overall count and a count per category; no repair costs are published. Custom defects carry no photos in this list. Returns 404 when the inspection is not in this company. Read-only. Available to owner, manager and inspector roles."
}, { scopes: ['read'], tier: 'extended' }));

/**
 * Round-2 F1 — GET /api/inspections/:id/recipients
 * Returns the multi-party list (client + buyer agent + listing agent) that
 * the Publish modal renders per-recipient Email/Text checkboxes against.
 */
export const recipientsRoute = createRoute(withMcpMetadata({
    method:  'get',
    path:    '/{id}/recipients',
    tags: ["inspections"],
    summary: 'List the recipients eligible for the Publish modal',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: { params: z.object({ id: z.string().describe('Id of the inspection whose eligible recipients to list.') }) },
    responses: {
        200: {
            content: { 'application/json': { schema: InspectionRecipientsResponseSchema } },
            description: 'Recipient list',
        },
    },
    operationId: "listInspectionRecipients",
    description: "Lists the people the Publish dialog can send the report to for one inspection: the client, the buyer's agent and the listing agent, as {contactId, name, role (client, agent_buyer or agent_listing), email, phone}. People in other roles (such as co-clients or attorneys) and people with neither an email nor a phone are left out. Returns 404 when the inspection is not in this company. Read-only; sends nothing. Available to owner, manager and inspector roles."
}, { scopes: ['read'], tier: 'extended' }));

/**
 * GET /api/inspections/:id/hub
 *
 * Issue #111 — single aggregate payload powering the `/inspections/:id` hub
 * page. One round trip drives all six blocks (People / Schedule / Services /
 * Agreement / Invoice / Report status). 404 when the inspection does not exist
 * or belongs to another tenant.
 */
export const hubRoute = createRoute(withMcpMetadata({
    method:  'get',
    path:    '/{id}/hub',
    tags: ['inspections'],
    summary: 'Aggregate hub payload (people, schedule, services, agreement, invoice, report status)',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: { params: z.object({ id: z.string().min(1).describe('Inspection identifier') }) },
    responses: {
        200: {
            content: { 'application/json': { schema: InspectionHubResponseSchema } },
            description: 'Inspection hub payload',
        },
        404: { description: 'Inspection not found in this tenant' },
    },
    operationId: 'getInspectionHub',
    description: 'Returns one aggregate payload for the inspector portal page so the loader makes a single round trip: core inspection fields, the people card, booked service lines, the tenant agreement templates, this inspection\'s agreement requests, the most recent invoice, and the publish-readiness summary.',
}, { scopes: ['read'], tier: 'extended' }));

// ── Spec 5A — report PDF render pipeline (download side) ───────────────────
// POST /{id}/pdf/refresh re-enqueues Summary + Full renders; GET /{id}/pdf
// streams (on-demand renders if needed) the requested PDF. These sit on the
// delivery side of the report lifecycle; the publish/state-machine routes live
// in ./publish.ts.
export const refreshPdfRoute = createRoute(withMcpMetadata({
    method: 'post', path: '/{id}/pdf/refresh',
    tags: ["inspections"],
    summary: 'Refresh PDF renders (Summary + Full)',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: { params: z.object({ id: z.string().describe('Inspection whose report PDFs are re-rendered.') }) },
    responses: {
        202: {
            content: { 'application/json': { schema: createApiResponseSchema(z.object({
                status: z.string(),
                summary: z.string(),
                full: z.string(),
            })) } },
            description: 'PDF renders enqueued',
        },
    },
    operationId: "refreshInspection",
    description: "Force a fresh render of both report PDFs (Summary and Full) for an inspection. Marks both as queued, answers 202 immediately and renders in the background, replacing the stored PDF for the current version rather than an archived one; poll the PDF download route for the result. Returns 403 when the PDF pipeline is switched off for the company (Settings, Reports). The inspection id is not checked for existence. Safe to repeat, each call just queues another render. Restricted to owners, managers and inspectors."
}, { scopes: ['write'], tier: 'extended' }));

// ── Commercial PCA Phase W Task 4 — .docx export status + download ─────────
// POST /{id}/export/word (Task 5) enqueues the build job; these two GETs are
// the polling status endpoint and the streaming R2 download the UI's
// "Export to Word" button (Task 6) uses once status flips to 'ready'.
export const getExportStatusRoute = createRoute(withMcpMetadata({
    method: 'get', path: '/{id}/export/{exportId}',
    tags: ["inspections"],
    summary: 'Get Word export status',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: {
        params: z.object({
            id: z.string().min(1).describe('Inspection identifier'),
            exportId: z.string().min(1).describe('report_exports row id'),
        }),
    },
    responses: {
        200: {
            content: { 'application/json': { schema: createApiResponseSchema(z.object({
                status: z.enum(['queued', 'building', 'ready', 'failed']),
                r2Key: z.string().nullable().optional(),
                error: z.string().nullable().optional(),
            })) } },
            description: 'Export status',
        },
        404: { description: 'Export not found' },
    },
    operationId: "getInspectionExportStatus",
    description: "Poll the status of a queued/building .docx export (Commercial PCA Phase W).",
}, { scopes: ['read'], tier: 'extended' }));

// Commercial PCA Phase W Task 5 — enqueue the async .docx build. Async-only
// (no synchronous fast path — see the plan's Global Constraints): this route
// only writes a `queued` status row and sends the job envelope; the queue
// consumer (server/services/report-export-consumer.ts) does all the work.
export const enqueueWordExportRoute = createRoute(withMcpMetadata({
    method: 'post', path: '/{id}/export/word',
    tags: ["inspections"],
    summary: 'Enqueue a .docx export of the commercial PCA report',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: {
        params: z.object({ id: z.string().min(1).describe('Inspection identifier') }),
    },
    responses: {
        202: {
            content: { 'application/json': { schema: createApiResponseSchema(z.object({ exportId: z.string() })) } },
            description: 'Export enqueued',
        },
        400: { description: 'Word export is only available for commercial PCA reports' },
        503: { description: 'Word export queue not configured on this deployment' },
    },
    operationId: "createInspectionExportWord",
    description: "Enqueue an async .docx export build (Commercial PCA Phase W). Async-only — every export goes through the queue regardless of size.",
}, { scopes: ['write'], tier: 'extended' }));

export const downloadExportRoute = createRoute(withMcpMetadata({
    method: 'get', path: '/{id}/export/{exportId}/download',
    tags: ["inspections"],
    summary: 'Download the built .docx export',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: {
        params: z.object({
            id: z.string().min(1).describe('Inspection identifier'),
            exportId: z.string().min(1).describe('report_exports row id'),
        }),
    },
    responses: {
        200: {
            content: { 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': { schema: z.any() } },
            description: '.docx bytes',
        },
        404: { description: 'Export not found or not ready' },
    },
    operationId: "downloadInspectionExport",
    description: "Stream the .docx bytes for a ready export from R2 (Commercial PCA Phase W).",
}, { scopes: ['read'], tier: 'extended' }));

export const downloadPdfRoute = createRoute(withMcpMetadata({
    method: 'get', path: '/{id}/pdf',
    tags: ["inspections"],
    summary: 'Download report PDF (Summary or Full)',
    middleware: [requireRole('owner', 'manager', 'inspector')] as const,
    request: {
        params: z.object({ id: z.string().describe('Id of the inspection whose report PDF to download.') }),
        query: z.object({ type: z.enum(['summary', 'full']).default('full').describe('Which PDF to download: summary or the full report.') }),
    },
    responses: {
        200: {
            content: { 'application/pdf': { schema: z.any() } },
            description: 'PDF bytes',
        },
    },
    operationId: "listInspectionPdf",
    description: "Downloads the inspection's report PDF as an attachment, either the full report (default) or the summary. Always renders the current content: a stored render is reused when the report content is unchanged, otherwise it is rendered on demand, so a first call can be slow; frozen per-version PDFs are not served here. Returns 503 when the deployment has no PDF rendering or storage configured, 404 when the inspection is not in this company or the stored file is missing. Responses are marked private with a 5 minute cache lifetime. Available to owner, manager and inspector roles."
}, { scopes: ['read'], tier: 'extended' }));
