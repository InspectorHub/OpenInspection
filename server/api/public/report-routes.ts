/**
 * Public report route definitions (`/api/public/*` token-gated report,
 * photo, PDF, invoice, pay-intent and report-gate routes).
 *
 * Split out of `../public-report.ts` (file-size cap): the `createRoute`
 * declarations and the two response schemas the API-schema tests import.
 * The handlers stay in `public-report.ts`, which registers them against
 * these routes.
 */

import { createRoute, z } from '@hono/zod-openapi';
import { withMcpMetadata } from '../../lib/route-metadata-standards';
import { createApiResponseSchema } from '../../lib/validations/shared.schema';
import { PublicInvoiceBodySchema } from '../../lib/validations/invoice.schema';
import { PublicReportResponseSchema } from '../../lib/validations/courtesy-translation.schema';

export const reportRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/report/{tenant}/{id}',
    tags: ['public'],
    summary: 'Public token-gated inspection report data',
    request: {
        params: z.object({
            tenant: z.string().describe('Tenant slug (display only; tenant is resolved from the token).'),
            id: z.string().describe('Inspection id.'),
        }),
        query: z.object({
            token: z.string().optional().describe('Persistent portal access token.'),
            render: z.string().optional().describe('Server-minted render token (headless PDF only).'),
        }),
    },
    responses: {
        200: { content: { 'application/json': { schema: PublicReportResponseSchema } }, description: 'Report data' },
        404: { description: 'Not found, or the token names nothing' },
        410: { description: 'The link was valid but has expired or been revoked (IA-36 ⑨) — code REPORT_LINK_EXPIRED / REPORT_LINK_REVOKED' },
    },
    operationId: 'getPublicReport',
    description: 'Public, no-login report data resolved via a persistent portal token (a tokenized link). 404 when the token is missing or names nothing; 410 when a real link has expired or been revoked, so the page can explain what happened instead of showing a not-found.',
}, { scopes: [], tier: 'extended' }));

// A-9 — Public token-scoped photo serve for the no-login report viewer. Mirrors
// the authed editor serve route, but resolves the tenant from the portal/share
// token (NEVER the `:tenant` path segment) and confirms the photo key belongs to
// that tenant + inspection before streaming. The R2 key (which contains '/')
// travels as a query param to avoid path-segment splitting.
export const reportPhotoRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/report/{tenant}/{id}/photo',
    tags: ['public'],
    summary: 'Public token-gated inspection photo',
    request: {
        params: z.object({
            tenant: z.string().describe('Tenant slug (display only; tenant is resolved from the token).'),
            id: z.string().describe('Inspection id.'),
        }),
        query: z.object({
            key: z.string().describe('Photo key as a report response states it, relative to the company: `inspections/<inspectionId>/...` (a credential badge: `credentials/<id>/logo-...`). The full form `<companyId>/inspections/<inspectionId>/...` is also accepted, so links issued earlier keep working.'),
            token: z.string().optional().describe('Persistent portal access token.'),
            download: z.string().optional().describe('Set to "1" to force an attachment download named after the original file.'),
            render: z.string().optional().describe('Server-minted render token (headless PDF only).'),
            w: z.string().optional().describe('Optional max width in px for an on-the-fly WebP thumbnail; omitted serves the original.'),
            v: z.string().optional().describe('Badge render variant for a credential badge key: email | reportSignature | reportCover. Omitted or unrecognised serves the original, never an error.'),
        }),
    },
    responses: {
        200: { content: { 'image/*': { schema: z.any() } }, description: 'Photo bytes' },
        404: { description: 'Not found or token invalid/expired' },
    },
    operationId: 'getPublicReportPhoto',
    description: 'Public, no-login inspection photo gated by the same portal token as the report data. 404 when the token is invalid or the key is outside the token\'s tenant + inspection.',
}, { scopes: [], tier: 'extended' }));

// Public token-gated report PDF download. Mirrors the owner on-demand PDF
// endpoint (Task 7) but authenticates via the persistent portal token only —
// no owner-preview, no render-token acceptance (the handler mints its own
// render token internally for the headless renderer).
export const reportPdfDownloadRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/report/{tenant}/{id}/pdf',
    tags: ['public'],
    summary: 'Public token-gated report PDF download',
    request: {
        params: z.object({
            tenant: z.string().describe('Tenant slug (display only; tenant is resolved from the token).'),
            id: z.string().describe('Inspection id.'),
        }),
        query: z.object({
            token: z.string().optional().describe('Persistent portal access token.'),
            type: z.enum(['summary', 'full']).optional().describe('Report variant. Defaults to full.'),
        }),
    },
    responses: {
        200: { content: { 'application/pdf': { schema: z.any().describe('Report PDF bytes') } }, description: 'Report PDF' },
        404: { description: 'Not found or token invalid/expired' },
        503: { description: 'PDF rendering is not configured on this deployment' },
    },
    operationId: 'getPublicReportPdf',
    description: 'Public, no-login report PDF resolved via a persistent portal token. Renders on demand and caches by version (published reports = immutable archive). 404 when the token is missing/expired/revoked or does not match the inspection.',
}, { scopes: [], tier: 'extended' }));

/**
 * IA-34 — the invoice + pay-intent pair is gated by `resolveClientActor`, the
 * SAME guard the client documents/messages routes use: a live per-recipient
 * portal `?token=` for THIS inspection, or the `__Host-portal_session` cookie,
 * and only for `client` / `co_client` role kinds. The inspection id is an
 * identifier, never a credential — a bare id now 401s on both routes.
 *
 * The actor's tenantId is AUTHORITATIVE (it comes off the token/grant row).
 * The tenant-by-inspection-id router still resolves a tenant for these paths
 * (that is what loads the tenant's own Stripe keys into `c.env`), so the
 * pay-intent handler asserts the two agree before charging anything.
 */
// Shape lives in validations/invoice.schema.ts — both public pay surfaces in
// `app/` derive their wire type from it, and `app/` may only import server/lib.
const PublicInvoiceSchema = PublicInvoiceBodySchema.nullable();

export const invoiceRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/inspections/{id}/invoice',
    tags: ['public'],
    summary: 'Public invoice for an inspection (pay-link landing)',
    request: {
        params: z.object({ id: z.string().describe('Inspection id the invoice belongs to.') }),
        query: z.object({
            token: z.string().optional().describe('Persistent per-recipient portal access token (or present the __Host-portal_session cookie instead).'),
        }),
    },
    responses: {
        200: { content: { 'application/json': { schema: createApiResponseSchema(PublicInvoiceSchema) } }, description: 'Invoice (or null if none)' },
        401: { description: 'No live client/co_client grant for this inspection' },
    },
    operationId: 'getPublicInvoice',
    description: "Public, no-login invoice for an inspection, gated by the recipient's portal token (?token=) or the unified-portal session cookie. Only client/co_client grants are accepted; tenantId comes from the resolved grant, never the URL.",
}, { scopes: [], tier: 'extended' }));

// Public Stripe PaymentIntent mint for the invoice pay-panel (bring-your-own-keys:
// the tenant's OWN Stripe secret key is loaded per-request into c.env by the
// integration-secrets middleware). Returns the client secret + the tenant's
// publishable key so the browser can mount Stripe Elements inline.
export const PayIntentSchema = z.object({
    clientSecret: z.string(),
    publishableKey: z.string(),
    amountCents: z.number(),
});

export const payIntentRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/inspections/{id}/pay-intent',
    tags: ['public'],
    summary: 'Start a Stripe card payment for an inspection invoice',
    request: {
        params: z.object({ id: z.string().describe('Inspection id the invoice belongs to.') }),
        query: z.object({
            token: z.string().optional().describe('Persistent per-recipient portal access token (or present the __Host-portal_session cookie instead).'),
        }),
    },
    responses: {
        200: { content: { 'application/json': { schema: createApiResponseSchema(PayIntentSchema) } }, description: 'PaymentIntent client secret + publishable key' },
        401: { description: 'No live client/co_client grant for this inspection' },
        404: { description: 'Invoice not found' },
        409: { description: 'Invoice is not payable (already paid / $0)' },
        503: { description: 'Stripe is not configured for this tenant, or the charge could not be started' },
    },
    operationId: 'createPublicPayIntent',
    description: "Mints a Stripe PaymentIntent for the inspection's invoice using the tenant's own Stripe keys. Gated by the recipient's portal token (?token=) or the unified-portal session cookie — client/co_client grants only.",
}, { scopes: [], tier: 'extended' }));

// Public report-gate (③-A.2). The "report blocked, here's why + CTA" page,
// resolved by tenant slug + id (no token — pre-report). Returns only
// non-sensitive gate fields (reason + branding + inspector contact + amount).
export const ReportGateResponseSchema = z.object({
    reason: z.enum(['payment', 'agreement']),
    companyName: z.string(),
    primaryColor: z.string().nullable(),
    actionUrl: z.string(),
    actionLabel: z.string(),
    propertyAddress: z.string().nullable(),
    inspectorName: z.string().nullable(),
    inspectorEmail: z.string().nullable(),
    inspectorPhone: z.string().nullable(),
    inspectorLicense: z.string().nullable(),
    scheduledDate: z.string().nullable(),
    amountCents: z.number().nullable(),
    currency: z.string().nullable(),
    locale: z.string(),
}).nullable();

export const reportGateRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/report-gate/{tenant}/{id}',
    tags: ['public'],
    summary: 'Public report-gate status (why the report is blocked + CTA)',
    request: {
        params: z.object({
            tenant: z.string().describe('Tenant slug (display + CTA-URL building; tenant is resolved from the slug).'),
            id: z.string().describe('Inspection id.'),
        }),
        query: z.object({
            token: z.string().optional().describe('Persistent portal access token of the recipient; without it the payload carries no signer link.'),
        }),
    },
    responses: {
        200: { content: { 'application/json': { schema: createApiResponseSchema(ReportGateResponseSchema) } }, description: 'Gate payload (or null when the report is not gated)' },
        404: { description: 'Tenant not resolved' },
    },
    operationId: 'getPublicReportGate',
    description: 'Public, no-login report-gate status resolved by tenant slug + inspection id. Returns the outstanding gate (agreement before payment) with branding, inspector contact, and amount due — or null when the report is not gated.',
}, { scopes: [], tier: 'extended' }));
