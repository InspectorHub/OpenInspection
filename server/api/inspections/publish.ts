// Report lifecycle sub-router: complete, publish-readiness gate, confirm,
// publish, re-inspection create + candidates, the report review state machine
// (submit / return / unpublish), and the PDF render pipeline (refresh +
// download). The read/delivery side (report-data, repair list, recipients,
// people, hub, send-pdf, agent share) lives in ./report-delivery.ts; the
// agreement signing envelope lives in ./agreements.ts; the cancellation axis in
// both directions (cancel / uncancel / quote) lives in ./cancellation.ts.
// Handler bodies and route definitions moved here from inspections.ts unchanged.
import { createApiRouter } from '../../lib/openapi-router';
import { auditFromContext } from '../../lib/audit';
import { getBookingHost, resolveTenantSlug } from '../../lib/url';
import { buildRenderReportUrl } from '../../lib/public-urls';
import { logger } from '../../lib/logger';
import { stampIfHumanVerified } from '../../services/automation/human-verified';
import { inspections as inspectionTable } from '../../lib/db/schema';
import { INSPECTION_STATUS } from '../../lib/status/inspection-status';
import { REPORT_STATUS } from '../../lib/status/report-status';
import { fireAutomation } from '../../services/inspection/shared';
import { refuseLeaveCancelledViaStatusWrite } from './cancel-write-path';
import { confirmInspectionRoute } from './publish-routes';
import {
    completeInspectionRoute,
    publishReadinessRoute,
    submitReportRoute,
    returnReportRoute,
    unpublishReportRoute,
    publishRoute,
    reinspectRoute,
    reinspectCandidatesRoute,
} from './publish-route-defs';
import { eq, and } from 'drizzle-orm';
import { getTenantId, getDrizzle } from '../../lib/route-helpers';
import { translateOnPublishForRequest } from '../../lib/translation/on-publish';
import { SnapshotTooLargeError } from '../../lib/report-snapshot-build';
import { setCollabDocLocks } from '../../lib/collab/doc-lock-notify';
import { Errors } from '../../lib/errors';
import { recallCheckForInspection } from '../../lib/recall/readiness';
import {
    requireVisibleInspection, resolveInspectionScope,
} from '../../lib/inspection/visibility';

// Shared body for the three report state-machine transitions (submit / return /
// unpublish): run the service mutation, mapping a thrown error to a 400-ready
// failure message. The per-route handlers keep their own valid('param') reads
// and c.json() calls so each route's typed request/response shape stays exact.
type ReportTransitionResult = { ok: true } | { ok: false; message: string };
async function runReportTransition(
    mutate: () => Promise<unknown>,
    fallbackMessage: string,
): Promise<ReportTransitionResult> {
    try {
        await mutate();
        return { ok: true };
    } catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : fallbackMessage };
    }
}

const publishRoutes = createApiRouter();
publishRoutes.openapi(completeInspectionRoute, async (c) => {
    const { id } = c.req.valid('param');
    const tenantId = getTenantId(c);
    const service = c.var.services.inspection;
    const { inspection } = await service.getInspection(id, tenantId);

    // Idempotency: if already completed, short-circuit so a retry on a
    // network error or double-click does not re-run the admin notification.
    if (inspection.status === INSPECTION_STATUS.COMPLETED) {
        return c.json({ success: true }, 200);
    }

    // #81 — a fourth way out of `cancelled`, and it leaked the same way the
    // bulk one did: straight to `completed` with `cancel_reason` still
    // attached. `confirmInspection` has always refused a cancelled
    // inspection; this route is the same claim about the same axis ("the
    // visit happened") and had no guard at all. Recovery goes through
    // `POST /:id/uncancel` first, then the visit can be marked complete.
    const leaveRefusal = refuseLeaveCancelledViaStatusWrite(inspection.status);
    if (leaveRefusal) return c.json({ success: false as const, error: leaveRefusal }, 400);

    const db = getDrizzle(c);
    await db.update(inspectionTable).set({ status: INSPECTION_STATUS.COMPLETED }).where(and(eq(inspectionTable.id, id), eq(inspectionTable.tenantId, tenantId)));

    // Report DELIVERY is still not fired here: `report.published` is a
    // report event, produced solely by the publish path, and firing it on
    // completion would deliver a report that may never have been published
    // (IA-30). The primary-client lookup that used to sit here fed the
    // removed notification's metadata and had no other reader.

    // B3 — was a direct staff notification TYPED `report.published`, on the
    // route that COMPLETES an inspection. Completing is not publishing (the
    // comment above says so itself), so the mislabel went with the
    // migration: this fires the real `inspection.completed` trigger and the
    // seeded `Office alert — inspection completed` rule raises the notice,
    // through the same path every other recipient uses.
    c.executionCtx.waitUntil(
        fireAutomation(c.env.DB, tenantId, id, 'inspection.completed'),
    );

    auditFromContext(c, 'inspection.complete', 'inspection', {
        entityId: id,
        metadata: { propertyAddress: inspection.propertyAddress },
    });
    return c.json({ success: true }, 200);
});
publishRoutes.openapi(publishReadinessRoute, async (c) => {
    const tenantId = c.get('tenantId') as string;
    const { id } = c.req.valid('param');
    const service = c.var.services.inspection;
    const readiness = await service.computePublishReadiness(id, tenantId, undefined, c.req.valid('query').reportId);
    // Equipment recall readiness rides along in the same response: the
    // BFF pre-flight used to fan out to a second endpoint for it, and
    // every in-process call re-runs the global middleware chain (the
    // middleware-budget gate). It is a non-blocking prompt beside the
    // gate, so a recall-side failure omits the section instead of
    // sinking the gate itself. Visibility is checked the same way the
    // equipment endpoint checks it.
    try {
        const db = getDrizzle(c);
        await requireVisibleInspection(db, await resolveInspectionScope(c), tenantId, id);
        const recallCheck = await recallCheckForInspection(
            db, tenantId, id, c.req.valid('query').reportId,
        );
        return c.json({ ...readiness, recallCheck }, 200);
    } catch (err) {
        logger.warn('publish readiness recall check omitted', {
            error: err instanceof Error ? err.message : String(err),
        });
        return c.json(readiness, 200);
    }
});
publishRoutes.openapi(confirmInspectionRoute, async (c) => {
    const tenantId = c.get('tenantId');
    const { id } = c.req.valid('param');
    await c.var.services.inspection.confirmInspection(tenantId, id);
    return c.json({ success: true });
});
// POST /{id}/cancel AND POST /{id}/uncancel both live in ./cancellation.ts,
// which owns the cancellation axis in both directions: the quote, the fee
// acknowledgement, the refund, and the one door back (#81). Neither is a
// report-lifecycle event, which is what this file is for.
publishRoutes.openapi(publishRoute, async (c) => {
    const tenantId = getTenantId(c);
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const service = c.var.services.inspection;
    // Built explicitly so `recipients` is omitted (not `undefined`) when absent (exactOptionalPropertyTypes).
    const publishOptions: Parameters<typeof service.publishInspection>[2] = {
        theme: body.theme,
        requireSignature: body.requireSignature,
        requirePayment: body.requirePayment,
        sendAgreementCopy: body.sendAgreementCopy,
        notifyClient: body.notifyClient,
        ...(body.recipients ? { recipients: body.recipients } : {}),
        ...(body.reportId ? { reportId: body.reportId } : {}),
        actor: { userId: c.get('user').sub, role: c.get('userRole') },
    };
    // A frozen copy of the report is what clients read from now on, so a report whose copy cannot be stored
    // is refused HERE, before anything is marked published, with the size and what to do about it.
    if (c.get('user')?.sub) {
        try {
            await c.var.services.reportVersion.assertSnapshotFits(tenantId, id, body.reportId);
        } catch (err) {
            if (err instanceof SnapshotTooLargeError) throw Errors.PayloadTooLarge(err.message);
            throw err;
        }
    }
    const { amendment, ...result } = await service.publishInspection(id, tenantId, publishOptions);
    // The published report takes no edits: open sockets of its document are closed with 4409 (inspection-doc-lock).
    await setCollabDocLocks(c.env, getDrizzle(c), tenantId, id, true, body.reportId ? { reportId: body.reportId } : { primary: true });

    // A verified person vouches for the report emails this publish queued, delayed ones included.
    await stampIfHumanVerified(c.get('humanVerified'), getDrizzle(c), tenantId, id);

    // The only record that a PERSON published this, and the only one that
    // survives a later unpublish. Written HERE rather than beside the
    // `return`: everything between is best-effort follow-on work, and the
    // PDF pipeline's slug/hash/footer lookups are awaited outside a try — a
    // throw there would drop the row for a publish that already happened.
    // Says WHAT was published and, for an amendment, the publisher's notify choice (honoured: it decides whether the
    // report-updated rules fire). Who was actually told is in the automation logs and delivery rows.
    auditFromContext(c, 'inspection.published', 'inspection', {
        entityId: id,
        metadata: { reportId: body.reportId, amendment, ...(amendment ? { notifyClient: body.notifyClient } : {}) },
    });

    // #23 — the courtesy translation, when the publisher asked for one on
    // THIS publish. Never blocks: a translation that could not be produced
    // leaves the English report published and correct, which is the state
    // the feature degrades to by design. See lib/translation/on-publish.ts.
    // Republish snapshot. After the status flips to published, persist a frozen snapshot into report_versions:
    // it is what clients read from now on, and the history the diff viewer browses. A report too large to
    // freeze never gets here (refused above, before the flip). The insert is retried once; a failure after
    // that does not block the publish response (the report is already out) and is logged as an error.
    const userId = (c.get('user') as { sub?: string } | undefined)?.sub;
    let publishedVersion: number | null = null;
    let publishedHash: string | null = null;
    if (userId) {
        try {
            // The version chain is per REPORT. Passing the id through is
            // what keeps two deliverables on one order from interleaving
            // into a single chain, which fails verification for both.
            const out = await c.var.services.reportVersion.snapshotOnPublish(
                tenantId, id, userId, body.summary, body.reportId,
            );
            publishedVersion = out.versionNumber;
            publishedHash = out.contentHash;
            logger.info('report-version snapshot saved', {
                inspectionId:  id,
                versionNumber: out.versionNumber,
            });
        } catch (err) {
            // Loud on purpose: the report is already marked published, so from here on there is no frozen copy of
            // it. Clients are served the live report until the next publish succeeds. The ids are what to look up.
            logger.error('report-version snapshot failed after publish: the report has no frozen version', {
                tenantId,
                inspectionId: id,
                reportId:     body.reportId ?? null,
            }, err instanceof Error ? err : undefined);
        }
    }

    // Started once the version exists: the translation is made from the version the client will read, and a
    // translation made from anything else would be withheld from that very report as stale.
    c.executionCtx.waitUntil(
        translateOnPublishForRequest(c, id, body.translateTo ?? null, body.reportId, publishedVersion),
    );

    // Purge transient (versionNumber=null) cached PDFs now that a frozen version
    // exists. Subsequent everyday downloads will render fresh current content
    // rather than serving a stale pre-publish snapshot. Best-effort: failures
    // are logged but never block the publish response.
    try {
        await c.var.services.reportPdf.purgeTransientPdfs(id, tenantId);
    } catch (e) {
        logger.warn('purge transient pdfs failed', { inspectionId: id, error: String(e) });
    }

    // Spec 5A.5 — enqueue + background-render Summary + Full PDFs after
    // publish. Best-effort: failures log but never block the publish
    // response. Persistent record in report_pdfs lets the client UI poll
    // (status: queued -> rendering -> ready) and offer Refresh PDFs.
    //
    // Gated by tenant_configs.enable_pdf_pipeline (default
    // OFF). Free-plan tenants and Paid tenants who don't want the spend
    // skip rendering entirely; the report viewer's window.print() button
    // remains the universal fallback.
    const reportPdf = c.var.services.reportPdf;
    if (await reportPdf.isPipelineEnabled(tenantId)) {
        const tenantSlug = await resolveTenantSlug(c, tenantId);
        // renderUrl: token-bearing URL for the headless browser PDF render.
        // Rendered from the version this publish froze, like every later read of it.
        const renderUrl = await buildRenderReportUrl(getBookingHost(c), tenantSlug, id, c.env.JWT_SECRET, publishedVersion ?? undefined);
        const sourceVersion = Date.now();
        // Content hash enables post-publish owner/client downloads to reuse this
        // render instead of triggering a second Browser Rendering call.
        // The version's own hash, the key its download is looked up under, so the first download reuses this render.
        const contentHash = publishedHash ?? await c.var.services.inspection.getReportContentHash(id, tenantId);
        const footer = await c.var.services.inspection.getReportPdfFooterContext(id, tenantId);
        const renderBoth = async () => {
            try {
                await Promise.all([
                    reportPdf.markQueued(id, tenantId, 'summary', publishedVersion),
                    reportPdf.markQueued(id, tenantId, 'full', publishedVersion),
                ]);
                await Promise.allSettled([
                    reportPdf.renderAndStore(id, tenantId, 'summary', { reportUrl: renderUrl, sourceVersion, versionNumber: publishedVersion, contentHash, footer }),
                    reportPdf.renderAndStore(id, tenantId, 'full',    { reportUrl: renderUrl, sourceVersion, versionNumber: publishedVersion, contentHash, footer }),
                ]);
            } catch (err) {
                logger.error('[publish] PDF render enqueue failed', { inspectionId: id }, err instanceof Error ? err : undefined);
            }
        };
        c.executionCtx.waitUntil(renderBoth());
    }

    return c.json({ success: true, data: { ...result, isnSync: await (await import('../../services/isn/report-link-sync')).syncPublishedReportToIsn(c, tenantId, id, body.reportId) } }, 200);
});
publishRoutes.openapi(reinspectRoute, async (c) => {
    const tenantId = c.get('tenantId') as string;
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    try {
        // The validated body IS the options object (selectedItemIds +
        // optional inspectorId/scheduledDate); restating the fields here is
        // how F47's scheduledDate could have been added and silently dropped.
        const created = await c.var.services.inspection.createReinspection(tenantId, id, body);
        return c.json({ success: true, data: { id: created.id, reinspectionRound: created.reinspectionRound } }, 200);
    } catch (err) {
        return c.json({ success: false, error: { code: 'BAD_REQUEST', message: err instanceof Error ? err.message : 'Failed to create re-inspection' } }, 400);
    }
});
publishRoutes.openapi(reinspectCandidatesRoute, async (c) => {
    const tenantId = c.get('tenantId') as string;
    const { id } = c.req.valid('param');
    const candidates = await c.var.services.inspection.getReinspectCandidates(tenantId, id);
    return c.json({ success: true, data: { candidates } }, 200);
});
publishRoutes.openapi(submitReportRoute, async (c) => {
    const tenantId = getTenantId(c);
    const { id } = c.req.valid('param');
    const result = await runReportTransition(() => c.var.services.inspection.submitReport(id, tenantId), 'Failed to submit report');
    if (!result.ok) return c.json({ success: false as const, error: { code: 'BAD_REQUEST', message: result.message } }, 400);
    return c.json({ success: true as const, data: { reportStatus: REPORT_STATUS.SUBMITTED } }, 200);
});
publishRoutes.openapi(returnReportRoute, async (c) => {
    const tenantId = getTenantId(c);
    const { id } = c.req.valid('param');
    const result = await runReportTransition(() => c.var.services.inspection.returnReport(id, tenantId), 'Failed to return report');
    if (!result.ok) return c.json({ success: false as const, error: { code: 'BAD_REQUEST', message: result.message } }, 400);
    return c.json({ success: true as const, data: { reportStatus: REPORT_STATUS.IN_PROGRESS } }, 200);
});
publishRoutes.openapi(unpublishReportRoute, async (c) => {
    const tenantId = getTenantId(c);
    const { id } = c.req.valid('param');
    const result = await runReportTransition(() => c.var.services.inspection.unpublishReport(id, tenantId), 'Failed to unpublish report');
    if (!result.ok) return c.json({ success: false as const, error: { code: 'BAD_REQUEST', message: result.message } }, 400);
    // IA-36 — unpublishing retracts the report, so the links that point at
    // it must stop working too; otherwise a recipient keeps a live URL to a
    // report the inspector has withdrawn. Expire all of this inspection's
    // access tokens immediately.
    await c.var.services.portalAccess.setExpiryForInspection(tenantId, id, Date.now());
    await setCollabDocLocks(c.env, getDrizzle(c), tenantId, id, false, { allReportsOf: true });
    auditFromContext(c, 'inspection.report_retracted', 'inspection', { entityId: id });
    return c.json({ success: true as const, data: { reportStatus: REPORT_STATUS.IN_PROGRESS } }, 200);
});

export const publishRouteConfigs = [completeInspectionRoute, publishReadinessRoute, confirmInspectionRoute, publishRoute, reinspectRoute, reinspectCandidatesRoute, submitReportRoute, returnReportRoute, unpublishReportRoute] as const;

export default publishRoutes;
