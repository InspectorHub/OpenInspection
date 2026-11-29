/**
 * Public report-data handler (`GET /api/public/report/:tenant/:id`).
 *
 * Split out of `../public-report.ts` (file-size cap). Registered by
 * `public-report.ts` via `registerReportHandler(app)`; the handler stays
 * inline on the `.openapi()` call, so its inferred context type is unchanged.
 */

import { eq, and } from 'drizzle-orm';
import { inspections } from '../../lib/db/schema';
import { resolveRenderAccess } from '../../lib/render-token';
import { resolveOwnerPreview, classifyPortalAccess } from '../../lib/public-access';
import { resolveClientTenant, releaseGateFor } from '../../lib/report-link-access';
import { recordReportView, readReportViewCountingEnabled } from '../../lib/report-views';
import { publicReportAccessAllowed, shouldPinLatestPublished } from '../../lib/report-access';
import { getDrizzle } from '../../lib/route-helpers';
import { readCourtesyTranslationForReport } from '../../lib/translation/read-for-report';
import { projectReportForLink } from '../../lib/report-link-response';
import { projectCredentialBadgeUrls, respondRelativizedJson } from '../../lib/report-link-keys';
import { COURTESY_TRANSLATION_LOCALE } from '../../lib/validations/courtesy-translation.schema';
import { reportRoute } from './report-routes';
import type { createApiRouter } from '../../lib/openapi-router';

export function registerReportHandler(app: ReturnType<typeof createApiRouter>): void {
app.openapi(reportRoute, async (c) => {
    const { tenant, id } = c.req.valid('param');
    const { token, render } = c.req.valid('query');
    const clientGrant = await resolveClientTenant(c, token, id);
    let tenantId = clientGrant?.tenantId ?? null;
    // Render-token path: headless CF Browser Rendering cannot carry a session
    // cookie or portal token; trusted server flows mint a short-TTL render token
    // and pass it as `?render=`. Resolve tenantId from the inspection row so the
    // headless browser can load the full report without any user credential.
    let renderMode = false;
    // A version named INSIDE the signed render token, when the caller is
    // materialising a specific published version (the verify page's frozen
    // PDF). Never read from the query string: a link holder who could append
    // `&v=1` would be asking the renderer for a version they were never sent.
    let pinnedVersion: number | undefined;
    if (!tenantId && render) {
        const r = await resolveRenderAccess(render, id, c.env.JWT_SECRET);
        if (r) {
            const db = getDrizzle(c);
            const row = await db.select({ tenantId: inspections.tenantId })
                .from(inspections).where(eq(inspections.id, id)).get();
            if (row) { tenantId = row.tenantId; renderMode = true; pinnedVersion = r.versionNumber; }
        }
    }
    // Owner-session preview: an authenticated tenant user (inspector/admin)
    // may preview their own report without a recipient token. Ownership of
    // THIS inspection is enforced by getReportData's tenant-scoped query.
    let ownerPreview = false;
    if (!tenantId) { tenantId = await resolveOwnerPreview(c); ownerPreview = !!tenantId; }

    // OPTION A — a delivered report renders what it froze.
    //
    // A recipient reading their link gets the latest PUBLISHED version's
    // snapshot, not live tables, so later changes to the inspector's
    // credentials do not alter an issued report that carries a signature and
    // an integrity hash.
    //
    // Three deliberate exclusions:
    //  - RENDER TOKEN already names its own version (above); it must keep
    //    it, because the verify page materialises one specific version.
    //  - OWNER PREVIEW stays LIVE. The owner is the author: preview exists
    //    to show work in progress, and pinning it would hide every edit made
    //    after the last publish. This is the plan's own split — "publish →
    //    snapshot; live/draft preview → read current state".
    //  - AN UNPUBLISHED report has no version row, so it resolves live by
    //    falling through with `pinnedVersion` still undefined.
    //
    // Server-derived, like the render token's: nothing here reads a version
    // from the query string, so a link holder still cannot ask for one.
    if (tenantId && shouldPinLatestPublished({ renderMode, ownerPreview, tokenPinnedVersion: pinnedVersion })) {
        const latest = await c.var.services.reportVersion.getLatestPublished(tenantId, id);
        if (latest) pinnedVersion = latest.versionNumber;
    }
    if (!tenantId) {
        // IA-36 ⑨ — distinguish "this link was taken offline" from "this link
        // never existed". The recipient was invited by us and the link died by
        // our policy, so they get a page that says so instead of a 404 that
        // implies they mistyped something. Only reached AFTER access was
        // already refused, and only for a token whose secret the caller is
        // already holding — a guessed token still gets the flat 404.
        const state = await classifyPortalAccess(c.var.services.portalAccess, token, id);
        if (state === 'expired' || state === 'revoked') {
            return c.json({
                success: false as const,
                error: {
                    code: state === 'expired' ? 'REPORT_LINK_EXPIRED' : 'REPORT_LINK_REVOKED',
                    message: 'This report link is no longer active.',
                },
            }, 410);
        }
        return c.json({ success: false as const, error: { code: 'NOT_FOUND', message: 'Report not found' } }, 404);
    }
    // Publish gate: client/token access is revoked while the report is not
    // published (owner-preview + render-token bypass — they may view drafts).
    const gateRow = await getDrizzle(c)
        .select({ reportStatus: inspections.reportStatus })
        .from(inspections)
        .where(and(eq(inspections.id, id), eq(inspections.tenantId, tenantId)))
        .get();
    // `releaseGate` is the agreement or payment hold the client Hub reports; this endpoint applies it too, in addition to the published check.
    const releaseGate = await releaseGateFor(c.var.services, id, tenantId, renderMode || ownerPreview);
    if (!publicReportAccessAllowed({ renderMode, ownerPreview, reportStatus: gateRow?.reportStatus, releaseGate })) {
        return c.json(releaseGate
            ? { success: false as const, error: { code: 'REPORT_GATED', message: 'This report has not been released yet.' } }
            : { success: false as const, error: { code: 'NOT_PUBLISHED', message: 'This report is not published.' } }, 403);
    }
    // OI #271 — delivery confirmation, after the publish gate (a blocked
    // request is not an open). Grant/renderMode/ownerPreview are resolved
    // here; only `x-oi-client-method` is relayed. Never throws.
    //
    // `countingEnabled` is the tenant's own decision and defaults to false
    // (a legitimate interest may not be a mask for processing
    // its supposed beneficiary cannot decline). A missing config row reads
    // as OFF, which is the same direction as the column default: a tenant
    // who has never opened the settings page has not opted in.
    // Read through the shared reader, which is also what decides whether the
    // delivery email may state that opens are recorded. Two readings of one
    // column is how the email came to describe processing this branch was
    // not doing.
    const countingEnabled = await readReportViewCountingEnabled(getDrizzle(c), tenantId);
    await recordReportView(getDrizzle(c), { tenantId, inspectionId: id }, {
        countingEnabled,
        accessTokenId: clientGrant?.accessTokenId ?? null, renderMode, ownerPreview,
        method: c.req.header('x-oi-client-method') ?? c.req.method,
        purpose: c.req.header('purpose'), secPurpose: c.req.header('sec-purpose'),
    });
    // Photo URLs: render mode carries the render token (no session cookie in the headless browser); owner preview needs no token
    // (the photo route accepts the owner's session). Every mode uses the public photo route, which takes the company-relative key.
    const tk = token ?? '';
    const makePhotoUrl = renderMode
        ? (key: string) => `/api/public/report/${tenant}/${id}/photo?key=${encodeURIComponent(key)}&render=${encodeURIComponent(render!)}`
        : ownerPreview
            ? (key: string) => `/api/public/report/${tenant}/${id}/photo?key=${encodeURIComponent(key)}`
            : (key: string) => `/api/public/report/${tenant}/${id}/photo?key=${encodeURIComponent(key)}&token=${encodeURIComponent(tk)}`;
    // Plan 7 — video media context. `renderMode` (the render-token/PDF path)
    // forces video entries to a poster + QR (the headless PDF browser cannot
    // embed a player). The Stream customer subdomain is read from env; absent
    // ⇒ fail closed (selectReportMedia degrades video → image, never a
    // fabricated subdomain). appBaseUrl is the request origin for the QR deep
    // link.
    const streamCustomerSubdomain = c.env.STREAM_CUSTOMER_SUBDOMAIN ?? '';
    const appBaseUrl = new URL(c.req.url).origin;
    // R2 video: the clip and poster are served by the report's own token-gated video routes, so the URLs carry the same proof the
    // photo URLs do (render token for the PDF renderer, none for an owner session, the portal token otherwise).
    const data = await c.var.services.inspection.getReportData(id, tenantId, makePhotoUrl, {
        isPdf: renderMode,
        streamCustomerSubdomain,
        appBaseUrl,
        r2BaseUrl: `/api/public/report/${tenant}/${id}/video`,
        r2Query: renderMode ? `render=${encodeURIComponent(render!)}` : ownerPreview ? '' : `token=${encodeURIComponent(tk)}`,
    }, pinnedVersion);
    // #23 — the courtesy translation, when one is stored AND still describes
    // this English. ⚠️ No tenant setting is read: production is gated,
    // consumption never is. See lib/translation/read-for-report.ts.
    const courtesyTranslation = await readCourtesyTranslationForReport(
        { db: c.env.DB, inspection: c.var.services.inspection, translations: c.var.services.reportTranslation },
        { tenantId, inspectionId: id, locale: COURTESY_TRANSLATION_LOCALE, data, versionNumber: pinnedVersion },
    );
    // The translation reader above got the report as built; the response carries only the report link's fields,
    // with storage keys stated relative to the company (the photo route puts the company back).
    return respondRelativizedJson(c, { success: true as const, data: projectCredentialBadgeUrls(projectReportForLink(data), tenantId, makePhotoUrl), courtesyTranslation }, tenantId); // projection-allow: courtesyTranslation is the stored translation payload declared by CourtesyTranslationPayloadSchema, or null
});
}
