import { eq, and, isNull } from 'drizzle-orm';
import { inspections, tenants } from '../lib/db/schema';
import { createApiRouter } from '../lib/openapi-router';
import { mounted, type ApiOf } from '../lib/api-schema';
import { resolvePortalAccess } from '../lib/public-access';
import { resolveClientActor } from '../lib/portal-client-actor';
import publicViewTrackingRoutes, { viewTrackingRouteConfigs } from './public/view-tracking';
// Re-exported for existing importers (tests); both now live in lib/.
export { resolveOwnerPreviewToken } from '../lib/public-access';
export { resolveRenderAccess } from '../lib/render-token';
import { InvoiceNotPayableError } from '../lib/stripe-helpers';
import { getOutstandingCents } from '../services/payment-ledger.service';
import { companyStripeKeysComplete } from '../lib/integrations/stripe-keys';
import { logger } from '../lib/logger';
import { buildRenderReportUrl } from '../lib/public-urls';
import { getBookingHost, getBaseUrl } from '../lib/url';
import { publicReportAccessAllowed } from '../lib/report-access';
import { resolveClientTenant, releaseGateFor, authorizeReportMedia, companySlugFor } from '../lib/report-link-access';
import publicReportVideoRoutes, { reportVideoRouteConfigs } from './public/report-video';
import publicVerifyRoutes, { publicVerifyRouteConfigs } from './public/verify';
import publicInspectorProfileRoutes, { publicInspectorProfileRouteConfigs } from './public/inspector-profile';
import { PublicInvoiceBodySchema, PUBLIC_INVOICE_FIELDS } from '../lib/validations/invoice.schema';
import { getDrizzle } from '../lib/route-helpers';
import {
    reportRoute,
    reportPhotoRoute,
    reportPdfDownloadRoute,
    invoiceRoute,
    payIntentRoute,
    reportGateRoute,
} from './public/report-routes';
import { registerReportHandler } from './public/report-handlers';
// Re-exported for existing importers (API-schema tests); the schemas live in ./public/report-routes.
export { PayIntentSchema, ReportGateResponseSchema } from './public/report-routes';
import { projectFields } from '../lib/response-projection';
import { serveReportPhoto } from '../lib/report-link-photo';

/**
 * Public, no-login portal endpoints (`/api/public/*`). Access is gated by the
 * persistent per-(recipient, order) portal token (a tokenized-link
 * model). The token is the credential; tenantId is resolved from it, NEVER from
 * the URL `:tenant` segment.
 */

const app = createApiRouter();
app.route('/', publicVerifyRoutes);
app.route('/', publicViewTrackingRoutes);
app.route('/', publicReportVideoRoutes);
registerReportHandler(app);
app.openapi(reportPhotoRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { key, token, download, render, w, v } = c.req.valid('query');
    // Same proof and the same two gates as the report data: a gate that holds the report but serves its photographs is not a gate.
    const access = await authorizeReportMedia(c, id, { token, render });
    if (!access) return c.notFound();
    // Ownership is checked on the full key inside (report-link-keys.ts): the request may name it relative to the company
    // (what a response carries) or in full (links issued earlier).
    const photo = await serveReportPhoto(c.env, { key, width: w, download: download === '1', variant: v }, access.tenantId, id);
    return photo ?? c.notFound();
});
app.openapi(reportPdfDownloadRoute, async (c) => {
    const { tenant, id } = c.req.valid('param');
    const { token, type } = c.req.valid('query');
    const reportType = type ?? 'full';

    // Auth: portal token + legacy agent-view-token bridge only.
    // No owner-preview, no render-token acceptance — this is a public
    // client-facing endpoint; the handler mints its own render token for
    // the headless renderer below.
    const tenantId = (await resolveClientTenant(c, token, id))?.tenantId ?? null;
    if (!tenantId) return c.notFound();

    if (!c.env.BROWSER || !c.env.PHOTOS) {
        return c.json({ success: false as const, error: { code: 'PDF_UNAVAILABLE', message: 'PDF rendering is not configured on this deployment.' } }, 503);
    }

    const db = getDrizzle(c);
    const insp = await db
        .select({ status: inspections.status, reportStatus: inspections.reportStatus })
        .from(inspections)
        .where(and(eq(inspections.id, id), eq(inspections.tenantId, tenantId), isNull(inspections.deletedAt)))
        .get();
    if (!insp) return c.notFound();
    // Publish gate: this is a pure client-facing endpoint (no owner-preview, no
    // render token), so block whenever the report is not currently published.
    // Same two gates. This is the pure client-facing download; the headless
    // renderer reaches the report through its own render token above, so
    // gating here does not block the PDF from being BUILT, only from being
    // handed to a client who has not cleared the hold.
    const pdfReleaseGate = await releaseGateFor(c.var.services, id, tenantId, false);
    if (!publicReportAccessAllowed({ renderMode: false, ownerPreview: false, reportStatus: insp.reportStatus, releaseGate: pdfReleaseGate })) {
        // Same two meanings as the payload door above. Answering NOT_PUBLISHED
        // for a held report tells a client who owes money that their inspector
        // has not finished — the wrong fact, and it points them at the wrong
        // person to fix it.
        return c.json(pdfReleaseGate
            ? { success: false as const, error: { code: 'REPORT_GATED', message: 'This report has not been released yet.' } }
            : { success: false as const, error: { code: 'NOT_PUBLISHED', message: 'This report is not published.' } }, 403);
    }
    // The client's PDF is the PUBLISHED version, like the report page they read: the render is pinned to that version through the
    // signed render token, and the cache key is the version's own content hash, so a later edit of the live tables cannot change
    // what a client downloads. The same version is also what the verify page serves, so the two share one stored render. A report
    // with no version row (not yet frozen) keeps the live hash.
    // The report page is frozen at that same version (getReportData overlays the snapshot's findings and units), so the
    // render, the page and the cache key all describe one document.
    const latest = await c.var.services.reportVersion.getLatestPublished(tenantId, id);
    const versionNumber = latest?.versionNumber ?? null;
    // The slug in the render URL comes from the company's own row. The URL segment is the caller's text: it is not a path the
    // headless browser (which carries a render token) may be steered by.
    const slug = await companySlugFor(c, tenantId, tenant);
    const reportUrl = await buildRenderReportUrl(getBookingHost(c), slug, id, c.env.JWT_SECRET, versionNumber ?? undefined);
    const contentHash = latest?.contentHash
        ?? await c.var.services.inspection.getReportContentHash(id, tenantId, undefined, null, versionNumber ?? undefined);
    const footer = await c.var.services.inspection.getReportPdfFooterContext(id, tenantId);
    const record = await c.var.services.reportPdf.getOrRender(id, tenantId, reportType, {
        reportUrl, contentHash, versionNumber, footer,
    });
    const obj = await c.var.services.reportPdf.streamPdf(record);
    if (!obj) return c.notFound();

    const filename = reportType === 'summary' ? `summary-${id}.pdf` : `report-${id}.pdf`;
    return new Response(obj.body, { status: 200, headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'private, max-age=300',
    } });
});
app.route('/', publicInspectorProfileRoutes);
app.openapi(invoiceRoute, async (c) => {
    const { id } = c.req.valid('param');
    // IA-34 — client/co_client grant required (?token= or portal session).
    const actor = await resolveClientActor(c, id);
    if (!actor) return c.json({ success: false as const, error: { code: 'UNAUTHORIZED', message: 'Not authorized for this inspection' } }, 401);
    const tenantId = actor.tenantId;
    const inv = await c.var.services.invoice.findByInspectionId(tenantId, id);
    if (!inv) return c.json({ success: true as const, data: null }, 200);
    // A-10 — ship the tenant brand with the invoice so the public pay page
    // renders the inspector's branding (no tenant slug in /invoice/:id URLs).
    const tenantRow = await getDrizzle(c).select({ slug: tenants.slug })
        .from(tenants).where(eq(tenants.id, tenantId)).get();
    const brand = await c.var.services.branding.getBrand(tenantId, {
        slug: tenantRow?.slug ?? null,
        baseUrl: getBaseUrl(c),
    });
    // IA-44 — and the slug, so the page can hand off to the slug-keyed Hub
    // once payment succeeds.
    // Project through the declared shape: `PublicInvoiceBodySchema.parse` keeps only declared fields, so a column added later does not
    // reach the response.
    // A missing description or a new brand field must not turn the pay page into a 500, so the nested shapes are normalized first.
    // Every other declared field is a plain string or number from the invoice row (createdAt goes through safeISODate).
    //
    // `brand` in particular crosses a service boundary, so its shape is not
    // this file's to guarantee: name the fields the payer's page needs and
    // let anything else fall away, rather than trusting the whole object.
    const lineItems = (inv.lineItems ?? []).map((li) => ({
        description: String(li?.description ?? ''),
        amountCents: Number(li?.amountCents ?? 0),
    }));
    const brandView = {
        companyName: brand?.companyName ?? null,
        primaryColor: brand?.primaryColor ?? null,
        logoUrl: brand?.logoUrl ?? null,
        defaultTimezone: brand?.defaultTimezone ?? 'UTC',
        legalName: brand?.legalName ?? '', defaultLocale: brand?.defaultLocale ?? 'en-US', dateFormat: brand?.dateFormat ?? 'us', timeFormat: brand?.timeFormat ?? '12h',
        supportEmail: brand?.supportEmail ?? null,
        companyPhone: brand?.companyPhone ?? null,
        privacyUrl: brand?.privacyUrl ?? null,
        termsUrl: brand?.termsUrl ?? null,
    };
    const balanceDueCents = await getOutstandingCents(getDrizzle(c), tenantId, inv);
    const view = PublicInvoiceBodySchema.parse({ ...projectFields(inv, PUBLIC_INVOICE_FIELDS), balanceDueCents, lineItems, brand: brandView, tenantSlug: tenantRow?.slug ?? null });
    return c.json({ success: true as const, data: view }, 200);
});
app.openapi(payIntentRoute, async (c) => {
    const { id } = c.req.valid('param');
    // IA-34 — client/co_client grant required (?token= or portal session).
    const actor = await resolveClientActor(c, id);
    if (!actor) return c.json({ success: false as const, error: { code: 'UNAUTHORIZED', message: 'Not authorized for this inspection' } }, 401);
    const tenantId = actor.tenantId;
    // The Stripe keys in c.env were injected for the ROUTED tenant. Both
    // resolve from the same inspection, so a mismatch means the routing and
    // the grant disagree — refuse rather than charge with foreign keys.
    const routedTenantId = (c.get('resolvedTenantId') || c.get('tenantId')) as string | null;
    if (routedTenantId && routedTenantId !== tenantId) {
        return c.json({ success: false as const, error: { code: 'UNAUTHORIZED', message: 'Not authorized for this inspection' } }, 401);
    }

    // Bring-your-own-keys: the tenant's Stripe secret + publishable key are
    // merged into c.env from their encrypted secrets. No keys → graceful 503
    // (the pay panel shows the "contact your inspector" fallback).
    const env = c.env;
    const secretKey = env.STRIPE_SECRET_KEY;
    const publishableKey = env.STRIPE_PUBLISHABLE_KEY;
    // Same completeness rule as the booking page and the deposit route: no webhook secret means a
    // payment could be taken and never recorded.
    if (!secretKey || !publishableKey
        || !await companyStripeKeysComplete({ env: c.env, profile: c.var.profile, tenantId })) {
        return c.json({ success: false as const, error: { code: 'STRIPE_NOT_CONFIGURED', message: 'Online payment is not set up for this inspector.' } }, 503);
    }

    const inv = await c.var.services.invoice.findByInspectionId(tenantId, id);
    if (!inv) return c.json({ success: false as const, error: { code: 'NOT_FOUND', message: 'Invoice not found' } }, 404);

    try {
        const { StripeService } = await import('../services/stripe.service');
        const svc = new StripeService(secretKey);
        // Charge what is still owed, never the invoice total: a booking deposit or part-payment
        // already received is not collected twice. The page is told the same figure it is charged.
        const outstandingCents = await getOutstandingCents(getDrizzle(c), tenantId, inv);
        const { clientSecret } = await svc.createPaymentIntent(
            { id: inv.id, amountCents: inv.amountCents, outstandingCents, inspectionId: inv.inspectionId, status: inv.status, paidAt: inv.paidAt },
            // Phase B — charge in the invoice's snapshot currency (Stripe lowercases,
            // e.g. 'cad'), not a hardcoded USD, so the charge matches the billed amount.
            { tenantId, currency: inv.currency, descriptionPrefix: 'Inspection invoice' },
        );
        // projection-allow: the client secret and publishable key of this invoice's payment intent, which the payment form needs
        return c.json({ success: true as const, data: { clientSecret, publishableKey, amountCents: outstandingCents } }, 200);
    } catch (err) {
        if (err instanceof InvoiceNotPayableError) {
            return c.json({ success: false as const, error: { code: 'INVOICE_NOT_PAYABLE', message: err.message } }, 409);
        }
        logger.error('Stripe pay-intent failed', { inspectionId: id.slice(0, 8) }, err instanceof Error ? err : undefined);
        return c.json({ success: false as const, error: { code: 'STRIPE_ERROR', message: 'Payment could not be started. Please try again.' } }, 503);
    }
});
app.openapi(reportGateRoute, async (c) => {
    const { tenant, id } = c.req.valid('param');
    const tenantId = (c.get('resolvedTenantId') || c.get('tenantId')) as string | null;
    if (!tenantId) return c.json({ success: false as const, error: { code: 'NOT_FOUND', message: 'Not found' } }, 404);
    // The signer link in the payload is the caller's own and only for a caller holding a portal token for THIS inspection.
    const { token } = c.req.valid('query');
    const grant = await resolvePortalAccess(c.var.services.portalAccess, token, id);
    const recipientEmail = grant && grant.tenantId === tenantId ? grant.recipientEmail : null;
    const gate = await c.var.services.inspection.getReportGate(id, tenantId, tenant, c.var.services.agreement, recipientEmail);
    return c.json({ success: true as const, data: gate }, 200); // projection-allow: getReportGate builds the typed gate the report page states (reason, labels, links)
});

/** Registration order, mounts included. Drives `PublicReportApi`; a test pins it to what `app` really registered. */
export const publicReportRouteParts = [
    mounted('/', publicVerifyRoutes, publicVerifyRouteConfigs),
    mounted('/', publicViewTrackingRoutes, viewTrackingRouteConfigs),
    mounted('/', publicReportVideoRoutes, reportVideoRouteConfigs),
    reportRoute,
    reportPhotoRoute,
    reportPdfDownloadRoute,
    mounted('/', publicInspectorProfileRoutes, publicInspectorProfileRouteConfigs),
    invoiceRoute,
    payIntentRoute,
    reportGateRoute,
] as const;

export type PublicReportApi = ApiOf<typeof publicReportRouteParts>;

export default app;


