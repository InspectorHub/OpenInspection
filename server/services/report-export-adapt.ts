// `.docx` export payload adapters: pivot the real `getReportData` payload
// into the `report-docx.ts` builder's `ReportDocxInput` (cost tables,
// PCA narrative, findings). Extracted verbatim from
// ./report-export-consumer (this file sits on the size ratchet).
// Behavior-preserving: bodies are byte-identical moves; only
// `adaptReportDocxInput` is exported (the rest stays module-private here,
// as it was in the consumer).

import type { ReportDocxInput, DocxAppendixPhoto, DocxCostLine, DocxReserveSchedule, DocxSection, DocxProfileRow } from '../lib/report-docx';
import { documentReviewNarrativeItems, type DocumentReviewRow } from '../lib/pca-document-review';

const ROLE_TITLE: Record<'field_observer' | 'pcr_reviewer', string> = {
    field_observer: 'Field Observer',
    pcr_reviewer: 'PCR Reviewer',
};

/** Cost-item description column: component, plus location/remedy when present. */
function costLineDescription(item: { component: string; location: string; suggestedRemedy: string }): string {
    return [item.component, item.location, item.suggestedRemedy].filter((s) => s && s.length > 0).join(' — ');
}

/**
 * Commercial PCA Phase C real shape -> the builder's `DocxCostTables`. TABLE 1
 * is a genuine pivot: the real `Table1` is `{ immediate: Table1Row[], shortTerm:
 * Table1Row[] }` (each `Table1Row` = `{ item: CostItem, total }`), not a flat
 * `CostLine[]` with a `description` field — `CostItem` splits that across
 * `component`/`location`/`suggestedRemedy`.
 *
 * TABLE 2 (Reserve Schedule) maps the real `ReserveSchedule` — ONE shared year
 * grid (`years: number[]`) with a FLAT `rows: ReserveRow[]` (each a single item
 * placed in ONE `placementYear`) plus the per-year uninflated/cumulative-
 * inflated arrays, grand totals, and Per-SF metrics — straight onto the
 * builder's `DocxReserveSchedule`, which carries the same shared grid + summary
 * rows. Each `ReserveRow` becomes a `DocxReserveScheduleRow` (system +
 * flattened description + placement year + replacement cents); the summary
 * arrays and Per-SF values pass through unchanged so `buildTable2` can render
 * the "Total Uninflated" / "Cumulative Inflated" / Per-SF footer rows exactly
 * like the HTML report.
 */
function adaptCostTables(costTables: {
    table1: {
        immediate: Array<{ item: { system: string; component: string; location: string; suggestedRemedy: string; quantity: number | null; unitCostCents: number | null }; total: number }>;
        shortTerm: Array<{ item: { system: string; component: string; location: string; suggestedRemedy: string; quantity: number | null; unitCostCents: number | null }; total: number }>;
    };
    reserveSchedule: {
        years: number[];
        rows: Array<{ item: { system: string; component: string; location: string; suggestedRemedy: string }; placementYear: number; replacementCents: number }>;
        uninflatedByYear: number[];
        cumulativeInflatedByYear: number[];
        totalUninflatedCents: number;
        totalInflatedCents: number;
        perSfUninflatedAllYears: number | null;
        perSfInflatedAllYears: number | null;
        perSfInflatedPerYear: number | null;
    } | null;
} | null): ReportDocxInput['costTables'] {
    if (!costTables) return null;
    const toLine = (bucket: DocxCostLine['bucket']) =>
        (row: { item: { system: string; component: string; location: string; suggestedRemedy: string; quantity: number | null; unitCostCents: number | null }; total: number }): DocxCostLine => ({
            system: row.item.system,
            description: costLineDescription(row.item),
            bucket,
            quantity: row.item.quantity,
            unitCostCents: row.item.unitCostCents,
            totalCents: row.total,
        });
    const table1: DocxCostLine[] = [
        ...costTables.table1.immediate.map(toLine('immediate')),
        ...costTables.table1.shortTerm.map(toLine('short_term')),
    ];
    const rs = costTables.reserveSchedule;
    const reserveSchedule: DocxReserveSchedule | null = rs
        ? {
            years: rs.years,
            rows: rs.rows.map((row) => ({
                system: row.item.system,
                description: costLineDescription(row.item),
                placementYear: row.placementYear,
                replacementCents: row.replacementCents,
            })),
            uninflatedByYear: rs.uninflatedByYear,
            cumulativeInflatedByYear: rs.cumulativeInflatedByYear,
            totalUninflatedCents: rs.totalUninflatedCents,
            totalInflatedCents: rs.totalInflatedCents,
            perSfUninflatedAllYears: rs.perSfUninflatedAllYears,
            perSfInflatedAllYears: rs.perSfInflatedAllYears,
            perSfInflatedPerYear: rs.perSfInflatedPerYear,
        }
        : null;
    return { table1, reserveSchedule };
}

/**
 * PCA registry narrative body/items for one `outline` id. Mirrors
 * app/components/portal/sections/report/PcaSkeleton.tsx's rendering
 * (the ground truth for §1-§2 + chapter-divider order) field-for-field.
 * `null` heading-only ids (chapter dividers, §1.3 Opinion of Cost, §1.4
 * Deviations, §3 Property Description) render as a bare heading — Opinion
 * of Cost is filled by the separately-emitted TABLE 1/2, Deviations by the
 * `deviations` sub-table attached at the call site, Property Description by
 * the Building Profile table emitted earlier in `buildReportDocx`, and the
 * §5-§10 system chapter dividers (site/structural-envelope/mep/interior/
 * life-safety) by the actual inspection findings sections appended after
 * this narrative block — PcaSkeleton documents that these ids carry no
 * narrative of their own; the per-item findings render separately, keyed by
 * the inspection template's own section ids, which do not line up with the
 * ASTM registry ids 1:1.
 */
function narrativeBodyForId(
    id: string,
    narrative: { summaryGeneralDescription: string; summaryPhysicalCondition: string; summaryRecommendations: string; purpose: string; scopeOfWork: string; limitationsExceptions: string; reconnaissance: string; additionalConsiderations: string },
    relianceText: { userReliance: string; pointInTime: string; siteSpecific: string },
): string | null {
    switch (id) {
        case 'summary.general-description': return narrative.summaryGeneralDescription;
        case 'summary.physical-condition': return narrative.summaryPhysicalCondition;
        case 'summary.recommendations': return narrative.summaryRecommendations;
        case 'introduction.purpose': return narrative.purpose;
        case 'introduction.scope-of-work': return narrative.scopeOfWork;
        case 'introduction.limitations-exceptions': return narrative.limitationsExceptions;
        case 'introduction.reconnaissance': return narrative.reconnaissance;
        case 'introduction.user-reliance':
            return [relianceText.userReliance, relianceText.pointInTime, relianceText.siteSpecific]
                .filter((s) => s && s.length > 0).join('\n\n');
        default: return null;
    }
}

/** One narrative-only DocxSection whose body/items resolve to nothing renders
 *  as no section at all (buildSections's empty-section guard) — so ids with
 *  no content here are safe to emit unconditionally. */
function buildNarrativeSections(
    outline: Array<{ id: string; level: number; title: string }>,
    pcaReport: {
        narrative: { summaryGeneralDescription: string; summaryPhysicalCondition: string; summaryRecommendations: string; purpose: string; scopeOfWork: string; limitationsExceptions: string; reconnaissance: string; additionalConsiderations: string };
        deviations: Array<{ area: string; deviation: string; baselineRequirement: string; reason: string }>;
    },
    relianceText: { userReliance: string; pointInTime: string; siteSpecific: string },
    documentReview: DocumentReviewRow[],
    psq: { status: string } | null,
): DocxSection[] {
    // Front-matter registry entries (level 0: transmittal-letter, systems-summary,
    // pca-summary) are rendered by their own dedicated builder slots, not here.
    const chapterIds = outline.filter((e) => e.level >= 1);
    return chapterIds.map((entry): DocxSection => {
        if (entry.id === 'summary.deviations') {
            return {
                id: entry.id,
                level: entry.level,
                title: entry.title,
                deviations: pcaReport.deviations.map((d) => ({
                    area: d.area,
                    description: `${d.deviation} — Baseline: ${d.baselineRequirement} — Reason: ${d.reason}`,
                })),
            };
        }
        if (entry.id === 'document-review') {
            return { id: entry.id, level: entry.level, title: entry.title, items: documentReviewNarrativeItems(documentReview, psq) };
        }
        const body = narrativeBodyForId(entry.id, pcaReport.narrative, relianceText);
        return { id: entry.id, level: entry.level, title: entry.title, ...(body ? { body } : {}) };
    });
}

/**
 * The actual inspection findings — payload `sections` (template-schema
 * sections/items, e.g. "Roofing" / "Roof covering"), rendered AFTER the PCA
 * narrative block (mirrors ReportView.tsx: `<PcaSkeleton>` then
 * `filteredSections`). One DocxSection per template section; each item's
 * narrative joins its notes + included information/defect comments.
 */
function buildFindingsSections(sections: Array<{
    id: string;
    title: string;
    items: Array<{
        label: string;
        ratingLabel: string | null;
        notes: string | null;
        resolvedTabs: {
            information: Array<{ included: boolean; effectiveComment: string }>;
            defects: Array<{ included: boolean; effectiveComment: string }>;
        };
    }>;
}>): DocxSection[] {
    return sections.map((sec): DocxSection => ({
        id: sec.id,
        level: 1,
        title: sec.title,
        items: sec.items.map((item) => {
            const parts = [
                item.notes,
                ...item.resolvedTabs.information.filter((c) => c.included).map((c) => c.effectiveComment),
                ...item.resolvedTabs.defects.filter((d) => d.included).map((d) => d.effectiveComment),
            ].filter((s): s is string => Boolean(s && s.length > 0));
            return {
                label: item.label,
                ...(item.ratingLabel ? { ratingLabel: item.ratingLabel } : {}),
                ...(parts.length > 0 ? { narrative: parts.join(' ') } : {}),
            };
        }),
    }));
}

/**
 * PIVOT the real `getReportData` payload into the `report-docx.ts` builder's
 * `ReportDocxInput`. See the module doc comment + `adaptCostTables` for the
 * two hardest mismatches (cost tables). `reportData` is intentionally typed
 * structurally (the exact subset this adapter reads) rather than importing
 * `InspectionService`'s inferred return type, so this module stays decoupled
 * from the service's internal shape beyond the fields it actually consumes.
 */
export function adaptReportDocxInput(
    reportData: {
        inspection: { propertyAddress: string | null };
        reportTier: 'light_commercial' | 'full_pca';
        outline: Array<{ id: string; level: number; title: string }>;
        pcaReport: {
            narrative: { transmittalLetter: string; summaryGeneralDescription: string; summaryPhysicalCondition: string; summaryRecommendations: string; purpose: string; scopeOfWork: string; limitationsExceptions: string; reconnaissance: string; additionalConsiderations: string };
            systemsSummary: Array<{ systemId: string; systemTitle: string; worstSeverity: string; counts: { safety: number; recommendation: number; maintenance: number } }>;
            deviations: Array<{ area: string; deviation: string; baselineRequirement: string; reason: string }>;
        };
        reportSignoffs: Array<{ role: 'field_observer' | 'pcr_reviewer'; name: string }>;
        buildingProfile: DocxProfileRow[];
        sections: Parameters<typeof buildFindingsSections>[0];
        costTables: Parameters<typeof adaptCostTables>[0];
        relianceText: { userReliance: string; pointInTime: string; siteSpecific: string };
        documentReview: DocumentReviewRow[];
        psq: { status: string } | null;
    },
    companyName: string | null,
    appendixPhotos: DocxAppendixPhoto[],
): ReportDocxInput {
    const fieldObserver = reportData.reportSignoffs.find((s) => s.role === 'field_observer');
    const reviewer = reportData.reportSignoffs.find((s) => s.role === 'pcr_reviewer');
    return {
        inspection: { propertyAddress: reportData.inspection.propertyAddress, companyName },
        tier: reportData.reportTier,
        outline: reportData.outline,
        transmittal: { body: reportData.pcaReport.narrative.transmittalLetter },
        signatures: {
            ...(fieldObserver ? { fieldObserver: { name: fieldObserver.name, title: ROLE_TITLE.field_observer } } : {}),
            ...(reviewer ? { reviewer: { name: reviewer.name, title: ROLE_TITLE.pcr_reviewer } } : {}),
        },
        // The real row is System/WorstSeverity/per-category counts, not a
        // single Priority column — condition capitalizes the worst severity;
        // priority joins whichever categories are non-zero (a best-effort
        // collapse of the 3-count breakdown into the builder's one column).
        systemsSummary: reportData.pcaReport.systemsSummary.map((row) => ({
            system: row.systemTitle,
            condition: row.worstSeverity.charAt(0).toUpperCase() + row.worstSeverity.slice(1),
            priority: [
                row.counts.safety > 0 ? `Safety: ${row.counts.safety}` : null,
                row.counts.recommendation > 0 ? `Recommendation: ${row.counts.recommendation}` : null,
                row.counts.maintenance > 0 ? `Maintenance: ${row.counts.maintenance}` : null,
            ].filter((s): s is string => s !== null).join(', ') || 'None',
        })),
        buildingProfile: reportData.buildingProfile,
        sections: [
            ...buildNarrativeSections(
                reportData.outline, reportData.pcaReport, reportData.relianceText,
                reportData.documentReview, reportData.psq,
            ),
            ...buildFindingsSections(reportData.sections),
        ],
        costTables: adaptCostTables(reportData.costTables),
        appendixPhotos,
    };
}
