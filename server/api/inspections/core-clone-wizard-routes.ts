// Clone + create-from-wizard route definitions. Split out of `./core.ts`
// for line-count reasons; the handlers stay on the `coreRoutes` chain there
// and the route objects are unchanged.
import { createRoute, z } from '@hono/zod-openapi';
import { requireRole, denyStaff } from '../../lib/middleware/rbac';
import { createApiResponseSchema } from '../../lib/validations/shared.schema';
import { InspectionSchema } from '../../lib/validations/inspection.schema';
import { CreateInspectionFromWizardSchema } from '../../lib/validations/wizard.schema';
import { withMcpMetadata } from '../../lib/route-metadata-standards';

/**
 * POST /api/inspections/:id/clone
 */
export const cloneInspectionRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/{id}/clone',
    tags: ["inspections"],
    summary: "Clone inspection for current tenant",
    request: {
        params: z.object({ id: z.string().trim().min(1).describe('Id of the inspection to copy.') }),
    },
    middleware: [requireRole('owner', 'manager', 'inspector')],
    responses: {
        201: {
            content: {
                'application/json': {
                    schema: createApiResponseSchema(z.object({ inspection: InspectionSchema })),
                },
            },
            description: 'Created',
        },
    },
    operationId: "cloneInspection",
    description: "Creates a new inspection as a copy of an existing one. The copy gets a new id, today's date and time, status requested, payment status unpaid and an in-progress report. The booking and property details, price and requirements are carried over; report state, signature settings, cover photo, cancellation and unlock records, and re-inspection links are not. The source's client and agent links and its lead and helper assignments are copied onto it. Findings, photos and reports are not copied by this route. Counts as one new inspection against the company's plan quota, and a quota-threshold notice may be sent when the limit is approached. Records an inspection.create audit entry noting the source id. Not idempotent: each call makes another copy. Responds 404 if the source is missing. Available to owner, manager, inspector and staff roles."
}, { scopes: ['write'], tier: 'extended' }));

// -----------------------------------------------------------------------------
// Design System 0520 subsystem B phase 5 task 5.3 — NewInspectionWizard create.
// -----------------------------------------------------------------------------
// Sibling endpoint to POST /api/inspections (the legacy single-step create).
// 4-step wizard payload validated by CreateInspectionFromWizardSchema.
// Returns the new inspection id so the wizard factory redirects to
// /inspections/:id/edit on success.
export const createFromWizardRoute = createRoute(withMcpMetadata({
    method:     'post',
    path:       '/wizard',
    tags: ["inspections"],
    summary:    'Create an inspection from the 4-step NewInspectionWizard',
    middleware: [requireRole('owner', 'manager', 'inspector'), denyStaff] as const,
    request: {
        body: { content: { 'application/json': { schema: CreateInspectionFromWizardSchema.describe('The wizard answers: property facts, requested services, schedule and team assignment.') } } },
    },
    responses: {
        200: {
            description: 'Created',
            content: { 'application/json': { schema: z.object({
                success: z.literal(true),
                data:    z.object({ id: z.string() }),
            }) } },
        },
        400: { description: 'Validation error' },
    },
    operationId: "createInspectionWizard",
    description: "Creates an inspection from the new-inspection wizard payload (property, services, schedule and team) and returns the new inspection id. The signed-in user becomes the inspector, unless their role cannot inspect (staff), in which case the inspection starts unassigned unless team mode names a lead; a named lead or helper must be a member who can inspect (400 otherwise). The scheduled date and start time are combined into the inspection date. The client is not collected here: the inspection is created with the placeholder client name Private Client and no contact details, so attach a client afterwards. The services list is validated but this route does not use it to create anything. Property type and commercial subtype (only honoured for commercial) are applied after creation. When team mode is on, the lead defaults to the signed-in user and the helpers are assigned; when it is off, any lead or helpers sent are ignored and the creator is the sole assignee. Counts against the company's plan quota. Unlike the plain create route it responds 200, not 201. Available to owner, manager and inspector roles; staff get 403."
}, { scopes: ['write'], tier: 'extended' }));

