import { REPORT_STATUS } from '../lib/status/report-status';
/**
 * Published-report scan units for the recall monitor, split from
 * `recall-monitor.service.ts` for the size ratchet.
 */
import { and, asc, desc, eq, gt, gte, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { inspections, reports, reportVersions } from '../lib/db/schema';
import type { AppDrizzle } from '../lib/route-helpers';

export interface MonitorScanUnit {
    id: string;
    tenantId: string;
    inspectorId: string | null;
    reportId: string;
    /** 'published', or 'in_progress' for a reopened report whose
     *  delivered version is the frozen snapshot, not the draft. */
    reportStatus: string;
    reportKind: string;
}

export async function publishedScanUnits(
    db: AppDrizzle,
    cursor: string | null,
    cursorReport: string | null,
    equipmentCursor: string | null,
    limit: number,
): Promise<{ published: MonitorScanUnit[]; hasMoreCandidates: boolean }> {
    // Scan each PUBLISHED REPORT with its own findings/template: an
    // ancillary report can publish while the primary is still draft,
    // and the primary's equipment was never delivered then. Legacy
    // inspections published before report rows existed scan as one
    // unit with reportId ''.
    const cursorAfter = (inspectionId: typeof inspections.id,
        reportId: typeof reports.id | null) => {
        if (!cursor) return [];
        if (!reportId) {
            // Legacy unit sorts as reportId '' within its inspection.
            return [equipmentCursor && cursorReport === ''
                ? gte(inspectionId, cursor) : gt(inspectionId, cursor)];
        }
        const reportBound = equipmentCursor
            ? gte(reportId, cursorReport ?? '')
            : gt(reportId, cursorReport ?? '');
        return [or(gt(inspectionId, cursor),
            and(eq(inspectionId, cursor), reportBound))];
    };
    const publishedReports = await db.select({
        id: inspections.id,
        tenantId: inspections.tenantId,
        inspectorId: inspections.inspectorId,
        reportId: reports.id,
        reportStatus: reports.status,
        reportKind: reports.kind,
    }).from(reports).innerJoin(inspections, and(
        eq(inspections.id, reports.inspectionId),
        eq(inspections.tenantId, reports.tenantId),
    )).where(and(
        // Delivered means published OR reopened for edit-and-republish
        // (in_progress with publishedAt kept, clients still reading
        // the published version). Identity stays the report's own.
        or(eq(reports.status, 'published'), isNotNull(reports.publishedAt)),
        isNull(inspections.deletedAt),
        ...cursorAfter(inspections.id, reports.id),
    )).orderBy(asc(inspections.id), asc(reports.id)).limit(limit);
    const legacyPublished = await db.select({
        id: inspections.id,
        tenantId: inspections.tenantId,
        inspectorId: inspections.inspectorId,
    }).from(inspections).where(and(
        eq(inspections.reportStatus, 'published'),
        isNull(inspections.deletedAt),
        sql`not exists (select 1 from reports where reports.inspection_id = ${inspections.id} and reports.tenant_id = ${inspections.tenantId} and (reports.status = 'published' or reports.published_at is not null))`,
        ...cursorAfter(inspections.id, null),
    )).orderBy(asc(inspections.id)).limit(limit);
    const candidates = [
        ...publishedReports,
        ...legacyPublished.map((row) => ({
            ...row, reportId: '', reportStatus: REPORT_STATUS.PUBLISHED,
            reportKind: 'primary',
        })),
    ].sort((a, b) => a.id === b.id
        ? (a.reportId < b.reportId ? -1 : 1)
        : (a.id < b.id ? -1 : 1));
    return {
        published: candidates.slice(0, limit),
        hasMoreCandidates: candidates.length > limit,
    };
}

/**
 * A reopened report's delivered equipment: the frozen published
 * version's findings (and, for the primary, its template), never the
 * editable draft. Null when no readable version exists — the
 * delivered state is then unknown and the unit is skipped.
 */
export async function frozenDeliveredFindings(
    db: AppDrizzle, unit: MonitorScanUnit,
): Promise<{ data: unknown; templateSnapshot?: unknown } | null> {
    const version = await db.select({
        snapshotJson: reportVersions.snapshotJson,
    }).from(reportVersions).where(and(
        eq(reportVersions.tenantId, unit.tenantId),
        eq(reportVersions.inspectionId, unit.id),
        unit.reportKind === 'primary'
            ? or(eq(reportVersions.reportId, unit.reportId),
                isNull(reportVersions.reportId))
            : eq(reportVersions.reportId, unit.reportId),
    )).orderBy(desc(reportVersions.versionNumber)).limit(1);
    type Frozen = {
        data?: unknown;
        inspection?: { templateSnapshot?: unknown };
    };
    let frozen: Frozen | null = null;
    try {
        frozen = version[0]
            ? JSON.parse(version[0].snapshotJson) as Frozen : null;
    } catch { frozen = null; }
    if (!frozen || typeof frozen.data !== 'object' || frozen.data === null) {
        return null;
    }
    return {
        data: frozen.data,
        ...(unit.reportKind === 'primary'
            && frozen.inspection?.templateSnapshot
            ? { templateSnapshot: frozen.inspection.templateSnapshot } : {}),
    };
}
