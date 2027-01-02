import { eq, and, sql, inArray } from 'drizzle-orm';
import { inspections, inspectionResults, reports } from '../../lib/db/schema';
import { INSPECTION_STATUS } from '../../../packages/domain/src/status/inspection-status';
import { REPORT_STATUS } from '../../../packages/domain/src/status/report-status';
import { visibleInspectionsCondition, type InspectionScope } from '../../lib/inspection/visibility';
import { chunkIds } from '../../lib/id-chunks';
import { InspectionSubService } from './base';
import type { InspectionService } from '../inspection.service';
import { zeroCounts, countCustomDefects, type DefectCategory, type DefectCounts } from './inspection-analytics-defects';
import { buildRepairList } from './inspection-analytics-repair';
import { buildDashboardBuckets } from './inspection-analytics-dashboard';
import { resolveAddressedResultsRow } from '../../lib/inspection/reports';
import { resolveItemLevels } from '@core/field-ui/shared/rating-levels';
import type { RatingCustom } from '@core/field-ui/shared/template-schema';
import { resolveReportLevels } from './inspection-report-sections';
import type { SchemaData } from './report-schema-types';
import { ratingIsGood, resolveCannedIncluded, type DefaultWhen } from '@core/field-ui/shared/default-inclusion';

/**
 * Dashboard + report analytics aggregation. Defect stats, repair list,
 * counts, dashboard buckets, section progress. Extracted verbatim from
 * InspectionService. Methods that need the full resolved report call back
 * through the facade's getReportData (cross-service dependency made explicit).
 */
export class InspectionAnalyticsService extends InspectionSubService {
    constructor(
        db: D1Database,
        r2: R2Bucket | undefined,
        sdb: import('../../lib/db/scoped').ScopedDB | undefined,
        kv: KVNamespace | undefined,
        images: import('../../lib/media/strip-exif').ImagesBinding | undefined,
        private facade: InspectionService,
    ) {
        super(db, r2, sdb, kv, images);
    }

    /**
     * Live per-section progress (client portal progress section)
     * (`/observe/inspections/:id`). Derives per-section completion from the same
     * resolved report shape getReportData builds, so the section/item structure
     * (templateSnapshot-aware) stays in one place. An item counts as "done" once
     * the inspector has captured a rating (rich items) or a value (data points).
     */
    async getSectionProgress(inspectionId: string, tenantId: string) {
        const report = await this.facade.getReportData(inspectionId, tenantId);
        const insp = report.inspection;
        return {
            address: insp.propertyAddress,
            date: insp.date ?? null,
            inspectorName: insp.inspectorName ?? '',
            status: insp.status,
            sections: report.sections.map((s) => ({
                name: s.title,
                totalItems: s.items.length,
                completedItems: s.items.filter(
                    (it) => it.rating != null || (it as { value?: unknown }).value != null,
                ).length,
            })),
        };
    }

    /**
     * Track E1 — Repair List aggregation. The walk lives in
     * ./inspection-analytics-repair.ts; this stays the facade-facing method.
     */
    async getRepairList(inspectionId: string, tenantId: string, versionNumber?: number) {
        return buildRepairList(this.facade, this.getDrizzle(), inspectionId, tenantId, versionNumber);
    }

    /**
     * Returns tab counts for the inspection list UI.
     * Single query with 6 conditional aggregates to avoid N+1.
     */
    async getCounts(tenantId: string, scope: InspectionScope): Promise<{
        all: number; today: number; upcoming: number;
        past: number; needsConfirmation: number; awaitingReport: number;
    }> {
        const db = this.getDrizzle();
        const todayStr = new Date().toISOString().slice(0, 10);

        const result = await db.select({
            all:         sql<number>`count(*)`,
            today:       sql<number>`sum(case when date(${inspections.date}) = ${todayStr} then 1 else 0 end)`,
            upcoming:    sql<number>`sum(case when ${inspections.date} > ${todayStr} and ${inspections.status} not in ('completed','cancelled') then 1 else 0 end)`,
            past:        sql<number>`sum(case when ${inspections.date} < ${todayStr} or ${inspections.status} in ('completed','cancelled') then 1 else 0 end)`,
            // Same two definitions the workspace filters use, so a stat tile and
            // its filter can never disagree about what they count.
            needsConfirmation: sql<number>`sum(case when ${inspections.status} in (${INSPECTION_STATUS.SCHEDULED}, ${INSPECTION_STATUS.REQUESTED}) then 1 else 0 end)`,
            awaitingReport:    sql<number>`sum(case when ${inspections.status} = ${INSPECTION_STATUS.COMPLETED} and ${inspections.reportStatus} <> ${REPORT_STATUS.PUBLISHED} then 1 else 0 end)`,
        }).from(inspections).where(and(eq(inspections.tenantId, tenantId), visibleInspectionsCondition(db, scope, tenantId)));

        const row = result[0] ?? {};
        return {
            all:         Number(row.all ?? 0),
            today:       Number(row.today ?? 0),
            upcoming:    Number(row.upcoming ?? 0),
            past:        Number(row.past ?? 0),
            needsConfirmation: Number(row.needsConfirmation ?? 0),
            awaitingReport:    Number(row.awaitingReport ?? 0),
        };
    }

    /**
     * Spec 5B P2B — Compute defect category counts for a single inspection.
     *
     * Walks the resolved v2 tabs (template canned defects + per-inspection
     * custom defects) and returns counts of `included` defects bucketed by
     * category. Used by the inspection list / dashboard cards. Returns
     * zeros when the inspection has no template / no results.
     */
    async getDefectStats(inspectionId: string, tenantId: string): Promise<DefectCounts> {
        const stats = zeroCounts();
        try {
            const report = await this.facade.getReportData(inspectionId, tenantId);
            for (const sec of report.sections) {
                for (const item of sec.items) {
                    const tab = item.resolvedTabs?.defects ?? [];
                    for (const d of tab) {
                        if (!d.included) continue;
                        const cat = (d.effectiveCategory ?? 'maintenance') as keyof typeof stats;
                        if (cat in stats) stats[cat]++;
                    }
                }
            }
            // Custom defects live on results[itemId].customComments.defects
            // — getReportData doesn't surface them, so pull them straight
            // from inspection_results.
            const { row: resultsRow } = await resolveAddressedResultsRow(this.getDrizzle(), tenantId, inspectionId);
            if (resultsRow?.data) {
                const data = (typeof resultsRow.data === 'string' ? JSON.parse(resultsRow.data) : resultsRow.data) as
                    Record<string, { customComments?: { defects?: Array<{ included?: boolean; category?: DefectCategory }> } }>;
                countCustomDefects(data, stats);
            }
        } catch {
            // Inspection lookup may fail (deleted between bucket load + stats
            // call) — return zero counts rather than crashing the dashboard.
        }
        return stats;
    }

    /**
     * Spec 5B P2B — Batch defect stats for many inspections at once.
     *
     * Single SQL fetch of all inspection_results rows for the given IDs,
     * then in-memory aggregation. Avoids N+1 round trips when the
     * dashboard renders 50+ cards. Returns a Map keyed by inspection id.
     *
     * `snapshots` lets a caller that already holds the inspection rows pass the
     * template snapshots it read, which saves the statement that would read them
     * again. The ids are bound in chunks (D1 binds at most 100 parameters per
     * statement) and the chunks are read together.
     */
    async getDefectStatsBatch(
        tenantId: string,
        inspectionIds: string[],
        snapshots?: ReadonlyMap<string, unknown>,
    ): Promise<Map<string, DefectCounts>> {
        const out = new Map<string, DefectCounts>();
        if (inspectionIds.length === 0) return out;

        const db = this.getDrizzle();
        const insRows = snapshots
            ? Promise.resolve([] as Array<{ id: string; templateSnapshot: unknown }>)
            : Promise.all(chunkIds(inspectionIds).map((part) => db.select({ id: inspections.id, templateSnapshot: inspections.templateSnapshot }).from(inspections)
                .where(and(eq(inspections.tenantId, tenantId), inArray(inspections.id, part))))).then((chunks) => chunks.flat());
        const [snapshotRows, resultChunks] = await Promise.all([
            insRows,
            Promise.all(chunkIds(inspectionIds).map((part) => db.select({
                inspectionId: inspectionResults.inspectionId,
                reportId:     inspectionResults.reportId,
                kind:         reports.kind,
                data:         inspectionResults.data,
                ratingSystemSnapshot: inspectionResults.ratingSystemSnapshot,
            }).from(inspectionResults)
                .leftJoin(reports, and(eq(reports.id, inspectionResults.reportId), eq(reports.tenantId, tenantId)))
                .where(and(eq(inspectionResults.tenantId, tenantId), inArray(inspectionResults.inspectionId, part))))),
        ]);
        const resultRows = resultChunks.flat();

        const tplById   = new Map<string, unknown>(snapshots ?? []);
        for (const r of snapshotRows) tplById.set(r.id as string, r.templateSnapshot);
        // Dashboard counts describe the primary report: its row wins, the
        // legacy unscoped row is its fallback, and an ancillary row never
        // overwrites either.
        // The frozen rating levels travel with the data row they belong to:
        // the primary report's row wins as a unit, never its data paired
        // with another row's levels.
        const dataById  = new Map<string, { data: unknown; ratingSystemSnapshot: unknown }>();
        for (const r of resultRows) {
            if (r.reportId == null && !dataById.has(r.inspectionId as string)) {
                dataById.set(r.inspectionId as string, { data: r.data, ratingSystemSnapshot: r.ratingSystemSnapshot });
            }
        }
        for (const r of resultRows) {
            if (r.kind === 'primary') {
                dataById.set(r.inspectionId as string, { data: r.data, ratingSystemSnapshot: r.ratingSystemSnapshot });
            }
        }

        interface CannedDefect { id: string; category: DefectCategory; default: boolean; defaultWhen?: DefaultWhen }
        interface DefectState  { cannedId: string; included?: boolean; category?: DefectCategory }
        interface CustomDefect { included?: boolean; category?: DefectCategory }

        for (const id of inspectionIds) {
            const stats = zeroCounts();
            const rawTpl = tplById.get(id);
            const tpl = rawTpl ? (typeof rawTpl === 'string' ? JSON.parse(rawTpl) : rawTpl) : null;
            const rawData = dataById.get(id)?.data;
            const data: Record<string, { rating?: string; tabs?: { defects?: DefectState[] }; customComments?: { defects?: CustomDefect[] } }> =
                rawData ? (typeof rawData === 'string' ? JSON.parse(rawData) : rawData) : {};

            // Walk template canned defects, applying state overrides.
            if (tpl && Array.isArray((tpl as { sections?: unknown }).sections)) {
                const sections = (tpl as { sections: Array<{ id?: string; items?: Array<{ id: string; ratingOptions?: string[]; ratingCustom?: RatingCustom; tabs?: { defects?: CannedDefect[] } }> }> }).sections;
                // The report's own precedence: the snapshot's embedded
                // standard, then the levels frozen on the results row. A
                // snapshot without an embedded standard must not lose the
                // frozen levels here while the report counts with them.
                const standardLevels = resolveReportLevels({
                    resultsRow: { ratingSystemSnapshot: dataById.get(id)?.ratingSystemSnapshot },
                    inspectionSnapshot: tpl,
                    schemaData: tpl as SchemaData,
                });
                for (const sec of sections) {
                    for (const item of (sec.items ?? [])) {
                        const canned = item.tabs?.defects ?? [];
                        const stateMap = new Map<string, DefectState>();
                        const entry = data[`_default:${sec.id ?? ''}:${item.id}`] ?? data[item.id];
                        for (const s of (entry?.tabs?.defects ?? [])) stateMap.set(s.cannedId, s);
                        const ratingGood = ratingIsGood(resolveItemLevels(standardLevels, item), entry?.rating ?? null);
                        for (const c of canned) {
                            const st = stateMap.get(c.id);
                            const included = resolveCannedIncluded(c, st ? !!st.included : undefined, ratingGood);
                            if (!included) continue;
                            const cat = (st?.category ?? c.category ?? 'maintenance') as keyof typeof stats;
                            if (cat in stats) stats[cat]++;
                        }
                    }
                }
            }
            // Custom defects (per-inspection additions).
            countCustomDefects(data, stats);
            out.set(id, stats);
        }
        return out;
    }

    /**
     * Returns bucketed inspection lists for the dashboard view. The bucket
     * aggregation lives in ./inspection-analytics-dashboard.ts; this stays the
     * facade-facing method and passes its getDefectStatsBatch through.
     */
    async getDashboardBuckets(tenantId: string, scope: InspectionScope) {
        return buildDashboardBuckets(this.getDrizzle(), tenantId, scope, (t, ids, snaps) => this.getDefectStatsBatch(t, ids, snaps));
    }
}
