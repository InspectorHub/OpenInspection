// Report read + delivery/share sub-router: structured report data, repair
// list, recipients, people card, the aggregate hub payload, PDF email re-send,
// agent view tokens, and the agent share-link email. The report review state
// machine + publish + PDF render pipeline live in ./publish.ts; the agreement
// signing envelope lives in ./agreements.ts.
// Extracted from inspections.ts, then fixed in place: not a copy of anything,
// the only definition of these routes. Route definitions live in
// ./report-delivery-defs.ts, the send-pdf recipient loop in ./report-delivery-send.ts
// and the hub payload builder in ./report-delivery-hub.ts (400-line ceiling splits).
import { agentTokenRoute, shareAgentRoute } from './report-delivery-routes';
import {
    sendReportPdfRoute, getReportDataRoute, getRepairListRoute, recipientsRoute, hubRoute,
    refreshPdfRoute, downloadPdfRoute, enqueueWordExportRoute, getExportStatusRoute, downloadExportRoute,
} from './report-delivery-defs';
import { deliverReportPdf } from './report-delivery-send';
import { getHubPayload } from './report-delivery-hub';
import { createApiRouter } from '../../lib/openapi-router';
import { auditFromContext } from '../../lib/audit';
import { getBookingHost, resolveTenantSlug } from '../../lib/url';
import { reportUrl as buildReportUrl, buildRenderReportUrl } from '../../lib/public-urls';
import { resolveClientPdfTarget } from '../../lib/client-pdf-target';
import { Errors } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { inspections as inspectionTable, contacts } from '../../lib/db/schema';
import { resolveAutomationCompanyName } from '../../services/automation/company-name';
import { readTenantDisplay } from '../../lib/inspection/scheduled-date-display';
import { eq, and } from 'drizzle-orm';
import { resolveSignatureInspector } from '../../lib/signature-helpers';
import { getTenantId, getDrizzle } from '../../lib/route-helpers';
import { resolveReportTier } from '../../lib/report-tier';
import { moneyView } from '../../lib/auth/money-access';
import { toInspectionRecord } from '../../lib/response-projection';

const reportDeliveryRoutes = createApiRouter();
reportDeliveryRoutes.openapi(sendReportPdfRoute, async (c) => {
    const { id } = c.req.valid('param');
    const tenantId = getTenantId(c);
    const { recipients } = c.req.valid('json');
    const db = getDrizzle(c);
    const service = c.var.services.inspection;
    const { inspection } = await service.getInspection(id, tenantId);

    const tenantSlug = await resolveTenantSlug(c, tenantId);
    // What the recipients are sent is the PUBLISHED version, the document their link shows, however the
    // inspector's working copy has moved since. A report with no frozen version renders live.
    // A target that cannot be resolved is not a reason to refuse the send: recipients get the text-only email,
    // as for any other render failure.
    const target = await resolveClientPdfTarget(db, tenantId, id,
        (version) => c.var.services.inspection.getReportContentHash(id, tenantId, undefined, null, version))
        .catch((err: unknown) => {
            logger.error('[send-report-pdf] could not resolve the published version', { inspectionId: id }, err instanceof Error ? err : undefined);
            return null;
        });
    // renderUrl: token-bearing URL for the headless browser PDF render.
    const renderUrl = await buildRenderReportUrl(getBookingHost(c), tenantSlug, id, c.env.JWT_SECRET, target?.versionNumber ?? undefined);
    const address = inspection.propertyAddress as string;

    // What `{{company_name}}` renders as, and the locale + timezone `{{scheduled_date}}` renders in.
    // Both are properties of the WORKSPACE rather than of a recipient, so both are resolved ONCE per
    // request (two small reads, next to a PDF render) rather than inside the loop below. companyName
    // is deliberately NOT `tenantSlug`: a slug is a URL identifier — lowercase, hyphenated, often an
    // abbreviation — and the recipients of this email are outside the tenant, so a slug gives them no
    // way to recognise the company that inspected their property. Shares the resolver with every other
    // `{{company_name}}` reader so one email can never carry two company names, including its empty
    // fallback: a blank reads as a template gap the operator will report, whereas any substitute (slug
    // or platform name) reads as a confident claim about who wrote the email that is simply wrong.
    const [companyName, display] = await Promise.all([resolveAutomationCompanyName(db, tenantId), readTenantDisplay(db, tenantId)]);

    // Sprint B-4a — append rebooking signature for the assigned inspector.
    const sigInspector = await resolveSignatureInspector(c, inspection.inspectorId, tenantId);
    const sigHost = getBookingHost(c);

    // Spec 2 Task 6 — render the PDF ONCE, before the recipient loop, and
    // reuse the same ArrayBuffer for every recipient. If rendering fails,
    // `pdf` stays null and every recipient falls back to the text-only
    // email (mirrors the previous per-request try/catch posture, but the
    // render itself only ever runs once regardless of recipient count).
    let pdf: ArrayBuffer | null = null;
    try {
        // Route through the PDF cache — reuses an existing render when content
        // is unchanged, avoiding a redundant Browser Rendering call.
        // Keyed by the published version's own hash, so it is the same stored render the client's download and the
        // verify page use.
        if (!target) throw new Error('published version unresolved');
        const record = await c.var.services.reportPdf.getOrRender(id, tenantId, 'full', { reportUrl: renderUrl, contentHash: target.contentHash, versionNumber: target.versionNumber });
        const obj = await c.var.services.reportPdf.streamPdf(record);
        if (!obj) throw new Error('PDF unavailable');
        pdf = await obj.arrayBuffer();
    } catch (err) {
        logger.error('[send-report-pdf] PDF render failed, recipients get text-only', { inspectionId: id }, err instanceof Error ? err : undefined);
    }

    const { sentTo, skipped } = await deliverReportPdf(c, {
        db, tenantId, inspectionId: id, recipients, address, tenantSlug, companyName, display,
        clientName: inspection.clientName as string | null,
        inspectionDate: inspection.date as string | null,
        sigInspector, sigHost, pdf,
    });
    return c.json({ success: true as const, data: { sentTo, ...(skipped.length ? { skipped } : {}) } }, 200);
});
reportDeliveryRoutes.openapi(getReportDataRoute, async (c) => {
    const tenantId = c.get('tenantId') as string;
    const { id } = c.req.valid('param');
    const { reportId } = c.req.valid('query');
    const service = c.var.services.inspection;
    const data = await service.getReportData(id, tenantId, undefined, undefined, undefined, reportId);
    // The inspection row carries the fee fields; this route follows the same rule as GET /api/inspections/{id}.
    return c.json({ success: true, data: { ...data, inspection: await moneyView(c, toInspectionRecord(data.inspection), 'inspectionFees') } }, 200);
});
reportDeliveryRoutes.openapi(getRepairListRoute, async (c) => {
    const tenantId = c.get('tenantId') as string;
    const { id } = c.req.valid('param');
    const data = await c.var.services.inspection.getRepairList(id, tenantId);
    return c.json({ success: true, data }, 200);
});
reportDeliveryRoutes.openapi(recipientsRoute, async (c) => {
    const tenantId = c.get('tenantId') as string;
    const { id }   = c.req.valid('param');
    const list     = await c.var.services.inspection.getRecipientList(id, tenantId);
    return c.json({ success: true, data: list }, 200);
});
reportDeliveryRoutes.openapi(hubRoute, async (c) => {
    const tenantId = c.get('tenantId') as string;
    const { id } = c.req.valid('param');
    const data = await getHubPayload(c, id, tenantId);
    if (!data) return c.json({ success: false, error: 'Inspection not found' }, 404);
    return c.json({ success: true, data }, 200);
});
reportDeliveryRoutes.openapi(agentTokenRoute, async (c) => {
    const tenantId = c.get('tenantId') as string;
    const { id } = c.req.valid('param');
    const token = await c.var.services.inspection.generateAgentViewToken(tenantId, id);
    const tenantSlug = await resolveTenantSlug(c, tenantId);
    const url = `${buildReportUrl(getBookingHost(c), tenantSlug, id)}?view=agent&token=${token}`;
    return c.json({ success: true, data: { token, url } });
});
reportDeliveryRoutes.openapi(shareAgentRoute, async (c) => {
    const tenantId = getTenantId(c);
    const { id } = c.req.valid('param');
    const db = getDrizzle(c);

    const inspectionRow = await db.select({
        id: inspectionTable.id,
        propertyAddress: inspectionTable.propertyAddress,
        inspectorId: inspectionTable.inspectorId,
    }).from(inspectionTable)
        .where(and(eq(inspectionTable.id, id), eq(inspectionTable.tenantId, tenantId)))
        .get();
    if (!inspectionRow) throw Errors.NotFound('Inspection not found');

    // Buyer's-agent attribution now lives on inspection_people (role
    // buyer_agent) rather than the legacy inspections.referredByAgentId
    // column — see PeopleService.contactIdForRole.
    const buyerAgentContactId = await c.var.services.people.contactIdForRole(tenantId, id, 'buyer_agent');
    if (!buyerAgentContactId) {
        throw Errors.BadRequest('No agent linked to this inspection');
    }

    const agentRow = await db.select({ email: contacts.email })
        .from(contacts)
        .where(and(eq(contacts.id, buyerAgentContactId), eq(contacts.tenantId, tenantId)))
        .get();
    if (!agentRow || !agentRow.email) {
        throw Errors.BadRequest('Agent has no email on file');
    }

    const token = await c.var.services.inspection.generateAgentViewToken(tenantId, id);
    const tenantSlug = await resolveTenantSlug(c, tenantId);
    const url = `${buildReportUrl(getBookingHost(c), tenantSlug, id)}?view=agent&token=${token}`;

    // Sprint B-4c — append the inspector's signature so the receiving agent
    // can rebook with the same inspector for future referrals.
    const sigInspector = await resolveSignatureInspector(c, inspectionRow.inspectorId, tenantId);
    const sigHost = getBookingHost(c);

    try {
        await c.var.services.email.sendAgentShareLink(agentRow.email, inspectionRow.propertyAddress, url, sigInspector, sigHost);
    } catch (err) {
        logger.error('[share-agent] email delivery failed', { inspectionId: id }, err instanceof Error ? err : undefined);
        throw Errors.Internal('Failed to send share link');
    }

    auditFromContext(c, 'inspection.share_agent', 'inspection', {
        entityId: id,
        metadata: { agentEmail: agentRow.email },
    });
    return c.json({ success: true, data: { sentTo: agentRow.email } });
});
reportDeliveryRoutes.openapi(refreshPdfRoute, async (c) => {
    const tenantId = c.get('tenantId') as string;
    const { id } = c.req.valid('param');
    const reportPdf = c.var.services.reportPdf;
    if (!(await reportPdf.isPipelineEnabled(tenantId))) {
        throw Errors.Forbidden('PDF pipeline is disabled for this workspace. Enable it in Settings → Reports.');
    }
    const tenantSlug = await resolveTenantSlug(c, tenantId);
    // Re-rendered from the published version it refreshes, never from the working copy.
    const target = await resolveClientPdfTarget(getDrizzle(c), tenantId, id,
        (version) => c.var.services.inspection.getReportContentHash(id, tenantId, undefined, null, version));
    // renderUrl: token-bearing URL for the headless browser PDF render.
    const renderUrl = await buildRenderReportUrl(getBookingHost(c), tenantSlug, id, c.env.JWT_SECRET, target.versionNumber ?? undefined);
    const sourceVersion = Date.now();

    // Refresh re-renders the CURRENT (highest) version in place rather than
    // corrupting a different version's archived row (#120). Resolve the
    // current version per type and pass it consistently to markQueued and
    // renderAndStore.
    const currentSummary = await reportPdf.getPdfRecord(id, tenantId, 'summary');
    const currentFull    = await reportPdf.getPdfRecord(id, tenantId, 'full');
    const summaryVersion = currentSummary?.versionNumber ?? null;
    const fullVersion    = currentFull?.versionNumber ?? null;
    // Store content_hash so post-refresh downloads reuse this render (force
    // re-render is still guaranteed — renderAndStore always calls the browser).
    const contentHash = target.contentHash;
    const footer = await c.var.services.inspection.getReportPdfFooterContext(id, tenantId);

    await Promise.all([
        reportPdf.markQueued(id, tenantId, 'summary', summaryVersion),
        reportPdf.markQueued(id, tenantId, 'full', fullVersion),
    ]);
    c.executionCtx.waitUntil((async () => {
        try {
            await Promise.allSettled([
                reportPdf.renderAndStore(id, tenantId, 'summary', { reportUrl: renderUrl, sourceVersion, versionNumber: summaryVersion, contentHash, footer }),
                reportPdf.renderAndStore(id, tenantId, 'full',    { reportUrl: renderUrl, sourceVersion, versionNumber: fullVersion,    contentHash, footer }),
            ]);
        } catch (err) {
            logger.error('[pdf/refresh] background render failed', { inspectionId: id }, err instanceof Error ? err : undefined);
        }
    })());

    return c.json({ success: true, data: { status: 'queued', summary: 'queued', full: 'queued' } }, 202);
});
reportDeliveryRoutes.openapi(downloadPdfRoute, async (c) => {
    const tenantId = c.get('tenantId') as string;
    if (!tenantId) return c.json({ success: false, error: { message: 'Tenant required' } }, 400);
    const { id } = c.req.valid('param');
    const { type } = c.req.valid('query');
    // On-demand render — requires CF Browser Rendering + R2 bindings.
    // The publish-time pre-render pipeline (POST /{id}/pdf/refresh) keeps its
    // own isPipelineEnabled gate and is not affected here.
    if (!c.env.BROWSER || !c.env.PHOTOS) {
        return c.json({ success: false, error: { code: 'PDF_UNAVAILABLE', message: 'PDF rendering is not configured on this deployment.' } }, 503);
    }
    // Tenant isolation: getInspection throws NotFound if cross-tenant.
    const { inspection: _inspection } = await c.var.services.inspection.getInspection(id, tenantId);
    // Everyday owner PDF always tracks current content (versionNumber: null →
    // content-hash cache). Frozen per-version PDFs live only on the verify page.
    void _inspection; // fetched for tenant isolation; version freeze dropped per spec.
    const tenantSlug = await resolveTenantSlug(c, tenantId);
    const reportUrl = await buildRenderReportUrl(getBookingHost(c), tenantSlug, id, c.env.JWT_SECRET);
    const contentHash = await c.var.services.inspection.getReportContentHash(id, tenantId);
    const footer = await c.var.services.inspection.getReportPdfFooterContext(id, tenantId);
    const record = await c.var.services.reportPdf.getOrRender(id, tenantId, type, {
        reportUrl,
        contentHash,
        versionNumber: null,
        footer,
    });
    const obj = await c.var.services.reportPdf.streamPdf(record);
    if (!obj) return c.json({ success: false, error: { message: 'PDF object missing in storage' } }, 404);
    const filename = type === 'summary' ? `summary-${id}.pdf` : `report-${id}.pdf`;
    return new Response(obj.body, {
        status: 200,
        headers: {
            'Content-Type': 'application/pdf',
            'Content-Disposition': `attachment; filename="${filename}"`,
            'Cache-Control': 'private, max-age=300',
        },
    });
});
reportDeliveryRoutes.openapi(enqueueWordExportRoute, async (c) => {
    const tenantId = c.get('tenantId') as string;
    const { id } = c.req.valid('param');
    // Fail-closed / graceful degrade — same pattern as the BROWSER/PDF gate:
    // the producer binding is optional (standalone + one-click get it via the
    // committed wrangler.jsonc; a deploy that stripped it degrades cleanly).
    if (!c.env.WORD_EXPORT_QUEUE) {
        return c.json({ success: false, error: { code: 'EXPORT_UNAVAILABLE', message: 'Word export is not configured on this deployment.' } }, 503);
    }
    const { inspection } = await c.var.services.inspection.getInspection(id, tenantId);
    const tier = resolveReportTier({
        propertyType: (inspection as { propertyType?: string | null }).propertyType ?? null,
        storedTier: (inspection as { reportTier?: 'light_commercial' | 'full_pca' | null }).reportTier ?? null,
    });
    if (!tier) {
        throw Errors.BadRequest('Word export is only available for commercial PCA reports.');
    }
    const { id: exportId } = await c.var.services.reportExport.create(tenantId, id, 'docx');
    await c.env.WORD_EXPORT_QUEUE.send({ exportId, tenantId, inspectionId: id, format: 'docx' });
    return c.json({ success: true, data: { exportId } }, 202);
});
reportDeliveryRoutes.openapi(getExportStatusRoute, async (c) => {
    const tenantId = c.get('tenantId') as string;
    const { id, exportId } = c.req.valid('param');
    const record = await c.var.services.reportExport.get(exportId, tenantId);
    // Defense in depth: the export must belong to the inspection in the path
    // (tenant scoping is already enforced by get()).
    if (!record || record.inspectionId !== id) return c.json({ success: false, error: { message: 'Export not found' } }, 404);
    return c.json({ success: true, data: { status: record.status, r2Key: record.r2Key, error: record.error } }, 200);
});
reportDeliveryRoutes.openapi(downloadExportRoute, async (c) => {
    const tenantId = c.get('tenantId') as string;
    const { id, exportId } = c.req.valid('param');
    const record = await c.var.services.reportExport.get(exportId, tenantId);
    if (!record || record.inspectionId !== id) return c.json({ success: false, error: { message: 'Export not found' } }, 404);
    const obj = await c.var.services.reportExport.stream(record);
    if (!obj) return c.json({ success: false, error: { message: 'Export object missing in storage' } }, 404);
    return new Response(obj.body, {
        status: 200,
        headers: {
            'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'Content-Disposition': 'attachment; filename="report.docx"',
        },
    });
});

export const reportDeliveryRouteConfigs = [sendReportPdfRoute, getReportDataRoute, getRepairListRoute, recipientsRoute, hubRoute, agentTokenRoute, shareAgentRoute, refreshPdfRoute, downloadPdfRoute, enqueueWordExportRoute, getExportStatusRoute, downloadExportRoute] as const;

// MOVED is a plain route, not an OpenAPI one: it contributes its inferred schema to the client type, which a route
// list cannot express, so it is a router of its own that the parent mounts right after this one.
export const reportMovedRoutes = createApiRouter().get('/:id/report', async (c) => {
    return c.json({
        success: false,
        error: {
            code: 'MOVED',
            message: 'HTML report rendering has moved to the React Router v7 frontend. Use GET /api/inspections/:id/report-data for JSON data.',
        },
    }, 410);
});

export default reportDeliveryRoutes;
