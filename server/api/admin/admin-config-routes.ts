// Admin → Integration & config sub-router: route definitions (OpenAPI route
// objects + the request/response schemas they carry). Extracted verbatim from
// ./admin-config (this file sits on the size ratchet). Handlers stay in
// ./admin-config; the router there imports these definitions.
// Behavior-preserving: bodies are byte-identical moves.

import { createRoute, z } from '@hono/zod-openapi';
import { requireRole } from '../../lib/middleware/rbac';
import { requireCapability } from '../../lib/middleware/require-capability';
import { StripeConnectAccountSchema } from '../../lib/validations/admin.schema';
import { withMcpMetadata } from "../../lib/route-metadata-standards";

export const IntegrationConfigSchema = z.object({ // closed on purpose: features/plan-quota/ai-caps.ts
    appBaseUrl: z.string().optional().describe('Application base URL recorded in the company integration settings. Stored as given, without URL validation; an empty string removes the stored value'),
    turnstileSiteKey: z.string().optional().describe('Turnstile site key (the public half of the key pair) recorded in the company integration settings. Never put the secret key here; an empty string removes the stored value'),
    googleClientId: z.string().optional().describe('Google OAuth client id recorded in the company integration settings. The client secret does not belong here; an empty string removes the stored value'),
    streamCustomerSubdomain: z.string().optional().describe('Cloudflare Stream customer subdomain for self-host Stream video backend (e.g. customer.cloudflarestream.com).'),
}).openapi('IntegrationConfig');

// C-15 (2026-06-06): SecretsInputSchema + the POST /config/secrets route were
// RETIRED with the legacy `tenant_configs.secrets` store. Tenant secrets are
// written exclusively via PUT /api/secrets (canonical `secrets_enc`).

export const getConfigRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/config',
    tags: ["admin"],
    summary: 'Get integration config and masked secrets',
    middleware: [requireRole('owner')],
    responses: {
        200: {
            content: { 'application/json': { schema: z.object({ success: z.boolean(), data: z.object({ integrationConfig: IntegrationConfigSchema, secrets: z.record(z.string(), z.string()) }) }).openapi('ConfigResponse') } },
            description: 'Success',
        },
    },
    operationId: "listTenantConfig",
    description: "Returns the company's stored non-sensitive integration settings (appBaseUrl, turnstileSiteKey, googleClientId, streamCustomerSubdomain) as saved; keys never set are absent. The secrets field is always an empty object because the legacy secret store is retired; secrets are not readable through this route. Read-only. Restricted to the owner."
}, { scopes: ['admin'], tier: 'extended' }));


export const updateIntegrationConfigRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/config',
    tags: ["admin"],
    summary: 'Save non-sensitive integration config (plaintext)',
    middleware: [requireRole('owner')],
    request: { body: { content: { 'application/json': { schema: IntegrationConfigSchema.describe('Integration settings to merge into the stored set; keys left out are kept') } } } },
    responses: {
        200: { content: { 'application/json': { schema: z.object({ success: z.boolean() }) } }, description: 'Saved' },
    },
    operationId: "createTenantConfig",
    description: "Save the company's non-sensitive integration settings (appBaseUrl, turnstileSiteKey, googleClientId, streamCustomerSubdomain). The body is merged into what is stored: keys that are sent overwrite, keys that are left out are kept, and a key sent as an empty string is removed. The values are stored as plaintext, so secrets never go through this route. The change is audit-logged. Idempotent for the same body. Restricted to the owner."
}, { scopes: ['admin'], tier: 'extended' }));


// --- Widget Origin Allowlist ---

export const getWidgetOriginsRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/widget/origins',
    tags: ["admin"],
    summary: 'Get current widget allowed-origin list',
    middleware: [requireRole('owner', 'manager')],
    responses: {
        200: {
            content: { 'application/json': { schema: z.object({ success: z.literal(true), data: z.object({ origins: z.array(z.string()) }) }) } },
            description: 'Success',
        },
    },
    security: [{ bearerAuth: [] }],
    operationId: "listTenantWidgetOrigins",
    description: "Returns the company's allowlist of website origins that may embed the booking widget, as saved by the replace-list route. An empty array when none has been set. Not paginated. Read-only. Restricted to owners and managers."
}, { scopes: ['admin'], tier: 'extended' }));

export const setWidgetOriginsRoute = createRoute(withMcpMetadata({
    method: 'put',
    path: '/widget/origins',
    tags: ["admin"],
    summary: 'Replace widget allowed-origin list',
    middleware: [requireRole('owner', 'manager')],
    request: { body: { content: { 'application/json': { schema: z.object({ origins: z.array(z.string().min(1)).max(50).describe('Complete list of allowed origins, at most 50. Each must be an http or https origin and may contain at most one * wildcard (for example https://*.example.com)') }).describe('The full replacement origin allowlist; an empty list clears it') } } } },
    responses: {
        200: {
            content: { 'application/json': { schema: z.object({ success: z.literal(true), data: z.object({ origins: z.array(z.string()) }) }) } },
            description: 'Saved',
        },
    },
    security: [{ bearerAuth: [] }],
    operationId: "updateTenantWidgetOrigin",
    description: "Replace the company's allowlist of website origins that may embed the booking widget. The submitted list becomes the whole list, so entries that are not resent are removed. Every entry is validated first (http or https only, at most one wildcard) and nothing is saved if any entry is invalid. Idempotent for the same list. Restricted to owners and managers."
}, { scopes: ['admin'], tier: 'extended' }));

// --- Stripe Connect (inspector-facing) ---

export const getStripeConnectRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/stripe-connect',
    tags: ["admin"],
    summary: 'Get the tenant Stripe Connect account ID',
    middleware: [requireRole('owner', 'manager'), requireCapability('companyFinance')],
    responses: {
        200: {
            content: { 'application/json': { schema: z.object({ success: z.literal(true), data: z.object({ accountId: z.string().nullable() }) }) } },
            description: 'Success',
        },
    },
    security: [{ bearerAuth: [] }],
    operationId: "listTenantStripeConnect",
    description: "Returns the Stripe Connect account id (acct_...) linked to the company, or null when none is linked. Reads the stored id only and does not contact Stripe. Read-only. Restricted to owners and managers."
}, { scopes: ['admin'], tier: 'extended', capability: 'companyFinance' }));

export const setStripeConnectRoute = createRoute(withMcpMetadata({
    method: 'put',
    path: '/stripe-connect',
    tags: ["admin"],
    summary: 'Set the tenant Stripe Connect account ID',
    middleware: [requireRole('owner', 'manager'), requireCapability('companyFinance')],
    request: { body: { content: { 'application/json': { schema: StripeConnectAccountSchema.describe('The Stripe account to link to this company') } } } },
    responses: {
        200: {
            content: { 'application/json': { schema: z.object({ success: z.literal(true), data: z.object({ accountId: z.string() }) }) } },
            description: 'Saved',
        },
    },
    security: [{ bearerAuth: [] }],
    operationId: "updateTenantStripeConnect",
    description: "Link the company to a Stripe Connect account by its acct_ id, replacing any account already linked. The integrations list then reports Stripe as connected. Only the id format is checked; this call does not contact Stripe to confirm the account exists or has finished onboarding. The change is audit-logged. Idempotent for the same id. Restricted to owners and managers."
}, { scopes: ['admin'], tier: 'extended', capability: 'companyFinance' }));

export const deleteStripeConnectRoute = createRoute(withMcpMetadata({
    method: 'delete',
    path: '/stripe-connect',
    tags: ["admin"],
    summary: 'Disconnect the tenant Stripe Connect account',
    middleware: [requireRole('owner', 'manager'), requireCapability('companyFinance')],
    responses: {
        200: {
            content: { 'application/json': { schema: z.object({ success: z.literal(true), data: z.object({ accountId: z.null() }) }) } },
            description: 'Cleared',
        },
    },
    security: [{ bearerAuth: [] }],
    operationId: "deleteTenantStripeConnect",
    description: "Unlink the company's Stripe Connect account by clearing the stored acct_ id. Nothing is changed in Stripe itself, and invoices that already exist are not edited. The change is audit-logged. Idempotent: clearing an already-empty link succeeds. Restricted to owners and managers."
}, { scopes: ['admin'], tier: 'extended', capability: 'companyFinance' }));

// --- Earnings Summary ---

export const getEarningsSummaryRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/earnings-summary',
    tags: ["admin"],
    summary: 'Get aggregated invoice earnings (paid/pending/count)',
    middleware: [requireRole('owner', 'manager'), requireCapability('companyFinance')],
    responses: {
        200: {
            content: {
                'application/json': {
                    schema: z.object({
                        success: z.literal(true),
                        data: z.object({
                            paid: z.number(),
                            pending: z.number(),
                            count: z.number(),
                        }),
                    }),
                },
            },
            description: 'Success',
        },
    },
    security: [{ bearerAuth: [] }],
    operationId: "listTenantEarningsSummary",
    description: "Returns all-time invoice totals for the company, with amounts in integer cents: paid is the sum of paid invoices, pending is the sum of invoices that were sent but not yet paid, and count is the number of paid invoices. Voided invoices are excluded from all three, and invoices never sent (drafts) are not counted as pending. There is no date window or filter. Read-only. Restricted to owners and managers."
}, { scopes: ['admin'], tier: 'extended', capability: 'companyFinance' }));

// --- ICS Subscription Token ---

export const icsTokenRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/ics-token',
    tags: ["admin", "calendar"],
    summary: "List tenant ics token",
    middleware: [requireRole('owner', 'manager')],
    responses: {
        200: {
            content: {
                'application/json': {
                    schema: z.object({
                        success: z.literal(true),
                        data: z.object({ url: z.string() }),
                    }),
                },
            },
            description: 'Subscription URL',
        },
    },
    security: [{ bearerAuth: [] }],
    operationId: "listTenantIcsToken",
    description: "Returns the company-wide calendar subscription URL (/api/ics/<token>) that a calendar app can subscribe to. Despite being a GET, it has a side effect on first use: if the company has no calendar token yet, one is generated and saved, and later calls return the same URL. It never rotates an existing token. Anyone holding the URL can read the feed, so treat it as a secret. Restricted to owners and managers."
}, { scopes: ['admin'], tier: 'extended' }));


/**
 * GET /api/admin/system/br-smoke
 *
 * Diagnostic — invokes `env.BROWSER.fetch(url, { Accept: 'application/pdf' })`
 * and returns the raw outcome so an operator can confirm Cloudflare Browser
 * Run (formerly Browser Rendering) is provisioned for the account before
 * flipping `tenant_configs.enable_pdf_pipeline`. Does NOT persist anything;
 * does NOT count toward audit chain.
 *
 * Default probe URL is `https://example.com` — a stable third-party page
 * that should always render to a small (<10 KB) PDF when BR is live.
 * Override with `?url=` for richer testing (e.g. a published `/report/...`
 * route on the same Worker).
 */
const BrSmokeQuerySchema = z.object({
    url: z.string().url().optional().openapi({ example: 'https://example.com' }).describe('Target URL for the BR probe; defaults to https://example.com.'),
});
const BrSmokeResponseSchema = z.object({
    success: z.literal(true),
    data: z.object({
        bindingPresent: z.boolean().describe('Whether env.BROWSER is wired by wrangler.jsonc.'),
        probedUrl: z.string(),
        status: z.number().nullable().describe('HTTP status returned by env.BROWSER.fetch; null if the call threw.'),
        ok: z.boolean().describe('True iff status is 2xx AND content-type is application/pdf.'),
        contentType: z.string().nullable(),
        contentLength: z.number().nullable().describe('Body byte length read into memory (capped at 1 MB).'),
        durationMs: z.number().describe('Wall time for env.BROWSER.fetch round-trip.'),
        error: z.string().nullable().describe('Exception message if the call threw.'),
        hint: z.string().describe('Human-readable interpretation of the result.'),
    }),
});
export const brSmokeRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/system/br-smoke',
    tags: ['admin'],
    summary: 'Probe Cloudflare Browser Run binding (env.BROWSER) liveness',
    middleware: [requireRole('owner', 'manager')],
    request: { query: BrSmokeQuerySchema },
    responses: {
        200: {
            content: { 'application/json': { schema: BrSmokeResponseSchema } },
            description: 'Probe result — see hint field for interpretation.',
        },
    },
    operationId: 'brSmokeProbe',
    description: 'Operator diagnostic for confirming Browser Run is enabled before enabling the per-tenant PDF pipeline.',
}, { scopes: ['admin'], tier: 'extended' }));


/**
 * PATCH /api/admin/pdf-pipeline
 *
 * Toggle the per-tenant Browser-Run PDF pipeline flag
 * (`tenant_configs.enable_pdf_pipeline`). When false, all Spec 5A/5H render call-sites skip
 * `env.BROWSER.fetch()` to avoid burning Worker CPU on a binding that may
 * be unprovisioned. Default for a fresh tenant is false.
 *
 * Note: the same field is also accepted by `POST /api/admin/branding`
 * alongside other tenant config — this endpoint exists for ops automation
 * that wants a single-purpose URL without touching unrelated fields.
 */
const PdfPipelineToggleSchema = z.object({
    enabled: z.boolean().openapi({ example: true }).describe('Whether to enable the server-side PDF rendering pipeline for this tenant.'),
});
const PdfPipelineResponseSchema = z.object({
    success: z.literal(true),
    data: z.object({
        tenantId: z.string(),
        enabled: z.boolean(),
    }),
});
export const togglePdfPipelineRoute = createRoute(withMcpMetadata({
    method: 'patch',
    path: '/pdf-pipeline',
    tags: ['admin'],
    summary: 'Toggle the per-tenant Browser-Run PDF rendering pipeline',
    middleware: [requireRole('owner', 'manager')],
    request: {
        body: { content: { 'application/json': { schema: PdfPipelineToggleSchema } } },
    },
    responses: {
        200: {
            content: { 'application/json': { schema: PdfPipelineResponseSchema } },
            description: 'Pipeline flag persisted; new value echoed.',
        },
    },
    operationId: 'togglePdfPipeline',
    description: 'Flips tenant_configs.enable_pdf_pipeline (Spec 5A / Spec 5H gate). Verify env.BROWSER liveness with GET /api/admin/system/br-smoke first.',
}, { scopes: ['admin'], tier: 'extended' }));
