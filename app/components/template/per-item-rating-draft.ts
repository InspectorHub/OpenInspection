// Per-item rating editor — draft state (rating-model scheme v11.6, §8).
//
// The editor opens pre-filled with the template standard's labels; the owner
// edits, never types from an empty table. All derived values — the button
// preview and the abbreviation inputs' initial values — come from
// `resolveItemLevels`, the single source of truth shared with the field and
// the report. Nothing here re-implements keyword, abbreviation or order
// logic; this module only holds the draft and turns it into a save payload.
//
// NO React. Pure functions, so the component test can pin the draft rules
// without rendering.
import {
  defaultAbbreviation,
  fallbackAbbreviation,
  findOrderDeviation,
  isNegatedGoodWord,
  matchKeywordSeverity,
  orderLevelsGoodToBad,
  resolveItemLevels,
} from "@core/field-ui/shared/rating-levels";
import type { RatingLevel, TemplateItem } from "~/components/template/types";

/** §8 — a custom word list holds at most 9 words (hotkeys 1–9). */
export const MAX_CUSTOM_WORDS = 9;

export interface DraftWord {
  /** Stable local key: a rename must not lose the row's defect / abbreviation decisions. */
  key: number;
  label: string;
  /** The abbreviation as typed by the owner (or the derived value at seed). */
  abbr: string;
  /** True once the owner typed the abbreviation by hand; otherwise the input
   *  shows the derived value and follows a rename. */
  abbrEdited: boolean;
  defect: boolean;
  /** True once the owner toggled the defect checkbox by hand; otherwise a
   *  rename re-runs the §8 pre-check. A word stored in defectOptions or
   *  nonDefectOptions counts as touched — both are owner decisions; a check
   *  inferred from the classification is not, so renaming that word
   *  re-runs the pre-check. */
  defectTouched: boolean;
}

export interface PerItemRatingDraft {
  words: DraftWord[];
  /** Seeded from the item's `orderDeviationConfirmed`; cleared by any draft
   *  change that can move the resolved order, so a changed order warns again. */
  orderConfirmed: boolean;
}

type RatingCustom = NonNullable<TemplateItem["ratingCustom"]>;

/** §8 defect pre-check: same label as a system defect level, else the
 *  keyword table's defect group (case-insensitive, whole-word matching with
 *  the documented `pass`/`ok` exceptions — all inside `matchKeywordSeverity`). */
export function suggestDefect(word: string, standardLevels: readonly RatingLevel[]): boolean {
  const w = word.trim().toLowerCase();
  if (!w) return false;
  const same = standardLevels.find(
    (l) => l.label.toLowerCase() === w || l.id.toLowerCase() === w,
  );
  if (same) return same.isDefect === true || same.severity === "significant";
  // A negated good word ("Unsatisfactory") resolves as a defect level, so
  // the pre-check must agree with the level the preview shows.
  return isNegatedGoodWord(word) || matchKeywordSeverity(word) === "significant";
}

/** The abbreviation `resolveItemLevels` derives for one word (same-label
 *  inheritance, else the first-3-letters default) — the value the editor
 *  shows until the owner types their own. */
function derivedAbbreviation(
  word: string,
  standardLevels: readonly RatingLevel[],
  defect: boolean,
): string {
  const resolved = resolveItemLevels(standardLevels, {
    ratingOptions: [word],
    ratingCustom: { defectOptions: defect ? [word] : [] },
  });
  return resolved[0]?.abbreviation ?? defaultAbbreviation(word);
}

/** The abbreviation the row's input shows: the owner's typed value once
 *  edited, the derived value otherwise. */
export function effectiveAbbreviation(
  row: DraftWord,
  standardLevels: readonly RatingLevel[],
): string {
  return row.abbrEdited ? row.abbr : derivedAbbreviation(row.label, standardLevels, row.defect);
}

/** The marker the draft stands for, as `resolveItemLevels` reads it. Only
 *  deviations from the derived default are stored, so inheritance stays
 *  live when the standard changes. */
function draftMarker(
  draft: PerItemRatingDraft,
  standardLevels: readonly RatingLevel[],
): RatingCustom {
  const marker: RatingCustom = {};
  const defectOptions = draft.words.filter((w) => w.defect).map((w) => w.label);
  if (defectOptions.length) marker.defectOptions = defectOptions;
  // An unchecked word that classification would make a defect (same-label
  // defect level, keyword, negated good word) must be recorded, or the
  // resolver derives defect from its label again. An unchecked word that
  // resolves good/marginal/neutral on its own is left unrecorded, so its
  // severity survives.
  const nonDefectOptions = draft.words
    .filter((w) => !w.defect && suggestDefect(w.label, standardLevels))
    .map((w) => w.label);
  if (nonDefectOptions.length) marker.nonDefectOptions = nonDefectOptions;
  const abbreviations: Record<string, string> = {};
  for (const row of draft.words) {
    if (!row.abbrEdited) continue;
    const derived = derivedAbbreviation(row.label, standardLevels, row.defect);
    // Case-insensitive: abbreviations are unique case-insensitively and the
    // input renders uppercase, so "Wat" for a derived "WAT" is no deviation
    // — storing it would freeze a value the standard already derives.
    if (row.abbr.toUpperCase() !== derived.toUpperCase()) abbreviations[row.label] = row.abbr;
  }
  if (Object.keys(abbreviations).length) marker.abbreviations = abbreviations;
  return marker;
}

/** The button preview: the draft's words resolved against the standard. */
export function resolveDraftLevels(
  standardLevels: readonly RatingLevel[],
  draft: PerItemRatingDraft,
) {
  return resolveItemLevels(standardLevels, {
    ratingOptions: draft.words.map((w) => w.label),
    ratingCustom: draftMarker(draft, standardLevels),
  });
}

/** Seed the draft: the standard's labels when the item follows it, the
 *  item's own words when it is already custom. Defect classes come from the
 *  stored marker, or from the §8 pre-check when there is none. */
export function buildDraft(
  item: TemplateItem,
  standardLevels: readonly RatingLevel[],
): PerItemRatingDraft {
  const standardLabels = standardLevels.map((l) => l.label);
  const labels = item.ratingOptions?.length ? item.ratingOptions : standardLabels;
  const custom = item.ratingCustom;
  const defectSet = new Set((custom?.defectOptions ?? []).map((w) => w.trim().toLowerCase()));
  const nonDefectSet = new Set((custom?.nonDefectOptions ?? []).map((w) => w.trim().toLowerCase()));
  // The abbreviation each row opens with comes from `resolveItemLevels` —
  // the stored owner edit where there is one, else the derived default —
  // never a local re-implementation.
  const resolved = resolveItemLevels(standardLevels, item);
  const storedKeys = Object.keys(custom?.abbreviations ?? {});
  const words: DraftWord[] = labels.map((label, i) => {
    // With a stored marker the checkbox mirrors the resolved level: a word
    // the classification makes a defect ("Unsatisfactory", a keyword defect
    // word) shows checked even when defectOptions never named it, because
    // that is the level saving would produce. An owner-configured same-label
    // level resolves as configured, so its checkbox follows that instead.
    const defect = custom
      ? defectSet.has(label.trim().toLowerCase()) || resolved[i]?.isDefect === true
      : suggestDefect(label, standardLevels);
    const stored = storedKeys.some((k) => k.trim().toLowerCase() === label.trim().toLowerCase());
    return {
      key: i,
      label,
      abbr: resolved[i]?.abbreviation ?? derivedAbbreviation(label, standardLevels, defect),
      abbrEdited: stored,
      defect,
      defectTouched:
        defectSet.has(label.trim().toLowerCase()) ||
        nonDefectSet.has(label.trim().toLowerCase()),
    };
  });
  return { words, orderConfirmed: custom?.orderDeviationConfirmed === true };
}

export type DraftError =
  | { code: "empty-word" }
  | { code: "duplicate-word"; word: string }
  | { code: "missing-abbr" }
  | { code: "duplicate-abbr"; abbr: string }
  | { code: "max-words" };

/** Save-time validation (§8): every word labelled, every abbreviation
 *  present and unique within the standard, at most 9 words. */
export function validateDraft(
  draft: PerItemRatingDraft,
  standardLevels: readonly RatingLevel[],
): DraftError | null {
  if (draft.words.length > MAX_CUSTOM_WORDS) return { code: "max-words" };
  const seenWords = new Set<string>();
  for (const row of draft.words) {
    const label = row.label.trim();
    if (!label) return { code: "empty-word" };
    const key = label.toLowerCase();
    if (seenWords.has(key)) return { code: "duplicate-word", word: label };
    seenWords.add(key);
  }
  const seenAbbr = new Set<string>();
  for (const row of draft.words) {
    const abbr = effectiveAbbreviation(row, standardLevels).trim();
    if (!abbr) return { code: "missing-abbr" };
    const key = abbr.toUpperCase();
    if (seenAbbr.has(key)) return { code: "duplicate-abbr", abbr };
    seenAbbr.add(key);
  }
  return null;
}

/** §8 (v11.6) abbreviation rules, on blur — the same shape as
 *  `RatingSystemEditor.fixAbbrConflict`: normalize to uppercase, then a
 *  duplicate is replaced by the label's first 3 letters (spaces removed);
 *  if that still conflicts, the value stays and save-time validation blocks
 *  the save for a manual fix. */
export function fixAbbreviationConflict(
  draft: PerItemRatingDraft,
  key: number,
  standardLevels: readonly RatingLevel[],
): PerItemRatingDraft {
  const idx = draft.words.findIndex((w) => w.key === key);
  if (idx < 0) return draft;
  const words = draft.words.map((w) => ({ ...w }));
  const cur = words[idx]!;
  const abbr = cur.abbr.trim().toUpperCase();
  if (!abbr) return draft;
  // Only normalize; the caller only invokes this for a row the owner typed
  // in, so `abbrEdited` is already true and stays untouched here.
  cur.abbr = abbr;
  const duplicate = words.some(
    (w, j) => j !== idx && effectiveAbbreviation(w, standardLevels).trim().toUpperCase() === abbr,
  );
  if (duplicate) {
    const fallback = fallbackAbbreviation(cur.label);
    const derived = derivedAbbreviation(cur.label, standardLevels, cur.defect);
    if (fallback && fallback.toUpperCase() === derived.toUpperCase()) {
      // The fallback IS the derived default (up to case): drop the edit
      // entirely instead of storing a case-only "deviation".
      cur.abbr = derived;
      cur.abbrEdited = false;
    } else if (
      fallback &&
      fallback.toUpperCase() !== abbr &&
      !words.some(
        (w, j) => j !== idx && effectiveAbbreviation(w, standardLevels).trim().toUpperCase() === fallback.toUpperCase(),
      )
    ) {
      cur.abbr = fallback;
    }
  }
  return { ...draft, words };
}

/** [Fix order]: reorder the severity-bearing words good → bad, leaving
 *  severity-less words where they are (see `orderLevelsGoodToBad`). */
export function applyFixOrder(
  draft: PerItemRatingDraft,
  standardLevels: readonly RatingLevel[],
): PerItemRatingDraft {
  const resolved = resolveDraftLevels(standardLevels, draft);
  const fixed = orderLevelsGoodToBad(resolved);
  const byLabel = new Map(draft.words.map((w) => [w.label, w]));
  const words = fixed.map((l) => byLabel.get(l.label ?? l.id)!).filter(Boolean);
  if (words.length !== draft.words.length) return draft;
  return { ...draft, words };
}

/** The save payload (§9): marked items keep their words verbatim. The
 *  `orderDeviationConfirmed` flag is stored only while the saved order
 *  actually deviates; `pendingDefectReview` entries for words the owner
 *  just reviewed in the editor (checked or unchecked — a decision was made)
 *  are cleared, and the key drops when the array empties. */
export function computeSavePayload(
  item: TemplateItem,
  draft: PerItemRatingDraft,
  standardLevels: readonly RatingLevel[],
): { ratingOptions: string[]; ratingCustom: RatingCustom } {
  const ratingOptions = draft.words.map((w) => w.label.trim());
  const marker = draftMarker(draft, standardLevels);
  const ratingCustom: RatingCustom = { ...marker };
  const deviates = !findOrderDeviation(resolveDraftLevels(standardLevels, draft)).ok;
  if (deviates && draft.orderConfirmed) ratingCustom.orderDeviationConfirmed = true;
  const reviewed = new Set(ratingOptions.map((w) => w.toLowerCase()));
  const pending = (item.ratingCustom?.pendingDefectReview ?? []).filter(
    (w) => !reviewed.has(w.trim().toLowerCase()),
  );
  if (pending.length) ratingCustom.pendingDefectReview = pending;
  return { ratingOptions, ratingCustom };
}
