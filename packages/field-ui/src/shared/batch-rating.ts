/**
 * Rating-model scheme v11.6, §2 — batch rating intersection.
 *
 * Batch rating only shows the levels the selected items share. Levels are
 * intersected by label (case-insensitive); defect-ness is per item, so one
 * item's `Monitor` can count as defect (via its `defectOptions`) while
 * another item's same label follows the system as non-defect. The button's
 * severity takes the most severe among the selected items (defect wins).
 */
import {
    ratingIsDefect,
    resolveItemLevels,
    type EditorRatingLevel,
    type ItemRatingWords,
} from './rating-levels';

export interface BatchRatingLevel {
    /** The value written to every selected item — the shared word itself. */
    id: string;
    label: string;
    severity?: string;
    isDefect?: boolean;
    /** How many of the selected items count this level as defect. */
    defectCount: number;
}

export interface BatchRatingIntersection {
    /** Shared levels, in the first selected item's order. Empty when the
     *  selected items share no rating option at all. */
    levels: BatchRatingLevel[];
    /** True when the intersection is smaller than the union of the selected
     *  items' levels — the bar must say so, or the missing buttons look like
     *  a bug. False when every selected item offers the same levels. */
    sharedOnly: boolean;
}

const SEVERITY_RANK: Record<string, number> = { good: 0, marginal: 1, significant: 2 };

function labelKey(label: string): string {
    return label.trim().toLowerCase();
}

/**
 * Intersect the selected items' per-item resolved levels. With no items
 * selected there is nothing to intersect, so the result is empty.
 */
export function computeBatchLevels(
    standardLevels: readonly EditorRatingLevel[],
    items: readonly ItemRatingWords[],
): BatchRatingIntersection {
    if (items.length === 0) return { levels: [], sharedOnly: false };
    const resolved = items.map((item) => resolveItemLevels(standardLevels, item));
    const union = new Set<string>();
    for (const levels of resolved) {
        for (const l of levels) union.add(labelKey(l.label ?? l.id));
    }
    const first = resolved[0];
    const levels: BatchRatingLevel[] = [];
    for (const level of first) {
        const key = labelKey(level.label ?? level.id);
        if (!resolved.every((ls) => ls.some((l) => labelKey(l.label ?? l.id) === key))) continue;
        let defectCount = 0;
        let worstRank = -1;
        let worstSeverity: string | undefined;
        let isDefect = false;
        for (const ls of resolved) {
            const match = ls.find((l) => labelKey(l.label ?? l.id) === key)!;
            if (ratingIsDefect(ls, match.id)) defectCount++;
            const rank = match.severity !== undefined ? (SEVERITY_RANK[match.severity] ?? -1) : -1;
            if (rank > worstRank) {
                worstRank = rank;
                worstSeverity = match.severity;
            }
            if (match.isDefect === true || match.severity === 'significant') isDefect = true;
        }
        levels.push({
            id: level.id,
            label: level.label ?? level.id,
            ...(worstSeverity !== undefined ? { severity: worstSeverity } : {}),
            isDefect,
            defectCount,
        });
    }
    return { levels, sharedOnly: levels.length < union.size };
}
