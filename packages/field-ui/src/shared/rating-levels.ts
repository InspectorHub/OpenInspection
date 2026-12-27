/**
 * B-18 — rating-level lookup + auto-advance policy. The editor stores
 * whatever the rating buttons emit; historically the desktop panel hardcoded
 * 'SAT'/'MON'/'DEF' while levels carry ids like 'Defect', so id lookup never
 * matched and the seeds' `pausesAdvance` intent was dead. `findRatingLevel`
 * tolerates id / abbreviation / label, case-insensitive, plus prefix matches
 * so legacy stored abbreviations keep resolving. `ratingAdvanceDecision`
 * centralises when rating moves to the next item: pausing levels never
 * advance, pointer clicks only in 'always' mode — keyboard 1-5 is the
 * speed-scan path, mouse/touch the deliberate-editing path.
 */

import type { RatingCustom } from './template-schema';

export interface EditorRatingLevel {
  id: string;
  label?: string;
  name?: string;
  abbreviation?: string;
  color?: string;
  severity?: string;
  isDefect?: boolean;
  pausesAdvance?: boolean;
}

export type AutoAdvanceMode = 'always' | 'keyboard' | 'off';

export function findRatingLevel<T extends EditorRatingLevel>(
  levels: readonly T[],
  value: string | null | undefined,
): T | undefined {
  if (!value) return undefined;
  const v = value.trim().toLowerCase();
  if (!v) return undefined;

  const fields = (l: T) => [l.id, l.abbreviation, l.label, l.name];

  // Exact (case-insensitive) match on id, abbreviation, label or name.
  for (const l of levels) {
    if (fields(l).some((f) => typeof f === 'string' && f.toLowerCase() === v)) return l;
  }
  // Prefix match either way ('DEF' ↔ 'Defect', 'Sat' ↔ 'SAT') — keeps legacy
  // stored abbreviations resolving against full-word levels and vice versa.
  for (const l of levels) {
    if (
      fields(l).some(
        (f) =>
          typeof f === 'string' &&
          f.length >= 2 &&
          v.length >= 2 &&
          (f.toLowerCase().startsWith(v) || v.startsWith(f.toLowerCase())),
      )
    ) {
      return l;
    }
  }
  return undefined;
}

export interface AdvanceDecision {
  advance: boolean;
  focusNotes: boolean;
}

export function ratingAdvanceDecision(opts: {
  source: 'pointer' | 'keyboard';
  level: EditorRatingLevel | undefined;
  mode: AutoAdvanceMode;
  /** Doc-synced: `false` while the collab doc connects — a rating queues
   *  invisibly (#477), so advancing on the timer would move off the item
   *  before the keypress registers. Stay put; defaults to `true`. */
  ready?: boolean;
  /**
   * #493 — the tenant opted into advancing after a TAP rating too
   * (`prefs.autoAdvanceTouch`). Only consulted in 'keyboard' mode: 'always'
   * already advances on pointer, 'off' never advances. Pausing levels
   * (Defect/Monitor) still never advance — a tap that needs a note stays put.
   */
  advanceOnPointer?: boolean;
}): AdvanceDecision {
  // Rating-model scheme v11.6, §3: a pointer tap (touch/mouse) never moves
  // focus — a defect or monitor level only pauses the advance. Only a
  // keyboard rating moves focus (to the defect-comment input for a defect
  // level, to the notes field for Monitor).
  let decision: AdvanceDecision;
  if (opts.level?.pausesAdvance) {
    decision = { advance: false, focusNotes: opts.source === 'keyboard' };
  } else if (opts.mode === 'off') {
    decision = { advance: false, focusNotes: false };
  } else if (opts.mode === 'keyboard') {
    // #493 — a tap advances only when the tenant opted in; otherwise the
    // keyboard stays the speed-scan path and taps stay deliberate.
    decision = { advance: opts.source === 'keyboard' || opts.advanceOnPointer === true, focusNotes: false };
  } else {
    decision = { advance: true, focusNotes: false };
  }
  // Not synced yet: never advance. `focusNotes` is untouched — focusing
  // the notes field is harmless (notes echo optimistically), only the
  // move-off is what would hide the queued rating.
  if (opts.ready === false) return { ...decision, advance: false };
  return decision;
}

/**
 * Rating-model scheme v11.6 (§8) — per-item resolution, keyword rules,
 * order validation, abbreviation rules, import-standard builder.
 *
 * One resolver, used by the editor, the report service and the import
 * pipeline, so a word means the same thing in all three places.
 */

/** Default button colours per severity, matching the report fallback. */
const SEVERITY_COLOR: Record<'good' | 'marginal' | 'significant', string> = { good: '#22c55e', marginal: '#f59e0b', significant: '#f43f5e' };

/** §8 keyword groups. The import mapping and the backfill walk the same table. */
const KEYWORD_GOOD = ['good', 'satisfactory', 'acceptable', 'ok', 'pass'] as const;
const KEYWORD_MARGINAL = ['fair', 'marginal', 'monitor', 'watch'] as const;
const KEYWORD_DEFECT = ['defect', 'repair', 'replace', 'safety', 'hazard', 'poor', 'fail', 'damage'] as const;

export type KeywordSeverity = 'good' | 'marginal' | 'significant';

/** Word-start-only keywords: `pass` must not swallow `Bypass`, `ok` must not match `Smoke` (but `Okay` counts). */
const WORD_START_ONLY = new Set(['pass', 'ok']);

function keywordMatches(keyword: string, label: string): boolean {
  const lower = label.toLowerCase();
  const tokens = lower.split(/[^a-z0-9]+/).filter(Boolean);
  if (WORD_START_ONLY.has(keyword)) {
    return tokens.some((t) => t === keyword || t.startsWith(keyword));
  }
  if (keyword.length >= 4) {
    // Substring match: `repair` hits `Repair`, `safety` hits `Safety Hazard`.
    return lower.includes(keyword);
  }
  return tokens.some((t) => t === keyword || t.startsWith(keyword));
}

/** A negated good word ("Unsatisfactory", "Not satisfactory") contains a good keyword as a substring; the negation means it is never good. */
export function isNegatedGoodWord(label: string): boolean {
  return /\b(?:un|non|not|no)[-\s]?(?:satisfactory|serviceable|acceptable|good|ok|pass)\b/i.test(label);
}

/**
 * Classify a word by the §8 keyword groups (case-insensitive). Defect wins
 * when a word matches two groups (e.g. `Pass/Fail`) — the safe direction for
 * a safety tool. Returns undefined when no group matches.
 */
export function matchKeywordSeverity(label: string): KeywordSeverity | undefined {
  if (!label) return undefined;
  if (KEYWORD_DEFECT.some((k) => keywordMatches(k, label))) return 'significant';
  if (KEYWORD_MARGINAL.some((k) => keywordMatches(k, label))) return 'marginal';
  if (KEYWORD_GOOD.some((k) => keywordMatches(k, label))) return 'good';
  return undefined;
}

/**
 * §2 orphan values: a stored rating that matches no level is a defect iff
 * its label hits the §8 defect keyword group (case-insensitive).
 */
export function orphanIsDefect(value: string): boolean {
  return matchKeywordSeverity(value) === 'significant';
}

/**
 * §8 abbreviation default: one word → its first 3 letters; several words →
 * the initials of up to 3 words. Always upper case (`Inspected` → `INS`,
 * `Safety Hazard` → `SH`).
 */
export function defaultAbbreviation(label: string): string {
  const words = label.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  return words
    .slice(0, 3)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
}

/**
 * §8 abbreviation conflict fallback: the first 3 letters of the label with
 * spaces removed, keeping the label's own case (`Not Inspected` → `Not`,
 * `Safety Hazard` → `Saf`).
 */
export function fallbackAbbreviation(label: string): string {
  return label.replace(/\s+/g, '').slice(0, 3);
}

export interface AbbreviationConflict {
  label: string;
  abbreviation: string;
}

/**
 * Enforce abbreviation uniqueness within one standard (§8, v11.6). A
 * conflicting abbreviation is replaced by the label's first 3 letters
 * (spaces removed); if that still conflicts, the level is reported in
 * `conflicts` for the owner to fix by hand — save-time validation refuses
 * while any conflict remains.
 */
export function resolveAbbreviationConflicts<T extends { label: string; abbreviation?: string }>(
  levels: readonly T[],
): { levels: T[]; conflicts: AbbreviationConflict[] } {
  const seen = new Map<string, number>();
  const out = levels.map((l) => ({ ...l }));
  const conflicts: AbbreviationConflict[] = [];
  for (let i = 0; i < out.length; i++) {
    const abbr = (out[i].abbreviation ?? '').trim();
    if (!abbr) continue;
    const key = abbr.toUpperCase();
    if (!seen.has(key)) {
      seen.set(key, i);
      continue;
    }
    const fb = fallbackAbbreviation(out[i].label);
    if (fb && !seen.has(fb.toUpperCase())) {
      out[i] = { ...out[i], abbreviation: fb };
      seen.set(fb.toUpperCase(), i);
    } else {
      conflicts.push({ label: out[i].label, abbreviation: abbr });
    }
  }
  return { levels: out, conflicts };
}

/**
 * §8 order rule: good → marginal → significant, in that order. Only levels
 * with a severity in that chain take part; levels with no severity (e.g.
 * `Not Inspected`) and `minor` (which has no rank in the chain) may sit
 * anywhere. Returns the ids of the levels that sit out of order.
 */
const SEVERITY_RANK: Record<string, number> = { good: 0, marginal: 1, significant: 2 };

export function findOrderDeviation<T extends EditorRatingLevel>(levels: readonly T[]): {
  ok: boolean;
  deviatingIds: string[];
} {
  let maxRank = -1;
  const deviatingIds: string[] = [];
  for (const l of levels) {
    const rank = l.severity === undefined ? undefined : SEVERITY_RANK[l.severity];
    if (rank === undefined) continue;
    if (rank < maxRank) deviatingIds.push(l.id);
    else maxRank = rank;
  }
  return { ok: deviatingIds.length === 0, deviatingIds };
}

/**
 * §8 — reorder severity-bearing levels into good → marginal → significant,
 * leaving severity-less words exactly where they are (they are exempt from
 * the check, so a fix must not move them). One implementation for the
 * standard editor's [Fix order] and the custom-items list's [Fix order],
 * so the two surfaces can never disagree about what "good to bad" means.
 */
export function orderLevelsGoodToBad<T extends { severity?: string }>(levels: readonly T[]): T[] {
  const rankedSlots: number[] = [];
  levels.forEach((l, i) => {
    if (l.severity !== undefined && l.severity in SEVERITY_RANK) rankedSlots.push(i);
  });
  const sorted = rankedSlots
    .map((i) => levels[i])
    .sort((a, b) => (SEVERITY_RANK[a.severity as string] ?? 0) - (SEVERITY_RANK[b.severity as string] ?? 0));
  const next = [...levels];
  rankedSlots.forEach((slot, k) => { next[slot] = sorted[k]; });
  return next;
}

export interface ItemRatingWords {
  ratingOptions?: readonly string[] | undefined;
  ratingCustom?: RatingCustom | undefined;
}

/**
 * §7 — an item is custom when it carries the marker at all. Backfill writes
 * an empty `{}` marker for words that differ from the standard but name no
 * defect and deviate in no order, so content must not be the test: presence
 * of the key is the override.
 */
export function hasRatingCustom(item: ItemRatingWords): boolean {
  return item.ratingCustom != null;
}

/**
 * §2 — is a stored rating a defect rating for this item? A resolved level
 * counts when it is a defect level (explicit mark or significant severity);
 * an orphan value (no level matches) counts when its label hits the §8
 * defect keyword group.
 */
export function ratingIsDefect(
  levels: readonly EditorRatingLevel[],
  value: string | null | undefined,
): boolean {
  if (!value) return false;
  const level = findRatingLevel(levels, value);
  if (level) return level.isDefect === true || level.severity === 'significant';
  return orphanIsDefect(value);
}

/**
 * §3 — is a level a Monitor (a pausing non-defect level)? The Monitor
 * ignore (`monitorPauseDismissed`) only applies to these: a defect level
 * always pauses, a plain level never does.
 */
export function isMonitorLevel(level: EditorRatingLevel | undefined): level is EditorRatingLevel {
  return (
    level !== undefined &&
    level.isDefect !== true &&
    level.severity !== 'significant' &&
    level.pausesAdvance === true
  );
}

/**
 * §3 — does rating this level pause for a note, and which kind? One
 * decision for every quick-rating surface: Speed Mode's queue and the
 * mobile checklist's inline rows both stop on a defect or monitor level
 * and expand the same inline area, unless the inspector already ignored
 * that pause for this item (`defectPromptDismissed` /
 * `monitorPauseDismissed`, persisted per item). A plain level never
 * pauses. Returns null when the rating just lands.
 */
export function ratingPauseKind(
  level: EditorRatingLevel | undefined,
  result: Record<string, unknown> | undefined,
): 'defect' | 'monitor' | null {
  if (!level) return null;
  const isDefect = level.isDefect === true || level.severity === 'significant';
  if (isDefect) return result?.defectPromptDismissed === true ? null : 'defect';
  if (isMonitorLevel(level)) return result?.monitorPauseDismissed === true ? null : 'monitor';
  return null;
}

function colorForSeverity(
  severity: KeywordSeverity,
  standard: readonly EditorRatingLevel[],
  isDefect: boolean,
): string {
  return (
    standard.find((l) => l.severity === severity)?.color ??
    (isDefect ? standard.find((l) => l.isDefect)?.color : undefined) ??
    SEVERITY_COLOR[severity]
  );
}

/** Same-label match (case-insensitive) against a standard level's label or id. */
function findSameLabelLevel(
  levels: readonly EditorRatingLevel[],
  word: string,
): EditorRatingLevel | undefined {
  const w = word.trim().toLowerCase();
  if (!w) return undefined;
  return levels.find((l) => l.label?.toLowerCase() === w || l.id.toLowerCase() === w);
}

/** Map one new word (no same-label system level) to a level. */
function classifyNewWord(
  word: string,
  standard: readonly EditorRatingLevel[],
  explicitDefect: boolean,
): EditorRatingLevel {
  if (explicitDefect) {
    return {
      id: word,
      label: word,
      abbreviation: defaultAbbreviation(word),
      color: colorForSeverity('significant', standard, true),
      severity: 'significant',
      isDefect: true,
      pausesAdvance: true,
    };
  }
  // Negated good word = defect word (defect-first: significant); a same-label owner-configured level never reaches here.
  const severity = isNegatedGoodWord(word) ? 'significant' : matchKeywordSeverity(word);
  if (severity) {
    const isDefect = severity === 'significant';
    return {
      id: word,
      label: word,
      abbreviation: defaultAbbreviation(word),
      color: colorForSeverity(severity, standard, isDefect),
      severity,
      isDefect,
      pausesAdvance: severity !== 'good',
    };
  }
  return { id: word, label: word, abbreviation: defaultAbbreviation(word) };
}

/**
 * §2 per-item resolution. Input: the template standard levels and one item's
 * words + `ratingCustom` marker. Output: that item's levels, in the item's
 * own word order.
 *
 * - No marker (or no words) → the standard levels unchanged.
 * - `id` is the word itself: the stored rating value is the word.
 * - Mapping priority: `nonDefectOptions` (owner uncheck) > `defectOptions`
 *   (owner mark) > same-label inherit > keyword groups. An unchecked word
 *   resolves neutral (not defect, no severity, no pause): it feeds neither
 *   the summary nor the good-rating rules and skips the order check — the
 *   owner answered "not a defect" and no severity is guessed for them. The
 *   defect mark overrides defect-ness, severity, colour and
 *   `pausesAdvance`; the abbreviation still inherits from the same-label
 *   level unless the owner edited it (`abbreviations` wins).
 * - Same-label inherit takes severity, colour, `isDefect`, `pausesAdvance`
 *   and abbreviation from the system level. `isDefect` is also derived from
 *   severity, matching the report side (`significant` ⇒ defect).
 * - Abbreviation priority: stored owner edit > same-label inheritance >
 *   `defaultAbbreviation`. Only deviations from the derived default are
 *   stored, so a standard change still moves an inherited abbreviation.
 */
export function resolveItemLevels(
  standardLevels: readonly EditorRatingLevel[],
  item: ItemRatingWords,
): EditorRatingLevel[] {
  const custom = item.ratingCustom;
  const words = item.ratingOptions ?? [];
  if (!custom || words.length === 0) return [...standardLevels];
  const wordSet = (words?: string[]) => new Set((words ?? []).map((w) => w.trim().toLowerCase()));
  const defectSet = wordSet(custom.defectOptions);
  const nonDefectSet = wordSet(custom.nonDefectOptions);
  // Owner-edited abbreviations (§8), matched case-insensitively: stored
  // wins over same-label inheritance, which wins over the derived default.
  const storedAbbr = new Map(
    Object.entries(custom.abbreviations ?? {}).map(([w, a]) => [w.trim().toLowerCase(), a]),
  );
  return words.map((word) => {
    const key = word.trim().toLowerCase();
    const stored = storedAbbr.get(key);
    const same = findSameLabelLevel(standardLevels, word);
    if (nonDefectSet.has(key)) {
      // Uncheck outranks same-label and keyword derivation; only the
      // abbreviation still inherits.
      const abbreviation = stored ?? same?.abbreviation ?? defaultAbbreviation(word);
      return { id: word, label: word, abbreviation, isDefect: false };
    }
    const explicitDefect = defectSet.has(key);
    if (same) {
      const level: EditorRatingLevel = {
        id: word,
        label: word,
        abbreviation: stored ?? same.abbreviation ?? defaultAbbreviation(word),
        isDefect: same.isDefect === true || same.severity === 'significant',
      };
      if (same.color !== undefined) level.color = same.color;
      if (same.severity !== undefined) level.severity = same.severity;
      if (same.pausesAdvance !== undefined) level.pausesAdvance = same.pausesAdvance;
      if (explicitDefect) {
        level.isDefect = true;
        level.severity = 'significant';
        level.pausesAdvance = true;
        level.color = colorForSeverity('significant', standardLevels, true);
      }
      return level;
    }
    const level = classifyNewWord(word, standardLevels, explicitDefect);
    if (stored !== undefined) level.abbreviation = stored;
    return level;
  });
}

/**
 * §9 five-word import mapping. When the imported word set is exactly the
 * five-word fallback (`Inspected`, `Not Inspected`, `Not Present`, `Repair`,
 * `Safety Hazard`), `Inspected → good` is a hand-tuned special case
 * ("inspected" is an OK outcome); the other four follow the generic rules.
 */
const FIVE_WORD_IMPORTED_OPTIONS = [
  'Inspected',
  'Not Inspected',
  'Not Present',
  'Repair',
  'Safety Hazard',
] as const;

export function buildImportedStandard(words: readonly string[]): EditorRatingLevel[] {
  const isFiveWord =
    words.length === FIVE_WORD_IMPORTED_OPTIONS.length &&
    FIVE_WORD_IMPORTED_OPTIONS.every((w) =>
      words.some((x) => x.trim().toLowerCase() === w.toLowerCase()),
    );
  return words.map((raw) => {
    const word = raw.trim();
    if (isFiveWord) {
      switch (word.toLowerCase()) {
        case 'inspected':
          return {
            id: word,
            label: word,
            abbreviation: 'INS',
            color: SEVERITY_COLOR.good,
            severity: 'good',
            isDefect: false,
          };
        case 'not inspected':
          return { id: word, label: word, abbreviation: 'NI' };
        case 'not present':
          return { id: word, label: word, abbreviation: 'NP' };
        case 'repair':
          return {
            id: word,
            label: word,
            abbreviation: 'REP',
            color: SEVERITY_COLOR.significant,
            severity: 'significant',
            isDefect: true,
            pausesAdvance: true,
          };
        case 'safety hazard':
          return {
            id: word,
            label: word,
            abbreviation: 'SH',
            color: SEVERITY_COLOR.significant,
            severity: 'significant',
            isDefect: true,
            pausesAdvance: true,
          };
        default:
          break;
      }
    }
    return classifyNewWord(word, [], false);
  });
}
