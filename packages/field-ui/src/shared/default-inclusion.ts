/**
 * When a template's canned comment is included without the inspector
 * touching it — the one rule every reader shares.
 *
 * A canned entry the author marked `default` is included unconditionally
 * unless the author also chose `defaultWhen: 'when-satisfactory'`, in
 * which case it is included only while the item's rating is a good level
 * (severity `good`, not a defect level). An absent scope means `always`,
 * so every template and inspection snapshot written before the scope
 * existed keeps its exact previous meaning.
 *
 * An explicit per-inspection choice always wins over the default, in both
 * directions: an entry the inspector switched off is never revived by a
 * later good rating, and one they switched on stays on whatever the
 * rating becomes. Callers pass that choice as `explicit` — `undefined`
 * means nobody touched the entry on this inspection.
 *
 * The editor, the read-only view, the summary check, the report
 * projection, publish readiness, defect analytics and the statutory-form
 * composer all resolve inclusion through here, so a comment cannot be in
 * the report but out of the editor (or the reverse).
 */
import { findRatingLevel, matchKeywordSeverity, type EditorRatingLevel } from './rating-levels';


/**
 * When a `default` canned entry is included untouched: `always` (the
 * absent-key meaning, and every older template) or `when-satisfactory`
 * — only while the item is rated a good level. The template key is
 * `defaultWhen`, not `defaultScope`: that name belonged to a retired
 * section setting the ingress strip list still removes from older
 * documents, so reusing it would strip the new field on arrival.
 */
export type DefaultWhen = 'always' | 'when-satisfactory';

/** The default-inclusion fields a canned entry carries. */
export interface DefaultInclusionEntry {
    default?: boolean;
    defaultWhen?: DefaultWhen | string;
}

/**
 * Is this stored rating a good rating for the item? A resolved level
 * counts when its severity is `good` and it is not marked defect; an
 * orphan value (no level matches — a legacy word) counts when it hits
 * the good keyword group, mirroring how an orphan defect word counts
 * for the summary check. Unrated, Monitor, Defect, Not Inspected and
 * Not Present are all not good.
 */
export function ratingIsGood(
    levels: readonly EditorRatingLevel[],
    rating: string | null | undefined,
): boolean {
    if (!rating) return false;
    const level = findRatingLevel(levels, rating);
    if (level) return level.severity === 'good' && level.isDefect !== true;
    // A negated good word is not good: "Unsatisfactory" contains the
    // satisfactory keyword as a substring and would otherwise pass.
    if (/\b(?:un|non|not|no)[-\s]?(?:satisfactory|serviceable|acceptable|good|ok|pass)\b/i.test(rating)) return false;
    return matchKeywordSeverity(rating) === 'good';
}

/** Included by the template default alone, given whether the rating is good. */
export function isIncludedByDefault(entry: DefaultInclusionEntry, ratingGood: boolean): boolean {
    if (entry.default !== true) return false;
    return entry.defaultWhen !== 'when-satisfactory' || ratingGood;
}

/**
 * The effective inclusion of one canned entry: the inspector's explicit
 * choice when there is one, otherwise the template default under the
 * item's current rating.
 */
export function resolveCannedIncluded(
    entry: DefaultInclusionEntry,
    explicit: boolean | undefined,
    ratingGood: boolean,
): boolean {
    return explicit !== undefined ? explicit : isIncludedByDefault(entry, ratingGood);
}
