// Repair-list aggregation for the inspection analytics service. Split out of
// ./inspection-analytics.service.ts at the 400-line ceiling: the RepairListEntry
// shape and the getRepairList walk live here; the service class delegates to
// buildRepairList and re-exports the entry type so its public surface is unchanged.
// Behavior-preserving move: no logic changed, only the module boundary.
import type { drizzle } from 'drizzle-orm/d1';
import { parseFindingKey } from '@core/field-ui/shared/finding-key';
import { RECOMMENDATION_CATEGORY_LABELS } from '../../lib/recommendation-categories';
import { DEFECT_TRADE_LABELS, isDefectTrade } from '@core/field-ui/shared/defect-fields.types';
import { loadPinnedSnapshot } from '../../lib/report-snapshot';
import { resolveRenderedReportId } from './report-grain';
import { resolveAddressedResultsRow } from '../../lib/inspection/reports';
import type { InspectionService } from '../inspection.service';

/**
 * Track E1 — one contractor punch-list row returned by
 * `getRepairList`. Moved here from inside that method (shape unchanged).
 *
 * @declarationEmit Exported so the emitted `.d.ts` can NAME it: it is the
 * method's element type, and a composite project cannot reference a
 * function-local interface (TS4053/TS4055). No module imports it by name —
 * hence the tag for knip.
 */
export interface RepairListEntry {
    sectionId:           string;
    sectionTitle:        string;
    itemId:              string;
    itemLabel:           string;
    // IA-55 — the defect's own title, distinct from the item label.
    defectTitle:         string;
    comment:             string;
    location:            string | null;
    category:            'safety' | 'recommendation' | 'maintenance';
    // IA-42 — the parent item's rating-axis severity, distinct from the
    // safety/recommendation/maintenance category. Lets the repair builder
    // offer a real "worst first" sort.
    severityBucket:      'satisfactory' | 'monitor' | 'defect' | 'other';
    // IA-57 — the resolved trade label ("licensed roofer"). Same
    // resolution the report card renders, so the repair surfaces and
    // the report surface never disagree about who should fix this.
    trade:               string | null;
    recommendationId:    string | null;
    recommendationLabel: string | null;
    // No estimateLow / estimateHigh. This list is served over
    // `GET /api/inspections/{id}/repair-list` — an endpoint on the MCP
    // `extended` tier — and it had no equivalent of the report's
    // `showEstimates` gate, so a price on a stored finding walked straight
    // out of it. A punch list says what needs doing and which trade does it;
    // what the work costs belongs to whoever bids. Their ABSENCE is the
    // guarantee here, not a flag.
    photos:              Array<{ key: string; url: string }>;
    // Source — distinguishes canned (template-driven) vs custom
    // (per-inspection ad-hoc) defects so realtors can see the mix.
    source:              'canned' | 'custom';
}

/**
 * Track E1 — Repair List aggregation.
 *
 * Walks every section of the published report (via getReportData so we
 * stay aligned with the rating-system snapshot resolution + photo
 * surfacing logic) and returns a flat list of defect-rated items only.
 * Each row is a contractor punch-list entry: section breadcrumb + item
 * label + the effective comment + contractor recommendation tag + photo
 * URLs. No money: see the RepairListEntry declaration in this file.
 *
 * Custom (per-inspection) defects added by the inspector are also
 * surfaced — they live under inspection_results.data[itemId].customComments
 * and are not exposed by getReportData yet, so we pull them separately.
 *
 * `versionNumber` reads the list as one PUBLISHED version froze it, which is what a client's repair
 * builder must show; absent, it is the inspector's working copy.
 */
export async function buildRepairList(
facade: Pick<InspectionService, 'getReportData'>,
db: ReturnType<typeof drizzle>,
inspectionId: string,
tenantId: string,
versionNumber?: number,
) {
    const report = await facade.getReportData(inspectionId, tenantId, undefined, undefined, versionNumber);
    const renderedReportId = await resolveRenderedReportId(db, tenantId, inspectionId);
    const pinned = typeof versionNumber === 'number'
        ? await loadPinnedSnapshot(db, tenantId, inspectionId, versionNumber, renderedReportId)
        : null;

    // Pull custom defects directly from inspection_results since
    // getReportData only resolves the template canned tabs.
    interface CustomDefect {
        id?:        string;
        title?:     string;
        comment?:   string;
        included?:  boolean;
        category?:  'safety' | 'recommendation' | 'maintenance';
        location?:  string | null;
        trade?:     string | null;
        recommendationId?: string | null;
    }
    // The custom defects come from the same report the list renders, not
    // whichever report row an inspection-keyed read reached first.
    const { row: resultsRow } = await resolveAddressedResultsRow(db, tenantId, inspectionId, renderedReportId ?? undefined);
    const customByItem = new Map<string, CustomDefect[]>();
    const storedData = pinned?.data ?? resultsRow?.data;
    if (storedData) {
        const rawData = typeof storedData === 'string'
            ? JSON.parse(storedData) as Record<string, unknown>
            : storedData as Record<string, unknown>;
        for (const key of Object.keys(rawData)) {
            const parsedKey = parseFindingKey(key);
            const entry = rawData[key] as { customComments?: { defects?: CustomDefect[] } } | null;
            const customDefects = entry?.customComments?.defects ?? [];
            if (customDefects.length > 0) customByItem.set(parsedKey.itemId, customDefects);
        }
    }

    // Resolve recommendation slug → label from the catalog's own map,
    // which is already built once at module load.
    const labelBySlug = RECOMMENDATION_CATEGORY_LABELS;

    // RepairListEntry is declared at module scope (top of this file) — it is
    // this method's element type, so a declaration-emitting project cannot
    // name it from a function-local declaration (TS4053/TS4055).
    const entries: RepairListEntry[] = [];

    for (const section of report.sections) {
        for (const item of section.items) {
            // Canned defects from the resolved tabs. FE-3: the resolved
            // list now also carries custom rows (isCustom) — skip them
            // here, the dedicated custom pass below already emits them
            // (with their richer per-row fields).
            const cannedDefects = item.resolvedTabs?.defects ?? [];
            for (const d of cannedDefects) {
                if (!d.included || ('isCustom' in d && d.isCustom)) continue;
                if (!('recommendationId' in d)) continue; // type guard: canned shape only
                const cat = (d.effectiveCategory ?? 'maintenance') as RepairListEntry['category'];
                const slug = d.recommendationId ?? null;
                entries.push({
                    sectionId:    section.id,
                    sectionTitle: section.title,
                    itemId:       item.id,
                    itemLabel:    item.label,
                    defectTitle:  d.title ?? item.label,
                    comment:      d.effectiveComment ?? '',
                    location:     (typeof d.effectiveLocation === 'string' && d.effectiveLocation.length > 0)
                        ? d.effectiveLocation
                        : null,
                    category:            cat,
                    severityBucket:      item.severityBucket,
                    trade:               ('effectiveTrade' in d ? d.effectiveTrade : null) ?? null,
                    recommendationId:    slug,
                    recommendationLabel: slug ? (labelBySlug.get(slug) ?? slug) : null,
                    photos:              (d.defectPhotos ?? []).map(p => ({ key: p.key, url: p.url })),
                    source:              'canned',
                });
            }
            // Custom defects (ad-hoc additions by the inspector).
            const customs = customByItem.get(item.id) ?? [];
            for (const c of customs) {
                if (c.included === false) continue;
                const cat = (c.category ?? 'maintenance') as RepairListEntry['category'];
                const slug = c.recommendationId ?? null;
                entries.push({
                    sectionId:    section.id,
                    sectionTitle: section.title,
                    itemId:       item.id,
                    itemLabel:    c.title || item.label,
                    defectTitle:  c.title || item.label,
                    comment:      c.comment ?? '',
                    location:     (typeof c.location === 'string' && c.location.length > 0)
                        ? c.location
                        : null,
                    category:            cat,
                    severityBucket:      item.severityBucket,
                    // The LABEL, matching the canned branch above. This row
                    // is read straight off the JSON blob, so the slug is
                    // resolved here; an unknown one resolves to null rather
                    // than reaching the repair page as a raw enum id.
                    trade:               isDefectTrade(c.trade) ? DEFECT_TRADE_LABELS[c.trade] : null,
                    recommendationId:    slug,
                    recommendationLabel: slug ? (labelBySlug.get(slug) ?? slug) : null,
                    // Custom defect photos are not currently aggregated by
                    // getReportData — the canned defect photo path stays
                    // authoritative for now. A future iteration may pull
                    // custom defect photos straight off the JSON payload.
                    photos:              [],
                    source:              'custom',
                });
            }
        }
    }

    const totals = entries.reduce(
        (acc, e) => {
            acc.count++;
            // Guard the fixed legacy-bucket increment: DefectCategory widened to
            // a free string (Plan-4 K), so a custom tenant category must not
            // create a stray NaN property here — mirror getDefectStats' guard.
            if (e.category === 'safety' || e.category === 'recommendation' || e.category === 'maintenance') {
                acc[e.category]++;
            }
            return acc;
        },
        // Counts, not money. `estimateLowSum` / `estimateHighSum` were
        // summed here and published by the repair-list API.
        { count: 0, safety: 0, recommendation: 0, maintenance: 0 },
    );

    return {
        inspection: {
            id:              report.inspection.id as string,
            propertyAddress: report.inspection.propertyAddress as string,
            date:            report.inspection.date as string | null,
            inspectorName:   report.inspection.inspectorName,
        },
        defects: entries,
        totals,
        showEstimates: report.showEstimates,
    };
}
