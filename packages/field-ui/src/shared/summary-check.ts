/**
 * Rating-model scheme v11.6, §4 — the summary check, derived once.
 *
 * The header count, the editor publish checklist, the Hub publish
 * checklist and the App checklist all read this one derivation, so the
 * numbers cannot disagree: the top bar says 3, the publish list shows 3.
 *
 * The rule, written once: an item is pending when its rating is a defect
 * level (including a `defectOptions` word and a keyword-defect orphan value)
 * AND it has no included defect whose category drives the summary. An item
 * with a defect comment whose category does NOT drive the summary (or that
 * was excluded) is a `category` row — a subset of pending, with its own
 * ignore. An item with no defect comment at all is a `no-comment` row.
 *
 * Ignores (three fields, never mixed):
 * - `defectPromptDismissed` — the Defect prompt was ignored;
 * - `categoryCheckDismissed` — a [Check category] row was ignored;
 * - `monitorPauseDismissed` — a Monitor rating was told not to pause.
 * An ignored item leaves the pending list and enters the ignored list. A
 * monitor ignore only counts while the item is currently rated a
 * marginal/pausing non-defect level: on a defect-rated item the monitor
 * ignore is dormant (it does not suppress the defect prompt), so the item
 * stays pending and is not double-counted in M.
 *
 * Category lookup mirrors the report side: a defect's stored `category`
 * may be a category id or a legacy seed name, and an unknown category
 * drives the summary (the server's `defectDrivesSummary` default).
 */
import {
    findRatingLevel,
    isMonitorLevel,
    orphanIsDefect,
    ratingIsDefect,
    resolveItemLevels,
    type EditorRatingLevel,
} from './rating-levels';
import type { RatingCustom } from './template-schema';
import { ratingIsGood, resolveCannedIncluded, type DefaultWhen } from './default-inclusion';

type SummaryCheckRowKind = 'no-comment' | 'category' | 'monitor';

export interface SummaryCheckRow {
    itemId: string;
    sectionId: string;
    label: string;
    kind: SummaryCheckRowKind;
    /** On a `category` row: the non-driving category name (empty when unknown). */
    categoryName?: string;
    /** On a `category` row: the comment exists but was excluded from the summary. */
    excluded?: boolean;
}

export interface SummaryCheckResult {
    pending: SummaryCheckRow[];
    ignored: SummaryCheckRow[];
    /** pending.length — "N to fix". */
    pendingCount: number;
    /** ignored.length — "M ignored". */
    ignoredCount: number;
}

export interface SummaryCheckItem {
    id: string;
    sectionId: string;
    label: string;
    ratingOptions?: readonly string[];
    ratingCustom?: RatingCustom;
    tabs?: {
        defects?: Array<{ id: string; category?: string; default?: boolean; defaultWhen?: DefaultWhen }>;
    };
}

export interface SummaryCheckCategory {
    id: string;
    name: string;
    drivesSummary?: boolean;
}

type Result = Record<string, unknown>;

function asRecord(value: unknown): Record<string, unknown> | undefined {
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : undefined;
}

function categoryDrivesSummary(
    category: string | undefined,
    categories: readonly SummaryCheckCategory[],
): boolean {
    if (!category) return true;
    const row = categories.find((c) => c.id === category || c.name === category);
    return row ? (row.drivesSummary ?? true) : true;
}

/**
 * Defect comments on one item, canned and custom alike: canned defects
 * (result state wins over the template default) plus field-authored custom
 * defects (included unless explicitly excluded). Each entry keeps its
 * included flag — an excluded comment still counts as "a comment exists"
 * for the `category` row, it just does not drive the summary.
 */
function defectComments(
    item: SummaryCheckItem,
    result: Result | undefined,
    levels: readonly EditorRatingLevel[],
    ratingOverride?: string | null,
): Array<{ category: string; included: boolean }> {
    const out: Array<{ category: string; included: boolean }> = [];
    const templateDefects = item.tabs?.defects ?? [];
    const stateRows = asRecord(result?.tabs)?.defects;
    const stateMap = new Map<string, { included: boolean; category?: string }>();
    if (Array.isArray(stateRows)) {
        for (const row of stateRows) {
            const r = asRecord(row);
            if (r && typeof r.cannedId === 'string' && typeof r.included === 'boolean') {
                stateMap.set(r.cannedId, {
                    included: r.included,
                    // #488 — the per-defect category override, stored on the
                    // state row; the template's category is only the fallback.
                    // exactOptionalPropertyTypes: omit the key when unset
                    // instead of storing an explicit undefined.
                    ...(typeof r.category === 'string' ? { category: r.category } : {}),
                });
            }
        }
    }
    for (const entry of templateDefects) {
        // A template entry only becomes a comment on this inspection when
        // it is included (by default or by state) or explicitly excluded
        // by state. A never-touched default-off entry is not a comment
        // the inspector wrote — the item has no defect comment at all.
        if (stateMap.has(entry.id)) {
            const st = stateMap.get(entry.id)!;
            out.push({ category: st.category ?? entry.category ?? '', included: st.included });
        } else if (resolveCannedIncluded(entry, undefined, ratingIsGood(levels, ratingOverride !== undefined ? ratingOverride : (typeof result?.rating === 'string' ? result.rating : null)))) {
            out.push({ category: entry.category ?? '', included: true });
        }
    }
    const custom = asRecord(result?.customComments)?.defects;
    if (Array.isArray(custom)) {
        for (const row of custom) {
            const d = asRecord(row);
            if (!d) continue;
            out.push({ category: typeof d.category === 'string' ? d.category : '', included: d.included !== false });
        }
    }
    return out;
}

export interface ItemSummaryAssessment {
    /** The stored rating is a defect rating for this item (§2, incl. orphans). */
    isDefectRated: boolean;
    /** An included defect whose category drives the summary exists. */
    hasDrivingDefect: boolean;
    /** Any defect comment exists (included non-driving, or excluded). */
    hasAnyDefect: boolean;
    /** First non-driving/excluded comment's category, if any. */
    categoryName?: string;
    /** The first relevant comment was excluded from the summary. */
    excluded?: boolean;
    /** The stored rating is a marginal/pausing non-defect level (Monitor). */
    isMonitorRated: boolean;
    defectIgnored: boolean;
    categoryIgnored: boolean;
    monitorIgnored: boolean;
}

/**
 * The per-item half of the §4 derivation. The header count, the checklists
 * and the inline Defect prompt all read this one assessment, so an item
 * cannot be pending in one place and fine in another.
 */export function assessItemSummary(
    item: SummaryCheckItem,
    result: Result | undefined,
    levels: readonly EditorRatingLevel[],
    categories: readonly SummaryCheckCategory[],
): ItemSummaryAssessment {
    const rating = typeof result?.rating === 'string' ? (result.rating as string) : null;
    const isDefectRated = rating ? ratingIsDefect(levels, rating) : false;
    const comments = defectComments(item, result, levels);
    const driving = comments.filter((c) => c.included && categoryDrivesSummary(c.category, categories));
    const first: { category: string; included: boolean } | undefined =
        comments.length === 0
            ? undefined
            : (comments.find((c) => c.included && !categoryDrivesSummary(c.category, categories))
                ?? comments[0]);
    let isMonitorRated = false;
    if (rating && !isDefectRated) {
        isMonitorRated = isMonitorLevel(findRatingLevel(levels, rating));
    }
    return {
        isDefectRated,
        hasDrivingDefect: driving.length > 0,
        hasAnyDefect: comments.length > 0,
        ...(first ? { categoryName: first.category } : {}),
        ...(first && first.included === false ? { excluded: true } : {}),
        isMonitorRated,
        defectIgnored: result?.defectPromptDismissed === true,
        categoryIgnored: result?.categoryCheckDismissed === true,
        monitorIgnored: result?.monitorPauseDismissed === true,
    };
}

export function computeSummaryCheck(opts: {
    items: readonly SummaryCheckItem[];
    standardLevels: readonly EditorRatingLevel[];
    getResult: (itemId: string, sectionId?: string) => Result | undefined;
    categories: readonly SummaryCheckCategory[];
}): SummaryCheckResult {
    const pending: SummaryCheckRow[] = [];
    const ignored: SummaryCheckRow[] = [];
    for (const item of opts.items) {
        const result = opts.getResult(item.id, item.sectionId);
        const levels = resolveItemLevels(opts.standardLevels, item);
        const a = assessItemSummary(item, result, levels, opts.categories);
        if (a.isDefectRated) {
            if (a.hasDrivingDefect) continue;
            if (a.hasAnyDefect) {
                const row: SummaryCheckRow = {
                    itemId: item.id,
                    sectionId: item.sectionId,
                    label: item.label,
                    kind: 'category',
                    ...(a.categoryName !== undefined ? { categoryName: a.categoryName } : {}),
                    ...(a.excluded ? { excluded: true } : {}),
                };
                if (a.categoryIgnored) {
                    ignored.push(row);
                } else {
                    pending.push(row);
                }
            } else {
                const row: SummaryCheckRow = {
                    itemId: item.id,
                    sectionId: item.sectionId,
                    label: item.label,
                    kind: 'no-comment',
                };
                if (a.defectIgnored) {
                    ignored.push(row);
                } else {
                    pending.push(row);
                }
            }
            continue;
        }
        // Not defect-rated: only a live Monitor ignore counts (a dormant
        // monitor ignore on a defect-rated item is handled above).
        if (a.isMonitorRated && a.monitorIgnored) {
            ignored.push({
                itemId: item.id,
                sectionId: item.sectionId,
                label: item.label,
                kind: 'monitor',
            });
        }
    }
    return { pending, ignored, pendingCount: pending.length, ignoredCount: ignored.length };
}

/**
 * §2 orphan values: stored ratings that match no level of the item's own
 * levels. Used for the on-open notice ("{count} rated items use values
 * outside this template's rating levels — kept as-is." + [View first] to
 * the first orphan item) — normal editor only, live-updated within a
 * session, gone once the count hits zero.
 */
export function findOrphanItems(opts: {
    items: readonly SummaryCheckItem[];
    standardLevels: readonly EditorRatingLevel[];
    getResult: (itemId: string, sectionId?: string) => Result | undefined;
}): Array<{ itemId: string; sectionId: string; label: string; rating: string; isDefect: boolean }> {
    const out: Array<{ itemId: string; sectionId: string; label: string; rating: string; isDefect: boolean }> = [];
    for (const item of opts.items) {
        const result = opts.getResult(item.id, item.sectionId);
        const rating = typeof result?.rating === 'string' ? (result.rating as string) : null;
        if (!rating) continue;
        const levels = resolveItemLevels(opts.standardLevels, item);
        if (findRatingLevel(levels, rating)) continue;
        out.push({ itemId: item.id, sectionId: item.sectionId, label: item.label, rating, isDefect: orphanIsDefect(rating) });
    }
    return out;
}

/**
 * §3 leave-defect prompt — does the item have an included defect comment
 * (canned or custom) whose category drives the summary? The trigger is
 * "rated defect, now rated something else, and a defect comment is still
 * included": the comment will still reach the summary, so the inspector is
 * asked on the spot. A comment whose category does NOT drive the summary
 * (e.g. `recommendation`) never reaches it, so it triggers no prompt —
 * there is nothing to keep or exclude, and claiming otherwise would be
 * false (the prompt copy says the note "will still go into the report
 * summary"). An unknown category drives the summary, mirroring the
 * report side and `categoryDrivesSummary` above.
 */
export function hasIncludedDrivingDefectComment(
    item: SummaryCheckItem,
    result: Result | undefined,
    categories: readonly SummaryCheckCategory[],
    levels: readonly EditorRatingLevel[] = [],
    ratingOverride?: string | null,
): boolean {
    return defectComments(item, result, levels, ratingOverride).some(
        (c) => c.included && categoryDrivesSummary(c.category, categories),
    );
}

/**
 * §3 [Exclude from summary] — the included defect comments to switch off: canned
 * defects by entry id, custom defects by their own id.
 */
export function includedDefectRefs(
    item: SummaryCheckItem,
    result: Result | undefined,
    levels: readonly EditorRatingLevel[] = [],
    ratingOverride?: string | null,
): Array<{ kind: 'canned' | 'custom'; id: string }> {
    const out: Array<{ kind: 'canned' | 'custom'; id: string }> = [];
    const templateDefects = item.tabs?.defects ?? [];
    const stateRows = asRecord(result?.tabs)?.defects;
    const stateMap = new Map<string, boolean>();
    if (Array.isArray(stateRows)) {
        for (const row of stateRows) {
            const r = asRecord(row);
            if (r && typeof r.cannedId === 'string' && typeof r.included === 'boolean') {
                stateMap.set(r.cannedId, r.included);
            }
        }
    }
    for (const entry of templateDefects) {
        const included = resolveCannedIncluded(entry, stateMap.has(entry.id) ? stateMap.get(entry.id)! : undefined, ratingIsGood(levels, ratingOverride !== undefined ? ratingOverride : typeof result?.rating === 'string' ? result.rating : null));
        if (included) out.push({ kind: 'canned', id: entry.id });
    }
    const custom = asRecord(result?.customComments)?.defects;
    if (Array.isArray(custom)) {
        for (const row of custom) {
            const d = asRecord(row);
            if (!d || typeof d.id !== 'string') continue;
            if (d.included === false) continue;
            out.push({ kind: 'custom', id: d.id });
        }
    }
    return out;
}
