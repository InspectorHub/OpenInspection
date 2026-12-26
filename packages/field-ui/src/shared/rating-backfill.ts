/**
 * Rating-model scheme v11.6 (§9) — one-time backfill, the only place where
 * follow-vs-custom may be inferred.
 *
 * A template editor first load, a bulk apply and a library-guardrail
 * one-click backfill all run this same pure function (in memory for the
 * editor, written to disk by the other two paths). It is idempotent: items
 * that already carry a `ratingCustom` marker are never recomputed, so a word
 * the owner unchecked in the custom-items list is never re-guessed — the
 * uncheck itself is recorded in `nonDefectOptions`, which the resolver
 * honours over same-label inheritance and keyword derivation.
 *
 * Rules:
 * - Only rich items with words that differ from the standard's labels
 *   (ordered, case-insensitive) get a marker. An item whose words match the
 *   standard keeps following it — nothing is written.
 * - `defectOptions` is prefilled by label match (a word equal to a system
 *   defect level's label — certain, not guessed) plus keyword suggestion
 *   (a word with no same-label level that hits the §8 defect group —
 *   guessed, recorded in `pendingDefectReview` for per-word review).
 * - Order deviation is computed from the item's resolved levels with the
 *   §8 monotonic check (severity-bearing levels only). It is derived, not
 *   stored; the owner confirms it per item with
 *   `ratingCustom.orderDeviationConfirmed`.
 * - The template-level `ratingBackfillPendingConfirm` flag is set while any
 *   guessed word is unreviewed or any order deviation is unhandled, and
 *   clears only when both are resolved (`computePendingConfirm`).
 */

import type { RatingCustom } from './template-schema';
import {
  findOrderDeviation,
  isNegatedGoodWord,
  matchKeywordSeverity,
  resolveItemLevels,
  type EditorRatingLevel,
} from './rating-levels';

/**
 * The minimal shape the backfill reads. The web app carries its own
 * parallel `TemplateSection`/`TemplateItem` types (`type: string`, nullable
 * `disclaimerText`) that are not assignable to field-ui's schema types, so
 * the helpers take this structural shape instead of either concrete type —
 * the same pattern as `resolveItemLevels`' `ItemRatingWords`. Both the
 * field-ui and the app section types satisfy it, and the functions are
 * generic over the concrete section type so the markers land on the
 * caller's own objects (spreads preserve every other key).
 */
interface BackfillItem {
  id: string;
  type: string;
  ratingOptions?: readonly string[];
  ratingCustom?: RatingCustom;
}

export interface BackfillSection {
  items: readonly BackfillItem[];
}

interface BackfillCounts {
  /** Items newly marked custom by this backfill. */
  custom: number;
  /** Guessed defect words awaiting per-word review. */
  guessed: number;
  /** Newly marked items whose word order deviates from good-to-bad. */
  orderDeviating: number;
}

export interface BackfillResult<T extends BackfillSection = BackfillSection> {
  /** Sections with `ratingCustom` markers applied where needed. */
  sections: T[];
  counts: BackfillCounts;
  /** True while unreviewed guessed words or unhandled order deviations remain. */
  pendingConfirm: boolean;
  /** Ids of the items this backfill newly marked custom. */
  backfilledItemIds: string[];
}

function wordsMatchStandard(words: readonly string[], standardLabels: readonly string[]): boolean {
  if (words.length !== standardLabels.length) return false;
  return words.every((w, i) => w.trim().toLowerCase() === (standardLabels[i] ?? '').trim().toLowerCase());
}

function isSystemDefect(level: EditorRatingLevel | undefined): boolean {
  return level !== undefined && (level.isDefect === true || level.severity === 'significant');
}

function findSameLabelLevel(
  levels: readonly EditorRatingLevel[],
  word: string,
): EditorRatingLevel | undefined {
  const w = word.trim().toLowerCase();
  if (!w) return undefined;
  return levels.find((l) => l.label?.toLowerCase() === w || l.id.toLowerCase() === w);
}

function itemOrderDeviates(
  item: BackfillItem,
  standardLevels: readonly EditorRatingLevel[],
): boolean {
  const resolved = resolveItemLevels(standardLevels, {
    ratingOptions: item.ratingOptions,
    ratingCustom: item.ratingCustom,
  });
  return !findOrderDeviation(resolved).ok;
}

export function computeTemplateBackfill<T extends BackfillSection>(
  sections: readonly T[],
  standardLevels: readonly EditorRatingLevel[],
): BackfillResult<T> {
  const standardLabels = standardLevels.map((l) => l.label ?? l.id);
  const counts: BackfillCounts = { custom: 0, guessed: 0, orderDeviating: 0 };
  const backfilledItemIds: string[] = [];
  let pendingConfirm = false;

  const nextSections = sections.map((section) => ({
    ...section,
    items: section.items.map((item) => {
      if (item.type !== 'rich' || item.ratingCustom) return item;
      const words = item.ratingOptions ?? [];
      if (words.length === 0) return item;
      if (wordsMatchStandard(words, standardLabels)) return item;

      const defectOptions: string[] = [];
      const pending: string[] = [];
      for (const word of words) {
        const same = findSameLabelLevel(standardLevels, word);
        if (isSystemDefect(same)) {
          defectOptions.push(word);
        } else if (!same && (isNegatedGoodWord(word) || matchKeywordSeverity(word) === 'significant')) {
          defectOptions.push(word);
          pending.push(word);
        }
      }
      const ratingCustom: RatingCustom = {};
      if (defectOptions.length > 0) ratingCustom.defectOptions = defectOptions;
      if (pending.length > 0) ratingCustom.pendingDefectReview = pending;
      const marked = { ...item, ratingCustom };
      counts.custom += 1;
      counts.guessed += pending.length;
      backfilledItemIds.push(item.id);
      if (itemOrderDeviates(marked, standardLevels)) counts.orderDeviating += 1;
      return marked;
    }),
  }));

  // Order deviations on already-custom items also block clearing until the
  // owner handles or confirms them.
  for (const section of nextSections) {
    for (const item of section.items) {
      if (item.type !== 'rich') continue;
      if (item.ratingCustom?.pendingDefectReview?.length) pendingConfirm = true;
      if (
        item.ratingCustom &&
        !item.ratingCustom.orderDeviationConfirmed &&
        itemOrderDeviates(item, standardLevels)
      ) {
        pendingConfirm = true;
      }
    }
  }
  if (counts.guessed > 0 || counts.orderDeviating > 0) pendingConfirm = true;

  // The map only spreads each section/item and adds `ratingCustom` where it
  // was absent, so the result is the caller's own shape — but TypeScript
  // cannot prove a spread back into the generic `T`, hence the cast.
  return { sections: nextSections as T[], counts, pendingConfirm, backfilledItemIds };
}

/**
 * Whether the template-level `ratingBackfillPendingConfirm` flag should be
 * set for the given sections: any `pendingDefectReview` word outstanding, or
 * any custom item whose order still deviates without an explicit
 * `orderDeviationConfirmed`. Follow items are excluded — their order is the
 * standard's, and a deviating standard is confirmed on the standard object
 * itself (`ratingSystem.orderDeviationConfirmed`), not per item.
 */
export function computePendingConfirm(
  sections: readonly BackfillSection[],
  standardLevels: readonly EditorRatingLevel[],
): boolean {
  for (const section of sections) {
    for (const item of section.items) {
      if (item.type !== 'rich' || !item.ratingCustom) continue;
      if (item.ratingCustom.pendingDefectReview?.length) return true;
      if (
        !item.ratingCustom.orderDeviationConfirmed &&
        itemOrderDeviates(item, standardLevels)
      ) {
        return true;
      }
    }
  }
  return false;
}
