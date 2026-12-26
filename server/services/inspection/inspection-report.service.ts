import { eq, and } from 'drizzle-orm';
import { inspections } from '../../lib/db/schema';
import { loadPinnedSnapshot } from '../../lib/report-snapshot';
import { logger } from '../../lib/logger';
import { freezeInspection, freezeResultsRow, frozenPresentation } from '../../lib/report-freeze';
import { Errors } from '../../lib/errors';
import { computeReportStats, DEFAULT_FIVE_RATING_LEVELS } from '../../lib/report-utils';
import { resolveBuildingProfile } from '../../lib/building-profile';
import type { buildSystemsSummary } from '../../lib/pca-systems-summary';
import { buildPcaReportBlock } from '../../lib/pca-report-block';
import { gatedSectionRegistry } from '../../lib/pca-section-registry';
import { buildReportOutline } from '../../lib/report-outline';
import { resolveProfile } from '../../lib/report-style/resolve';
import type { Deviation } from '../../lib/pca-deviations';
import { resolveCoverUrl, requireTemplateSnapshot } from './shared';
import { reportContentHash, resolveRenderedReportId, resolveReportTemplateChoice, resolveResultsRow, type TranslationIdentity } from './report-grain';
import { resolveReportPdfFooterContext, type ReportPdfFooterContext } from './report-pdf-footer';
import { InspectionSubService } from './base';
import { resolveReportTier } from '../../lib/report-tier';
import type { ScopedDB } from '../../lib/db/scoped';
import type { ImagesBinding } from '../../lib/media/strip-exif';
import type { ResultsProjection } from '@core/field-ui/shared/results-doc.types';
import type { SchemaData } from './report-schema-types';
import type { ReportMediaContext } from '../../lib/report-video';
import { buildItemRatingLevels, buildReportSections, numberReportPhotos, resolveItemReportLevels, resolveReportLevels } from './inspection-report-sections';
import { resolveDefectCategories } from './inspection-report-categories';
import {
    resolveReportAmendmentTrail,
    resolveReportInspector,
    resolveReportReinspection,
    resolveReportSignature,
    resolveReportTenantFlags,
} from './inspection-report-meta';
import {
    resolveReportCompliance,
    resolveReportCostTables,
    resolveReportUnits,
} from './inspection-report-commercial';

export { defectDrivesSummary } from './inspection-report-categories';

/**
 * Report data aggregation: getReportData (the resolved, render-ready report
 * shape), its stable content hash, and the PDF footer context. Extracted
 * verbatim from InspectionService. getReportContentHash calls getReportData
 * internally (same service).
 */
export class InspectionReportService extends InspectionSubService {
    /**
     * `signing` (the secret and its earlier ones) is only consumed to construct a scoped
     * `ComplianceService` (Phase M) for full_pca reports — every other method
     * on this service is unaffected. Optional so existing positional
     * construction call sites (and unit tests that build this service
     * directly) keep working unchanged; full_pca reports built without a
     * secret still resolve sign-off/PSQ/doc-review reads (which don't touch
     * crypto), just with an empty key material fallback.
     */
    constructor(
        db: D1Database,
        r2?: R2Bucket,
        sdb?: ScopedDB,
        kv?: KVNamespace,
        images?: ImagesBinding,
        private readonly signing?: import('../../lib/signing-key-secrets').SigningSecrets,
    ) {
        super(db, r2, sdb, kv, images);
    }

    /**
     * Builds structured report data for a given inspection.
     *
     * `makePhotoUrl` lets the caller control how each photo key is turned into
     * a fetchable URL. The default points at the authenticated editor serve
     * route; the public report endpoint passes a token-scoped public URL so the
     * no-login report viewer can load images (A-9).
     */
    async getReportData(
        inspectionId: string,
        tenantId: string,
        makePhotoUrl: (key: string) => string =
            (key) => `/api/inspections/${inspectionId}/photo?key=${encodeURIComponent(key)}`,
        // Plan 7 — video walk-through. When present, each media entry is enriched
        // with its resolved kind (image / video-player / video-poster) so the web
        // report + PDF render chain can branch. Absent (legacy callers) ⇒ photos
        // resolve exactly as before (image only).
        videoCtx?: ReportMediaContext,
        /**
         * When set, this read is serving a SPECIFIC published version, and the
         * fields the snapshot captured are taken from it rather than resolved
         * live. Only a signed render token can name one (render-token.ts), so a
         * link holder cannot ask for a version they were never sent.
         */
        versionNumber?: number,
        /**
         * WHICH deliverable of this inspection. Absent means the PRIMARY report
         * — what every caller predating the reports entity meant, and what a
         * client means by "my report". Said here rather than implied: an
         * inspection can deliver several documents, and a silent default is
         * what made this an inspection-grained read in the first place.
         */
        reportId?: string,
    ) {
        const db = this.getDrizzle();

        // A published version renders what it FROZE. Loaded up front so the live reads below can be overlaid
        // rather than duplicated.
        //
        // WHAT THE OVERLAY COVERS: everything a reader sees of the inspection's findings. The results data
        // (ratings, notes, defects, photos), the unit tree, the inspection's report-content columns (see
        // `lib/report-freeze.ts`), the rating system the findings were rated on, the cost line items and the
        // sign-offs of a commercial report, the inspector's identity and credentials, and the style profile.
        // A snapshot written before a part was added to it lacks that part and the live value is used for
        // exactly that part.
        //
        // WHAT STAYS LIVE: the order's current state (status, payment, gate) and the repair-export switch (an access
        // switch, not part of the document). Defect categories and the time zone are frozen from version 4; older reads are live.
        //
        // The report id is resolved first: version numbers run per report, so "version 1" is only a row once
        // the report is known.
        const renderedReportId = await resolveRenderedReportId(db, tenantId, inspectionId, reportId);
        // A version published before reports existed has no report id and is the PRIMARY report's.
        const legacyIsMine = !reportId || renderedReportId === await resolveRenderedReportId(db, tenantId, inspectionId);
        const pinned = typeof versionNumber === 'number'
            ? await loadPinnedSnapshot(db, tenantId, inspectionId, versionNumber, renderedReportId, legacyIsMine)
            : null;
        if (typeof versionNumber === 'number' && !pinned) {
            // FAIL CLOSED. A reader that named a published version must get that version or nothing: answering with
            // the live tables would put the inspector's unpublished edits in front of a client, under the name of a
            // document that does not contain them. A client whose link hits this sees an error and the inspector's
            // logs say which version could not be read; a PDF render fails instead of being cached under the wrong hash.
            logger.error('published report version could not be loaded', { tenantId, inspectionId, versionNumber, reportId: renderedReportId });
            throw Errors.ServiceUnavailable('This version of the report cannot be shown right now. Please try again shortly.');
        }

        const liveInspection = await db.select().from(inspections)
            .where(and(eq(inspections.id, inspectionId), eq(inspections.tenantId, tenantId)))
            .get();
        if (!liveInspection || liveInspection.deletedAt) throw Errors.NotFound('Inspection not found'); // binned: nobody reads it (#610)
        const inspection = freezeInspection(liveInspection, pinned);

        // #519 — a report applied from its own template renders that template's snapshot (report-grain).
        const { chosenSnapshot, reportSnapshotWins, template } = await resolveReportTemplateChoice(
            db, tenantId, inspectionId, reportId, renderedReportId, pinned !== null, inspection);
        const resultsRow = freezeResultsRow(await resolveResultsRow(db, tenantId, inspectionId, renderedReportId), pinned);

        // Spec 5B — the v2 schema shapes now live in `./report-schema-types`.
        // They were function-local here, which meant nothing outside this
        // method could name what the report reads -- so no spec could assert
        // it, and `gate -- item-key-parity` had no seventh mirror to compare.
        // PhotoEntry, CannedState, DefectState, and ResultsProjection (ItemEntry)
        // are imported from '@core/field-ui/shared/results-doc.types' — single
        // source of truth for the inspection_results.data projection shape.

        // Feature #20 — the per-inspection templateSnapshot IS the shape of
        // this report: rating-system swaps, inline added/removed sections +
        // items, and per-job tweaks all land there.
        //
        // #307 — it is now REQUIRED, not preferred. This used to fall back to
        // the live `template.schema`, which answered "what does this report
        // contain" with today's template rather than the one the inspector
        // filled in, and did so silently. A missing snapshot is an invariant
        // violation and fails loudly with the inspection id.
        const inspectionSnapshot = requireTemplateSnapshot(
            { ...inspection, templateSnapshot: chosenSnapshot }, tenantId);
        const rawSchema: unknown = inspectionSnapshot;
        // Support both formats: { sections: [...] } and flat array of items
        const schemaData: SchemaData = Array.isArray(rawSchema)
            ? { sections: [{ id: 'general', title: 'General', items: rawSchema }] }
            : (rawSchema as SchemaData).sections ? rawSchema as SchemaData : { sections: [] };

        // Rating-model scheme v11.6, §2/§6 — multi-rating system resolution.
        // Precedence: inspection snapshot's embedded standard → results-row
        // frozen snapshot (only when the snapshot has no embedded standard)
        // → legacy schema ratingSystem. The live library row is never
        // consulted, and when nothing resolves the default five-level preset
        // applies. Custom items resolve against their own levels (the
        // itemRatingLevels map below), so the stats and the sections below
        // share one per-item derivation.
        const levels = resolveReportLevels({ resultsRow, inspectionSnapshot, schemaData });
        const effectiveLevels = levels.length > 0 ? levels : DEFAULT_FIVE_RATING_LEVELS;
        const itemRatingLevels = buildItemRatingLevels(schemaData, effectiveLevels);
        const resultData: ResultsProjection = resultsRow?.data
            ? (typeof resultsRow.data === 'string' ? JSON.parse(resultsRow.data) : resultsRow.data) as ResultsProjection
            : {};

        const stats = computeReportStats(schemaData.sections, resultData, effectiveLevels,
            (_sectionId, item) => resolveItemReportLevels(item, effectiveLevels));

        // Authoring unification Plan-4 module K — resolve the tenant's defect
        // categories ONCE (seeding the 3 canonical rows on first use), so the
        // per-defect Summary gate (defectDrivesSummary) and chip color can be
        // looked up per-defect below with no N+1 query. Keyed by BOTH name
        // and id: seed template JSON stores category NAMES ("safety"), while
        // a template authored after Plan-4 may store a defect_categories.id.
        const frozenLook = frozenPresentation(pinned); // categories and zone as published (version 4+); older versions read them live
        const defectCategories = await resolveDefectCategories(this.db, tenantId, frozenLook);

        const sections = buildReportSections({ schemaData, resultData, levels: effectiveLevels, stats, makePhotoUrl, videoCtx, defectCategories });

        const { photoMode, numberedSections, photoAppendix } = numberReportPhotos(sections, inspection);

        const { inspectorName, inspectorLicense, credentialSnapshot } = await resolveReportInspector({ db, rawDb: this.db, tenantId, inspection, pinned });

        // By report TIER, never by tenant: off for residential (a price is the
        // contractor's to give), on for a full PCA (ASTM E2018 makes the cost
        // opinion the half a lender underwrites from). ⚠️ The predicate is the
        // TIER, not `propertyType`; this is NOT the per-finding price badge.
        // Why, plus both controls: tests/unit/reports/pca-cost-visibility.spec.ts.
        const showEstimates = inspection.reportTier === 'full_pca';
        const { enableCustomerRepairExport, reserveScheduleEnabled, reserveTermYears, inflationRateBps, reportTimeZone, tenantDefaultProfileId, ncSummaryStatement } = await resolveReportTenantFlags({ db, tenantId, pinned, frozenLook });
        // Report Style Presets (Plan 1a) — three-tier resolution + field-level tweaks.
        const insp = inspection as { profileOverride?: string | null; badgeLayoutOverride?: string | null; reportPhotoColumns?: number | null };
        // Same rule as the badges: a pinned version keeps the appearance it was
        // published under, so a tenant switching their house style cannot
        // restyle documents that were already delivered.
        const styleProfile = (pinned?.styleProfile as ReturnType<typeof resolveProfile> | undefined) ?? resolveProfile(
            { profileOverride: insp.profileOverride ?? null, badgeLayoutOverride: insp.badgeLayoutOverride ?? null, reportPhotoColumns: insp.reportPhotoColumns ?? null },
            template ? { defaultProfileId: (template as { defaultProfileId?: string | null }).defaultProfileId ?? null } : null,
            { defaultProfileId: tenantDefaultProfileId },
        );

        // Round-2 backlog G1 — Property Facts banner rendered
        // at the top of the published report. Surface the six dedicated
        // columns; the report layer decides whether to render the strip
        // when at least one field is populated.
        const propertyFacts = {
            yearBuilt:      (inspection as { yearBuilt?: number | null }).yearBuilt           ?? null,
            sqft:           (inspection as { sqft?: number | null }).sqft                     ?? null,
            foundationType: (inspection as { foundationType?: string | null }).foundationType ?? null,
            lotSize:        (inspection as { lotSize?: string | null }).lotSize               ?? null,
            bedrooms:       (inspection as { bedrooms?: number | null }).bedrooms             ?? null,
            bathrooms:      (inspection as { bathrooms?: number | null }).bathrooms           ?? null,
        };

        // Commercial PCA Phase T — resolve the report tier from the stored
        // value (defaults commercial -> light_commercial; null on residential).
        // Every later phase (sections/cost/compliance/photos) gates on this.
        const reportTier = resolveReportTier({
            propertyType: (inspection as { propertyType?: string | null }).propertyType ?? null,
            storedTier: (inspection as { reportTier?: 'light_commercial' | 'full_pca' | null }).reportTier ?? null,
        });

        const resolvedCostTables = await resolveReportCostTables({ rawDb: this.db, tenantId, inspectionId, pinned, reportTier, reserveScheduleEnabled, reserveTermYears, inflationRateBps, sqft: (inspection as { sqft?: number | null }).sqft ?? null, photoAppendix });

        // Commercial PCA Phase F — server-resolved Building Profile rows (presets
        // stay server-only). Renders only when propertyType is set + a field is
        // populated; the report layer decides visibility.
        const buildingProfile = resolveBuildingProfile(
            inspection as Parameters<typeof resolveBuildingProfile>[0],
        );

        // Commercial PCA Phase S — the report skeleton block, GATED to commercial
        // reports so residential home inspections never render the ASTM PCA front
        // matter. buildPcaReportBlock returns null for non-commercial reports; the
        // report layer renders whatever it is handed (null → PcaSkeleton renders
        // nothing), mirroring the Phase F visibility pattern. The registry is the
        // canonical ASTM §11 order (Phase O projects a TOC over it); the cost seam
        // (§1.3 + PCA Summary numbers) is left empty for Phase C.
        const pcaReport = buildPcaReportBlock({
            propertyType: (inspection as { propertyType?: string | null }).propertyType ?? null,
            pcaNarrative: (inspection as { pcaNarrative?: unknown }).pcaNarrative ?? null,
            deviations: (inspection as { deviations?: Deviation[] | null }).deviations ?? null,
            sections: sections as Parameters<typeof buildSystemsSummary>[0],
        });

        // Commercial PCA Phase O — TOC projection over the tier-gated section
        // registry. No reportTier (residential) -> no PCA front matter -> no
        // outline. full_pca gets the full registry (Transmittal Letter +
        // Systems Summary included); light_commercial gets those two dropped
        // by gatedSectionRegistry.
        const outline = reportTier
            ? buildReportOutline(gatedSectionRegistry(reportTier === 'full_pca' ? 'full' : 'light'))
            : [];

        const amendmentTrail = await resolveReportAmendmentTrail({ db, tenantId, inspectionId, renderedReportId, legacyIsMine, pinned, versionNumber });

        const reinspection = await resolveReportReinspection({ db, tenantId, inspection });

        const { isPublished, signature, verification } = await resolveReportSignature({ db, tenantId, inspectionId, renderedReportId, legacyIsMine, pinned, versionNumber, reportStatus: inspection.reportStatus, resultsRow, inspectorName, inspectorLicense });

        const { astmConformance, reportSignoffs, psq, documentReview, relianceText } = await resolveReportCompliance({ rawDb: this.db, tenantId, inspectionId, reportTier, inspection, pinned, signing: this.signing });

        const { unitInspectionMode, units, unitConditionMatrix, defectCountsByUnit } = await resolveReportUnits({ db, tenantId, inspectionId, pinned, inspection, sectionIds: sections.map((s) => s.id), resultData, levels: effectiveLevels });

        // The staff editor, the PDF and the Word export use the whole row. Two columns the account track withholds from agents
        // (agent.schema.ts), the private `internalNotes` and the commercial `price`, are removed here as well; the response for a
        // report link is built from the field lists in server/lib/report-link-response.ts.
        const publicInspection = { ...inspection, inspectorName };
        // #519 — the payload carries the snapshot that shaped the sections (the editor loader reads it).
        if (reportSnapshotWins) (publicInspection as { templateSnapshot?: unknown }).templateSnapshot = chosenSnapshot;
        delete (publicInspection as Partial<typeof publicInspection>).internalNotes;
        delete (publicInspection as Partial<typeof publicInspection>).price;
        delete (publicInspection as Partial<typeof publicInspection>).priceSet;
        return {
            inspection: publicInspection,
            styleProfile: { ...styleProfile, tokens: styleProfile.tokens as Record<string, string> },
            inspectorCredentials: credentialSnapshot,
            amendmentTrail,
            reinspection,
            // DB-16 — resolved report cover image URL (cover_photo_id holds the
            // R2 key of an attached/pool photo). null when the inspector has not
            // picked a cover. The renderer consumes this directly.
            coverPhotoUrl: resolveCoverUrl(inspection as { coverImageKey?: string | null; coverPhotoId?: string | null }, makePhotoUrl),
            stats: { total: stats.total, satisfactory: stats.satisfactory, monitor: stats.monitor, defect: stats.defect },
            sections: numberedSections,
            // Commercial PCA Phase O — TOC projection (empty for residential/no-tier reports).
            outline,
            // Commercial PCA Phase P — photo presentation mode + the flat
            // centralized photo appendix (Appendix B). Computed unconditionally;
            // the renderer decides whether to display the appendix (mode === 'appendix').
            photoMode,
            photoAppendix,
            ratingLevels: effectiveLevels,
            // Rating-model scheme v11.6, §2 — per-item levels for custom
            // items only, keyed by item id. The editor resolves each item's
            // buttons from this map; follow items use `ratingLevels`.
            itemRatingLevels,
            // #479 — NC summary page (G.S. 143-151.58(a1)). The gate is the
            // template snapshot opt-in ALONE: `ncSummary === true` on the
            // snapshot the inspection was created from. The statutory-form
            // proxy is NOT also required — no NC form exists in the registry
            // (only FL/TX forms), so requiring it would make the page
            // unreachable for the NC inspectors it is for. The statement is
            // read live from tenant config (see resolveReportTenantFlags),
            // not frozen per published version.
            ncSummary: {
                enabled: (rawSchema as { ncSummary?: unknown }).ncSummary === true,
                statement: ncSummaryStatement,
            },
            // #556 — generic summary page. Same gate as the NC page: the
            // template snapshot opt-in ALONE (`summaryPage === true`).
            // When both flags are on, the report renders the NC variant.
            summaryPage: {
                enabled: (rawSchema as { summaryPage?: unknown }).summaryPage === true,
            },
            showEstimates,
            enableCustomerRepairExport,
            reportTimeZone,
            propertyFacts,
            reportTier,
            costTables: resolvedCostTables,
            propertyType:        (inspection as { propertyType?: string | null }).propertyType ?? null,
            commercialSubtype:   (inspection as { commercialSubtype?: string | null }).commercialSubtype ?? null,
            buildingProfile,
            pcaReport,
            // Commercial PCA Phase U — per-unit inspection mode + the unit tree,
            // units×systems condition matrix, and per-unit defect counts. Matrix
            // and counts are empty in 'tagged' mode so the existing report renders
            // unchanged (additive fields only). Mode is also surfaced for the
            // Phase S walk-through narrative.
            unitInspectionMode,
            units,
            unitConditionMatrix,
            defectCountsByUnit,
            samplingDeclaration: (inspection as { samplingDeclaration?: unknown }).samplingDeclaration ?? null,
            // Layer-2 report signature + verification.
            isPublished,
            signature,
            verification,
            // Commercial PCA Phase M — ASTM compliance artifacts (full_pca only;
            // null/empty/seeded-default otherwise).
            astmConformance,
            reportSignoffs,
            psq,
            documentReview,
            relianceText,
        };
    }

    /**
     * A stable content hash over the render inputs for a report. What goes into
     * the basis, and what the hash is NOT, live with the function in
     * `report-grain.ts`.
     *
     * `translation` is the stored courtesy translation this render presents, or
     * null for the English-only document. The same report with and without one
     * is two different deliverables and must not share a cached PDF.
     */
    async getReportContentHash(
        id: string, tenantId: string,
        reportId?: string,
        translation: TranslationIdentity | null = null,
        versionNumber?: number, // the published version the document is read at; absent hashes the live read
    ): Promise<string> {
        const data = await this.getReportData(id, tenantId, (key: string) => key, undefined, versionNumber, reportId);
        return reportContentHash(data, translation);
    }

    /**
     * Layer ③ report-print footer context — the three inputs the PDF running
     * footer needs. Resolved in `report-pdf-footer.ts`, which is where the
     * tenant-scoping argument lives too.
     */
    async getReportPdfFooterContext(
        id: string,
        tenantId: string,
    ): Promise<ReportPdfFooterContext> {
        return resolveReportPdfFooterContext(this.db, id, tenantId);
    }
}
