/**
 * Report-section assembly for `InspectionReportService.getReportData`, split
 * out of `inspection-report.service.ts`: the rating-system resolution, the
 * per-section/item projection (photos, canned tabs, defects, custom defects)
 * and its two small closures (`mapReportPhoto`, `resolveTab`). Pure assembly
 * over values the caller resolved — it reads no database of its own.
 */
import type { computeReportStats} from '../../lib/report-utils';
import { getItemRatingBucket, getRatingColor, getNaKind, notInspectedReasonFor, toReportItemValue, mapCustomDefectsForReport, type RatingLevel } from '../../lib/report-utils';
import { mapRatingSystemLevels } from '../../lib/map-rating-levels';
import { resolveItemLevels } from '@core/field-ui/shared/rating-levels';
import { ratingIsGood, resolveCannedIncluded } from '@core/field-ui/shared/default-inclusion';
import { renderTemplate } from '../../lib/mustache';
import { mapRepairItems } from '../../lib/report-repair-items';
import { selectReportMedia, type ReportMediaContext } from '../../lib/report-video';
import { readItemEntry } from '../../lib/read-item-defects';
import { assignPhotoNumbers, derivePhotoMode, type AppendixPhoto, type PhotoMode } from '../../lib/report-photos';
import { resolveDefectMustacheVars } from './shared';
import { RECOMMENDATION_CATEGORY_LABELS } from '../../lib/recommendation-categories';
import { defectDrivesSummary } from './inspection-report-categories';
import type { CannedDefect, CannedInfoComment, SchemaData, SchemaItem, SchemaSection } from './report-schema-types';
import type { CannedState, DefectState, PhotoEntry, ResultsProjection } from '@core/field-ui/shared/results-doc.types';
import type { DefectCommentState } from '@core/field-ui/shared/inspection-item-state';

/**
 * Rating-model scheme v11.6, §2/§6 — multi-rating system resolution.
 * Order of precedence (first non-empty wins):
 *   1. inspection.templateSnapshot.ratingSystem (the embedded standard)
 *   2. inspection_results.ratingSystemSnapshot (frozen at first results
 *      write) — only when the snapshot carries no embedded standard
 *   3. legacy schemaData.ratingSystem.levels (the same source as step 1 in
 *      practice, since schemaData IS the snapshot; mapped here, where the
 *      old code passed it through raw)
 *
 * The live library row is deliberately NOT consulted: a template without an
 * embedded standard must not change its buttons when the library changes.
 * When nothing resolves here the caller falls back to the default five-level
 * preset (DEFAULT_FIVE_RATING_LEVELS).
 */
export function resolveReportLevels(args: {
    resultsRow: unknown;
    inspectionSnapshot: unknown;
    schemaData: SchemaData;
}): RatingLevel[] {
    const { resultsRow, inspectionSnapshot, schemaData } = args;
    // A template-less inspection carries a null snapshot (requireTemplateSnapshot
    // returns an empty schema for it); a null snapshot simply has no levels.
    const snapshotLevels = (inspectionSnapshot as unknown as { ratingSystem?: { levels?: unknown[] } } | null)?.ratingSystem?.levels;
    if (Array.isArray(snapshotLevels)) {
        const mapped = mapRatingSystemLevels(snapshotLevels as Array<Record<string, unknown>>);
        if (mapped.length > 0) return mapped;
    }
    const snapshotRaw = (resultsRow as unknown as { ratingSystemSnapshot?: unknown })?.ratingSystemSnapshot;
    if (snapshotRaw) {
        const snap = typeof snapshotRaw === 'string' ? JSON.parse(snapshotRaw) : snapshotRaw;
        if (snap && Array.isArray((snap as { levels?: unknown }).levels)) {
            const mapped = mapRatingSystemLevels((snap as { levels: Array<Record<string, unknown>> }).levels);
            if (mapped.length > 0) return mapped;
        }
    }
    const legacyLevels = schemaData.ratingSystem?.levels;
    if (legacyLevels && legacyLevels.length > 0) {
        return mapRatingSystemLevels(legacyLevels as unknown as Array<Record<string, unknown>>);
    }
    return [];
}

/**
 * Rating-model scheme v11.6, §2 — per-item level resolution for the report.
 * An item with a `ratingCustom` marker resolves against its own words via
 * the shared resolver; every other item uses the inspection standard
 * unchanged. The resolved custom levels are mapped into the report
 * `RatingLevel` shape with the same mapper the standard uses.
 */
export function resolveItemReportLevels(item: SchemaItem, levels: RatingLevel[]): RatingLevel[] {
    if (!item.ratingCustom || !(item.ratingOptions?.length)) return levels;
    const resolved = resolveItemLevels(levels, { ratingOptions: item.ratingOptions, ratingCustom: item.ratingCustom });
    return mapRatingSystemLevels(resolved as unknown as Array<Record<string, unknown>>);
}

/**
 * The per-item levels the report-data endpoint returns alongside the
 * standard `ratingLevels`: only custom items appear, keyed by item id, so
 * the editor can resolve each item's buttons without re-running the
 * resolver. Follow items are absent — they use the standard.
 */
export function buildItemRatingLevels(schemaData: SchemaData, levels: RatingLevel[]): Record<string, RatingLevel[]> {
    const out: Record<string, RatingLevel[]> = {};
    for (const section of schemaData.sections) {
        for (const item of section.items) {
            if (!item.ratingCustom || !(item.ratingOptions?.length)) continue;
            out[item.id] = resolveItemReportLevels(item, levels);
        }
    }
    return out;
}

/**
 * Build the resolved section/item projection for the report: ratings, photos,
 * canned tabs, defects (with category colour + Summary gate), custom defects,
 * recommendations and the re-inspection originals.
 */
export function buildReportSections(args: {
    schemaData: SchemaData;
    resultData: ResultsProjection;
    levels: RatingLevel[];
    stats: ReturnType<typeof computeReportStats>;
    makePhotoUrl: (key: string) => string;
    videoCtx?: ReportMediaContext | undefined;
    defectCategories: Array<{ id: string; name: string; color: string; drivesSummary: boolean }>;
}) {
    const { schemaData, resultData, levels, stats, makePhotoUrl, videoCtx, defectCategories } = args;
    // Plan 7 — map a stored media entry → its report photo object. Photos keep
    // the existing { key: displayKey, originalKey, url } shape; videos additionally
    // carry the resolved media kind (player vs poster) when `videoCtx` is present.
    // Without `videoCtx` (legacy callers) it degrades to the photo-only shape.
    const mapReportPhoto = (p: PhotoEntry) => {
        const isVideo = p.mediaType === 'video';
        const displayKey = p.annotatedKey || p.croppedKey || p.key;
        const url = isVideo ? '' : makePhotoUrl(displayKey);
        const base = { key: displayKey, originalKey: p.key, url };
        if (!videoCtx) return base;
        const media = selectReportMedia(
            { key: displayKey, url, mediaType: p.mediaType, provider: p.provider, streamUid: p.streamUid, mediaId: p.mediaId, posterKey: p.posterKey, posterPct: p.posterPct, durationSec: p.durationSec },
            videoCtx,
        );
        return { ...base, media };
    };

    // Spec 5B helper — for a given item, resolve the effective set of
    // included comments per tab. Honors per-inspection toggles + text
    // overrides, falling back to the template's `default: true` flag.
    function resolveTab<T extends CannedInfoComment | CannedDefect>(
        templateEntries: T[] | undefined,
        states: CannedState[] | DefectState[] | undefined,
        ratingGood: boolean,
    ): Array<T & { included: boolean; effectiveComment: string }> {
        if (!templateEntries) return [];
        const stateMap = new Map<string, CannedState | DefectState>();
        for (const s of states ?? []) stateMap.set(s.cannedId, s);
        return templateEntries.map(e => {
            const st = stateMap.get(e.id);
            const included = resolveCannedIncluded(e, st ? !!st.included : undefined, ratingGood);
            const override = st && typeof st.comment === 'string' && st.comment.length > 0 ? st.comment : null;
            return {
                ...e,
                included,
                effectiveComment: override ?? e.comment,
            };
        });
    }
    // Category colour, keyed by BOTH name and id: seed template JSON stores
    // category NAMES ("safety"), while a template authored after Plan-4 may
    // store a defect_categories.id.
    const categoryColorByKey = new Map<string, string>();
    for (const cat of defectCategories) {
        categoryColorByKey.set(cat.name, cat.color);
        categoryColorByKey.set(cat.id, cat.color);
    }
    return schemaData.sections.map((sec: SchemaSection) => ({
        id: sec.id,
        title: sec.title || (sec as unknown as Record<string, string>).name || 'Untitled',
        defectCount: stats.sectionDefects[sec.id] ?? 0,
        // Track E2 — surface per-section flags so the report viewer can
        // render the disclaimer + apply the page-break attribute. Null
        // when unset so the renderer can short-circuit cleanly.
        disclaimerText:  (typeof sec.disclaimerText === 'string' && sec.disclaimerText.trim().length > 0)
            ? sec.disclaimerText.trim()
            : null,
        alwaysPageBreak: sec.alwaysPageBreak === true,
        items: sec.items.map((item: SchemaItem) => {
            const res = readItemEntry(resultData, sec.id, item.id);
            const ratingId = res.rating ?? null;
            // Rating-model scheme v11.6, §2 — a custom item buckets, colours
            // and labels against its own levels; an orphan value (a stored
            // rating matching no level) shows its raw label in neutral grey
            // and buckets as a defect only when it hits the §8 defect
            // keywords (getItemRatingBucket).
            const itemLevels = resolveItemReportLevels(item, levels);
            const bucket = getItemRatingBucket(ratingId, itemLevels);
            const level = itemLevels.find((l: RatingLevel) => l.id === ratingId);

            // Phase T (T16): prefer annotated composite when present; expose original via originalKey.
            // Plan 7: mapReportPhoto enriches video entries with their media kind.
            // #181 PR-G: skip pending uploads — they have no R2 object yet (would 404 a render).
            const photos = (res.photos || []).filter(p => !p.pendingUpload).map(mapReportPhoto);

            // Spec 5B — resolve the three canned-comment tabs.
            const ratingGood = ratingIsGood(itemLevels, ratingId);
            const information = resolveTab(item.tabs?.information, res.tabs?.information, ratingGood);
            const limitations = resolveTab(item.tabs?.limitations, res.tabs?.limitations, ratingGood);
            // For defects, also let inspector override category, location, and attach photos.
            const defectStates = res.tabs?.defects ?? [];
            const defectStateMap = new Map<string, DefectState>();
            for (const s of defectStates) defectStateMap.set(s.cannedId, s);
            const defects = (item.tabs?.defects ?? []).map(d => {
                const st = defectStateMap.get(d.id);
                const included = resolveCannedIncluded(d, st ? !!st.included : undefined, ratingGood);
                const override = st && typeof st.comment === 'string' && st.comment.length > 0 ? st.comment : null;
                const effectiveCategory = st?.category ?? d.category;
                // IA-57 — resolve the Mustache vars once and reuse them: the
                // comment interpolation and the independent trade/timeframe
                // render points must share the same label resolution.
                const mustacheVars = resolveDefectMustacheVars(st as DefectCommentState | undefined, d as CannedDefect, res.attributes);
                return {
                    ...d,
                    included,
                    effectiveComment: renderTemplate(override ?? d.comment, mustacheVars),
                    effectiveCategory,
                    // Authoring unification Plan-4 module K — the tenant's
                    // configured category color; undefined (no color) falls
                    // back to DefectCategoryChip's own tokened/muted styling.
                    categoryColor: categoryColorByKey.get(effectiveCategory),
                    // Category-axis Summary-inclusion signal
                    // (defect_categories.drivesSummary), resolved data-driven
                    // rather than by a hard-coded category name. Exposed on the
                    // report data model as the foundation for a category-based
                    // "Summary" view; orthogonal to ReportView's severity-based
                    // Summary filter (spec §9), which no consumer conflates.
                    drivesSummary: defectDrivesSummary(effectiveCategory, defectCategories),
                    effectiveLocation: (typeof st?.location === 'string' && st.location.length > 0) ? st.location : d.location,
                    // IA-57 — surface trade/timeframe as their own resolved
                    // labels so they render independently of the comment
                    // (they were invisible whenever the canned prose lacked
                    // the {{trade}}/{{timeframe}} placeholder).
                    effectiveTrade:     mustacheVars.trade,
                    effectiveTimeframe: mustacheVars.timeframe,
                    // #181 PR-G: pending uploads have no R2 object yet — skip them.
                    defectPhotos: (st?.photos ?? []).filter(p => !p.pendingUpload).map(mapReportPhoto),
                    // Sprint 2 S2-3 — per-defect contractor recommendation.
                    // Null when the inspector left it blank. There is no
                    // estimateLow / estimateHigh beside it: a stored finding
                    // may still hold the pair, and this is one of the reads
                    // that used to publish it.
                    recommendationId: st?.recommendationId ?? null,
                };
            });

            // FE-3/B-20 — field-authored custom defects join the resolved
            // list (they previously reached only the repair list + stats;
            // the published report silently dropped them).
            const customDefects = mapCustomDefectsForReport(
                (res as { customComments?: { defects?: Array<{ id: string }> } }).customComments,
                makePhotoUrl,
            ).map(cd => ({
                ...cd,
                categoryColor: categoryColorByKey.get(cd.effectiveCategory),
                drivesSummary: defectDrivesSummary(cd.effectiveCategory, defectCategories),
            }));

            // Sprint 2 S2-3 — when the inspector left the legacy top-level
            // recommendation empty but tagged the included canned defects,
            // surface the label at the item level so the report card stack
            // can render the badge without extending its data contract.
            //   - recommendation = the most-recent included defect's
            //     human-readable label (joined with " · " when several)
            //
            // The estimateMin / estimateMax pair that used to be computed
            // here — min(defects[].estimateLow) / max(defects[].estimateHigh),
            // rendered as an "Estimated cost" badge — is gone. It was the
            // only reader that turned per-defect cents into a figure printed
            // under the inspection company's letterhead, and the company
            // never chose it.
            let itemRecommendation: string | null = res.recommendation ?? null;
            const includedDefects = defects.filter(d => d.included);
            if (itemRecommendation == null) {
                const slugs = Array.from(new Set(
                    includedDefects
                        .map(d => d.recommendationId)
                        .filter((s): s is string => typeof s === 'string' && s.length > 0)
                ));
                if (slugs.length > 0) {
                    // Resolve labels from the catalog, joined with bullet.
                    itemRecommendation = slugs
                        .map(s => RECOMMENDATION_CATEGORY_LABELS.get(s) ?? s)
                        .join(' · ');
                }
            }

            const repairItems = mapRepairItems(res);

            return {
                id: item.id,
                label: item.label || (item as unknown as Record<string, string>).name || 'Untitled',
                // Carried through untouched. The renderer decides what a
                // parent pointer looks like; the projection only refuses to
                // be the place it gets lost.
                parentId: item.parentId ?? null,
                type:  item.type ?? 'rich',
                ratingOptions: item.ratingOptions ?? null,
                // Rating-model scheme v11.6, §2 — the per-item override
                // marker travels with the item: the loader overlays the
                // editor's sections with these report sections, so a field
                // dropped here never reaches the editor at all (the custom
                // badge and the per-item levels both read it).
                ratingCustom: item.ratingCustom ?? null,
                // Spec 5B — pass the raw template canned tabs through so
                // the editor can render checkbox toggles. Per-state
                // resolution happens client-side; the resolved view is
                // also exposed under `resolvedTabs` for report renderers.
                tabs: item.tabs ?? null,
                rating: ratingId,
                ratingColor: getRatingColor(ratingId, itemLevels),
                ratingLabel: level?.label ?? ratingId,
                severityBucket: bucket,
                naKind: getNaKind(ratingId, itemLevels),
                notInspectedReason: notInspectedReasonFor(
                    (res as { notInspectedReason?: string | null }).notInspectedReason,
                    limitations,
                    (res as { customComments?: { limitations?: Array<{ title?: string; comment?: string; included?: boolean }> } }).customComments?.limitations,
                ),
                notes: res.notes ?? null,
                photos,
                recommendation: itemRecommendation,
                ...(repairItems ? { repairItems } : {}),
                // Non-rich item types persist the captured value on
                // res.value; surface it to the report viewer plus the
                // unit from item.options so the customer sees "Year
                // built · 1995 · yr" instead of an empty rating chip.
                value: toReportItemValue((res as { value?: unknown }).value),
                unit:  (item as unknown as { options?: { unit?: string } }).options?.unit ?? null,
                // Spec 5B v2 resolved tab payload — report PDFs render
                // only entries where `included === true`.
                resolvedTabs: {
                    information,
                    limitations,
                    // Canned first, then custom — single list for renderers
                    // (custom rows carry isCustom: true).
                    defects: [...defects, ...customDefects],
                },
                // #119 — re-inspection passthrough. Null on normal reports;
                // the report page only consults these when data.reinspection
                // is set. `original.photos` are resolved to display URLs so
                // the left column can render the baseline finding grayscale.
                original: res.original
                    ? {
                        rating: res.original.rating ?? null,
                        notes:  res.original.notes ?? null,
                        // #181 PR-G: pending uploads have no R2 object yet — skip them.
                        photos: (res.original.photos || []).filter(p => !p.pendingUpload).map(mapReportPhoto),
                    }
                    : null,
                followupStatus: res.followupStatus ?? null,
                followupNotes:  res.followupNotes ?? null,
            };
        }),
    }));
}

/**
 * Commercial PCA Phase P — assign continuous, stable photo numbers in render
 * order and collect the centralized photo appendix (Appendix B). photoMode
 * derives from the tier (Phase T) with an optional per-inspection override;
 * computed unconditionally (cheap + deterministic) so the renderer can
 * branch. See server/lib/report-photos.ts.
 */
export function numberReportPhotos<S>(
    sections: S,
    inspection: { reportTier?: string | null; reportPhotoMode?: string | null },
): { photoMode: PhotoMode; numberedSections: S; photoAppendix: AppendixPhoto[] } {
    const photoMode: PhotoMode = derivePhotoMode({
        reportTier: inspection.reportTier ?? null,
        override: inspection.reportPhotoMode ?? null,
    });
    const photoNumbering = assignPhotoNumbers(sections as Parameters<typeof assignPhotoNumbers>[0]);
    // assignPhotoNumbers's declared return type is the generic SectionLike[]
    // shape it walks; at runtime each section/item is a shallow copy that
    // keeps every original field (defectCount, rating, ratingColor, ...)
    // plus `photoNo` stamped onto photo/defectPhoto entries. Cast back to
    // the specific literal type of `sections` so downstream consumers of
    // getReportData's inferred return type (report-delivery route,
    // inspection-analytics.service) keep their existing field access.
    const numberedSections = photoNumbering.sections as S;
    const photoAppendix: AppendixPhoto[] = photoNumbering.appendix;
    return { photoMode, numberedSections, photoAppendix };
}
