/**
 * Commercial-PCA phases of `InspectionReportService.getReportData`, split out
 * of `inspection-report.service.ts`: the cost tables (+ reserve-schedule photo
 * refs), the ASTM E2018 compliance artifacts, and the per-unit payload.
 */
import { and, asc, eq } from 'drizzle-orm';
import { inspectionUnits, inspections } from '../../lib/db/schema';
import { freezeUnitRows, frozenCompliance, frozenCostItems, frozenCostYear } from '../../lib/report-freeze';
import { buildCostTables } from '../../lib/pca-costs';
import { CostItemService } from '../cost-item.service';
import { buildPhotoRefIndex, resolvePhotoRef, type AppendixPhoto } from '../../lib/report-photos';
import { computeConformance, deriveConformanceInput, type AstmConformance } from '../../lib/pca-conformance';
import { RELIANCE_TEMPLATES } from '@core/field-ui/shared/pca-reliance-text';
import { ComplianceService } from '../compliance/pca-compliance.service';
import { buildUnitConditionMatrix, defectCountsByUnit } from '../../lib/unit-scope';
import { resolveReportTier } from '../../lib/report-tier';
import type { SnapshotDb } from '../../lib/report-snapshot';
import type { Snapshot } from '../../lib/version-diff';
import type { Deviation } from '../../lib/pca-deviations';
import type { RatingLevel } from '../../lib/report-utils';
import type { ResultsProjection } from '@core/field-ui/shared/results-doc.types';
import type { SigningSecrets } from '../../lib/signing-key-secrets';

type InspectionRow = typeof inspections.$inferSelect;

/**
 * Commercial PCA Phase C/T — manual cost line items -> two render tables
 * (Opinion of Cost + opt-in Reserve Schedule) + the Phase S ES roll-up.
 * Gated on report tier: a residential inspection must NOT surface them.
 */
export async function resolveReportCostTables(args: {
    rawDb: D1Database;
    tenantId: string;
    inspectionId: string;
    pinned: Snapshot | null;
    reportTier: ReturnType<typeof resolveReportTier>;
    reserveScheduleEnabled: boolean;
    reserveTermYears: number;
    inflationRateBps: number | null;
    sqft: number | null;
    photoAppendix: AppendixPhoto[];
}) {
    const { rawDb, tenantId, inspectionId, pinned, reportTier, reserveScheduleEnabled, reserveTermYears, inflationRateBps, sqft, photoAppendix } = args;
    // Commercial PCA Phase C/T — manual cost line items -> two render tables
    // (Opinion of Cost + opt-in Reserve Schedule) + the Phase S ES roll-up.
    // Cost tables are a commercial-PCA construct, gated on report tier: a
    // residential inspection (reportTier null) must NOT surface them — else,
    // e.g., a tenant with reserveScheduleEnabled on would render an empty
    // Reserve Schedule on every residential report. See #234 follow-up.
    const costItemRows = reportTier
        ? frozenCostItems<Awaited<ReturnType<CostItemService['listByInspection']>>[number]>(pinned)
            ?? await new CostItemService(rawDb).listByInspection(inspectionId, tenantId)
        : [];
    const costTables = reportTier
        ? buildCostTables(
            costItemRows,
            { reserveScheduleEnabled, reserveTermYears, inflationRateBps },
            frozenCostYear(pinned, new Date().getFullYear()),
            sqft,
        )
        : null;

    // Commercial PCA Phase P/C seam — resolve each reserve row's photo_ref to
    // its assigned appendix photo number for the PHOTO NO. column. Built once
    // here (not threaded into pca-costs.ts, which stays IO/photo-free) now
    // that both the reserve schedule and photoAppendix are available.
    const photoRefIndex = buildPhotoRefIndex(photoAppendix);
    const resolvedCostTables = costTables?.reserveSchedule
        ? {
            ...costTables,
            reserveSchedule: {
                ...costTables.reserveSchedule,
                rows: costTables.reserveSchedule.rows.map((row) => ({
                    ...row,
                    photoNo: resolvePhotoRef(photoRefIndex, row.item.photoRef),
                })),
            },
        }
        : costTables;
    return resolvedCostTables;
}

/**
 * Commercial PCA Phase M — ASTM E2018 compliance artifacts (sign-off, PSQ,
 * document review, computed conformance, and reliance text), gated to
 * full_pca so light/residential reports keep the fields null/empty/seeded
 * and pay no extra reads.
 */
export async function resolveReportCompliance(args: {
    rawDb: D1Database;
    tenantId: string;
    inspectionId: string;
    reportTier: ReturnType<typeof resolveReportTier>;
    inspection: InspectionRow;
    pinned: Snapshot | null;
    signing?: SigningSecrets | undefined;
}) {
    const { rawDb, tenantId, inspectionId, reportTier, inspection, pinned, signing } = args;
    // Commercial PCA Phase M — ASTM E2018 compliance artifacts (sign-off,
    // PSQ, document review, computed conformance, and reliance text), gated
    // to full_pca so light/residential reports keep the fields
    // null/empty/seeded and pay no extra reads. Deviations reuse the same
    // `inspection.deviations` array `pcaReport` reads above (Phase S) — no
    // separate `.list()` call.
    const isFullPca = reportTier === 'full_pca';
    let astmConformance: AstmConformance | null = null;
    type RawReportSignoff = Awaited<ReturnType<ComplianceService['getCompliance']>>['reportSignoffs'][number];
    let reportSignoffs: Array<Omit<RawReportSignoff, 'signedAt'> & { signedAt: number }> = [];
    let psq: { status: string; responses: Record<string, unknown> | null } | null = null;
    let documentReview: Awaited<ReturnType<ComplianceService['getCompliance']>>['documentReview'] = [];
    let relianceText: typeof RELIANCE_TEMPLATES = { ...RELIANCE_TEMPLATES };
    if (isFullPca) {
        const compliance = new ComplianceService(rawDb, signing?.current ?? '', signing?.previous ?? []);
        const c = frozenCompliance<Awaited<ReturnType<ComplianceService['getCompliance']>>>(pinned)
            ?? await compliance.getCompliance(tenantId, inspectionId);
        const deviations = (inspection as { deviations?: Deviation[] | null }).deviations ?? [];
        // `signedAt` is a drizzle `timestamp_ms` column — reads yield Date
        // instances at runtime. The wire contract (ReportSignoffView.signedAt
        // in app/components/portal/sections/report/types.ts) is epoch-ms
        // number; normalize here the same way the admin compliance route
        // does (server/api/inspections/compliance.ts's toMs/serializeSignoff)
        // so both paths agree on the wire shape.
        reportSignoffs = c.reportSignoffs.map((row) => ({
            ...row,
            signedAt: row.signedAt instanceof Date ? row.signedAt.getTime() : Number(row.signedAt),
        }));
        psq = c.psq ? { status: c.psq.status, responses: (c.psq.responses as Record<string, unknown> | null) ?? null } : null;
        documentReview = c.documentReview;
        astmConformance = computeConformance(deriveConformanceInput({
            reportSignoffs: c.reportSignoffs,
            deviations,
            psqStatus: c.psq?.status ?? null,
            psqDisclosedInDeviations: deviations.some((d) => d.area === 'PSQ'),
        }));
        // Phase S pca_narrative may carry inspector-edited reliance text;
        // fall back to the seeded ASTM boilerplate per-field.
        const narr = (inspection as { pcaNarrative?: { userReliance?: string; pointInTime?: string; siteSpecific?: string } }).pcaNarrative;
        relianceText = {
            userReliance: narr?.userReliance || RELIANCE_TEMPLATES.userReliance,
            pointInTime:  narr?.pointInTime  || RELIANCE_TEMPLATES.pointInTime,
            siteSpecific: narr?.siteSpecific || RELIANCE_TEMPLATES.siteSpecific,
        };
    }
    return { astmConformance, reportSignoffs, psq, documentReview, relianceText };
}

/**
 * Commercial PCA Phase U — per-unit payload. `unit_inspection_mode` is
 * Phase F's column (default 'tagged'); read defensively so this stays a
 * no-op until Phase F lands and for every non-per_unit inspection.
 */
export async function resolveReportUnits(args: {
    db: SnapshotDb;
    tenantId: string;
    inspectionId: string;
    pinned: Snapshot | null;
    inspection: InspectionRow;
    sectionIds: string[];
    resultData: ResultsProjection;
    levels: RatingLevel[];
}) {
    const { db, tenantId, inspectionId, pinned, inspection, sectionIds, resultData, levels } = args;
    // Commercial PCA Phase U — per-unit payload. `unit_inspection_mode` is
    // Phase F's column (default 'tagged'); read defensively so this stays a
    // no-op until Phase F lands and for every non-per_unit inspection.
    const unitInspectionMode =
        (inspection as { unitInspectionMode?: 'tagged' | 'per_unit' | null }).unitInspectionMode ?? 'tagged';
    const unitRows = freezeUnitRows(await db.select().from(inspectionUnits)
        .where(and(eq(inspectionUnits.tenantId, tenantId), eq(inspectionUnits.inspectionId, inspectionId)))
        .orderBy(asc(inspectionUnits.sortOrder)).all(), pinned);
    // Only kind='unit' rows form matrix rows; buildings/floors are grouping.
    const matrixUnits = unitRows
        .filter((u) => u.kind === 'unit')
        .map((u) => ({ id: u.id, label: u.name }));
    const perUnit = unitInspectionMode === 'per_unit';
    // Pass the COMPLETE section id list so a per-unit finding in a section
    // that is not otherwise expanded still lands in the matrix.
    const unitConditionMatrix = perUnit
        ? buildUnitConditionMatrix(matrixUnits, resultData as Record<string, unknown>, levels, sectionIds)
        : [];
    const unitDefectCounts = perUnit
        ? defectCountsByUnit(matrixUnits, resultData as Record<string, unknown>, levels)
        : {};
    const units = unitRows.map((u) => ({
        id: u.id, label: u.name, kind: u.kind, type: u.type,
        parentUnitId: u.parentUnitId, sortOrder: u.sortOrder, attrs: u.attrs ?? null,
    }));
    return { unitInspectionMode, units, unitConditionMatrix, defectCountsByUnit: unitDefectCounts };
}
