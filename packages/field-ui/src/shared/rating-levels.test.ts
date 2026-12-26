// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { findOrderDeviation, findRatingLevel, isMonitorLevel, ratingAdvanceDecision, ratingIsDefect, resolveItemLevels } from '@core/field-ui/shared/rating-levels';

/**
 * B-18 — the editor looked ratings up via `levels.find(l => l.id === rating)`
 * while ItemEditor emitted hardcoded 'DEF'/'SAT' ids and the rating-system
 * levels carry ids like 'Defect'. The lookup always missed, so the seeds'
 * `pausesAdvance: true` on Defect/Monitor never fired and the editor
 * auto-advanced away from the item the inspector was about to describe.
 */
describe('findRatingLevel', () => {
  const levels = [
    { id: 'Satisfactory', label: 'Satisfactory', abbreviation: 'Sat' },
    { id: 'Monitor', label: 'Monitor', abbreviation: 'Mon', pausesAdvance: true },
    { id: 'Defect', label: 'Defect', abbreviation: 'D', pausesAdvance: true },
    { id: 'Not Inspected', label: 'Not Inspected', abbreviation: 'NI' },
  ];

  it('matches by exact id', () => {
    expect(findRatingLevel(levels, 'Defect')?.id).toBe('Defect');
  });

  it('matches case-insensitively on id', () => {
    expect(findRatingLevel(levels, 'defect')?.id).toBe('Defect');
  });

  it('matches by abbreviation (legacy stored values like "DEF" map onto "D"-style abbrs)', () => {
    expect(findRatingLevel(levels, 'Sat')?.id).toBe('Satisfactory');
    expect(findRatingLevel(levels, 'NI')?.id).toBe('Not Inspected');
  });

  it('matches legacy hardcoded ItemEditor ids against labels', () => {
    // Old mouse-path writes stored 'DEF'/'MON'/'SAT'; the levels carry
    // full-word ids. Prefix matching on the label keeps those rows lit.
    expect(findRatingLevel(levels, 'DEF')?.id).toBe('Defect');
    expect(findRatingLevel(levels, 'MON')?.id).toBe('Monitor');
    expect(findRatingLevel(levels, 'SAT')?.id).toBe('Satisfactory');
  });

  it('returns undefined for empty/unknown values', () => {
    expect(findRatingLevel(levels, '')).toBeUndefined();
    expect(findRatingLevel(levels, null)).toBeUndefined();
    expect(findRatingLevel(levels, 'XYZ')).toBeUndefined();
  });
});

describe('ratingAdvanceDecision', () => {
  const plain = { id: 'Satisfactory' };
  const pausing = { id: 'Defect', pausesAdvance: true };

  it('pausing levels never advance; only keyboard moves focus (§3)', () => {
    expect(ratingAdvanceDecision({ source: 'keyboard', level: pausing, mode: 'always' }))
      .toEqual({ advance: false, focusNotes: true });
    // A pointer tap never moves focus — a defect/monitor level only pauses.
    expect(ratingAdvanceDecision({ source: 'pointer', level: pausing, mode: 'keyboard' }))
      .toEqual({ advance: false, focusNotes: false });
  });

  it("default 'keyboard' mode: keyboard rating advances, pointer click stays put", () => {
    expect(ratingAdvanceDecision({ source: 'keyboard', level: plain, mode: 'keyboard' }).advance).toBe(true);
    expect(ratingAdvanceDecision({ source: 'pointer', level: plain, mode: 'keyboard' }).advance).toBe(false);
  });

  it("#493 — 'keyboard' mode + autoAdvanceTouch: a tap advances too, unless the level pauses", () => {
    expect(ratingAdvanceDecision({ source: 'pointer', level: plain, mode: 'keyboard', advanceOnPointer: true }).advance).toBe(true);
    expect(ratingAdvanceDecision({ source: 'keyboard', level: plain, mode: 'keyboard', advanceOnPointer: true }).advance).toBe(true);
    // A pausing level still stays put for its note, even with the opt-in.
    expect(ratingAdvanceDecision({ source: 'pointer', level: pausing, mode: 'keyboard', advanceOnPointer: true }))
      .toEqual({ advance: false, focusNotes: false });
  });

  it("'always' mode advances for both sources on non-pausing levels", () => {
    expect(ratingAdvanceDecision({ source: 'pointer', level: plain, mode: 'always' }).advance).toBe(true);
    expect(ratingAdvanceDecision({ source: 'keyboard', level: plain, mode: 'always' }).advance).toBe(true);
  });

  it("'off' mode never advances", () => {
    expect(ratingAdvanceDecision({ source: 'keyboard', level: plain, mode: 'off' }).advance).toBe(false);
    expect(ratingAdvanceDecision({ source: 'pointer', level: plain, mode: 'off' }).advance).toBe(false);
  });

  it('unknown level (lookup miss) behaves like a plain level, not a crash', () => {
    const d = ratingAdvanceDecision({ source: 'keyboard', level: undefined, mode: 'keyboard' });
    expect(d).toEqual({ advance: true, focusNotes: false });
  });

  it('not synced yet (ready: false) never advances — the rating queues invisibly until the flush lands (hotkeys e2e, PR #551 CI)', () => {
    // Keyboard rating that would otherwise advance in 'keyboard' mode.
    expect(ratingAdvanceDecision({ source: 'keyboard', level: plain, mode: 'keyboard', ready: false }))
      .toEqual({ advance: false, focusNotes: false });
    // 'always' mode is gated the same way: the write, not the preference, decides.
    expect(ratingAdvanceDecision({ source: 'pointer', level: plain, mode: 'always', ready: false }))
      .toEqual({ advance: false, focusNotes: false });
    // A pausing level keeps its keyboard focusNotes (notes echo
    // optimistically); only the move-off is suppressed.
    expect(ratingAdvanceDecision({ source: 'keyboard', level: pausing, mode: 'always', ready: false }))
      .toEqual({ advance: false, focusNotes: true });
    // Omitted ready keeps the old behaviour (callers that do not know).
    expect(ratingAdvanceDecision({ source: 'keyboard', level: plain, mode: 'keyboard' }).advance).toBe(true);
  });
});

/**
 * Rating-model scheme v11.6, §2/§3 — the per-item defect/monitor
 * predicates the Defect prompt, the Monitor ignore and the summary check
 * all read.
 */
describe('ratingIsDefect / isMonitorLevel', () => {
  const levels = [
    { id: 'Satisfactory', label: 'Satisfactory', abbreviation: 'Sat', severity: 'good' as const },
    { id: 'Monitor', label: 'Monitor', abbreviation: 'Mon', severity: 'marginal' as const, pausesAdvance: true },
    { id: 'Defect', label: 'Defect', abbreviation: 'Def', severity: 'significant' as const, isDefect: true, pausesAdvance: true },
    { id: 'Not Inspected', label: 'Not Inspected', abbreviation: 'NI', severity: 'minor' as const },
  ];

  it('a resolved defect level counts, a resolved non-defect level does not', () => {
    expect(ratingIsDefect(levels, 'Defect')).toBe(true);
    expect(ratingIsDefect(levels, 'Satisfactory')).toBe(false);
    expect(ratingIsDefect(levels, 'Not Inspected')).toBe(false);
    expect(ratingIsDefect(levels, null)).toBe(false);
  });

  it('a keyword-defect orphan counts, a non-defect orphan does not', () => {
    expect(ratingIsDefect(levels, 'Poor')).toBe(true);
    expect(ratingIsDefect(levels, 'Fair')).toBe(false);
  });

  it('only a pausing non-defect level is a Monitor level', () => {
    const monitor = levels.find((l) => l.id === 'Monitor');
    const defect = levels.find((l) => l.id === 'Defect');
    const satisfactory = levels.find((l) => l.id === 'Satisfactory');
    expect(isMonitorLevel(monitor)).toBe(true);
    expect(isMonitorLevel(defect)).toBe(false);
    expect(isMonitorLevel(satisfactory)).toBe(false);
    expect(isMonitorLevel(undefined)).toBe(false);
  });
});

/**
 * Per-item rating editor (§8) — a stored owner-edited abbreviation wins
 * over same-label inheritance, which wins over the derived default; a word
 * with no stored edit keeps deriving, so a standard change still moves it.
 */
describe('resolveItemLevels stored abbreviations', () => {
  const standard = [
    { id: 'Satisfactory', label: 'Satisfactory', abbreviation: 'Sat', severity: 'good' as const },
    { id: 'Monitor', label: 'Monitor', abbreviation: 'Mon', severity: 'marginal' as const, pausesAdvance: true },
    { id: 'Defect', label: 'Defect', abbreviation: 'D', severity: 'significant' as const, isDefect: true, pausesAdvance: true },
  ];

  it('a stored edit beats same-label inheritance', () => {
    const levels = resolveItemLevels(standard, {
      ratingOptions: ['Satisfactory', 'Monitor'],
      ratingCustom: { abbreviations: { Satisfactory: 'OK' } },
    });
    expect(levels[0]?.abbreviation).toBe('OK');
    // No stored edit: the same-label abbreviation is inherited, not re-derived.
    expect(levels[1]?.abbreviation).toBe('Mon');
  });

  it('a stored edit beats the derived default for a new word', () => {
    const levels = resolveItemLevels(standard, {
      ratingOptions: ['Needs Work'],
      ratingCustom: { abbreviations: { 'Needs Work': 'NW' } },
    });
    expect(levels[0]?.abbreviation).toBe('NW');
  });

  it('without a stored edit a new word derives its abbreviation', () => {
    const levels = resolveItemLevels(standard, {
      ratingOptions: ['Needs Work'],
      ratingCustom: {},
    });
    expect(levels[0]?.abbreviation).toBe('NW');
    const multi = resolveItemLevels(standard, {
      ratingOptions: ['Safety Hazard'],
      ratingCustom: {},
    });
    expect(multi[0]?.abbreviation).toBe('SH');
  });

  it('the stored lookup is case-insensitive on the word', () => {
    const levels = resolveItemLevels(standard, {
      ratingOptions: ['satisfactory'],
      ratingCustom: { abbreviations: { Satisfactory: 'OK' } },
    });
    expect(levels[0]?.abbreviation).toBe('OK');
  });

  it('a stored edit does not change anything else about the level', () => {
    const levels = resolveItemLevels(standard, {
      ratingOptions: ['Defect'],
      ratingCustom: { abbreviations: { Defect: 'BAD' } },
    });
    expect(levels[0]).toMatchObject({ abbreviation: 'BAD', severity: 'significant', isDefect: true });
  });
});

describe('resolveItemLevels negated good words', () => {
  const standard = [
    { id: 'Satisfactory', label: 'Satisfactory', abbreviation: 'Sat', severity: 'good' as const },
    { id: 'Defect', label: 'Defect', abbreviation: 'D', severity: 'significant' as const, isDefect: true, pausesAdvance: true },
  ];

  it('classifies "Unsatisfactory" as a defect level, not good', () => {
    // The word contains the satisfactory keyword; substring matching alone
    // would bake severity 'good' into the level.
    const [level] = resolveItemLevels(standard, { ratingOptions: ['Unsatisfactory'], ratingCustom: {} });
    expect(level?.severity).toBe('significant');
    expect(level?.isDefect).toBe(true);
    expect(level?.pausesAdvance).toBe(true);
  });

  it('classifies other negated good words as defect levels', () => {
    for (const word of ['Not satisfactory', 'Non-acceptable', 'Not good', 'Unacceptable']) {
      const [level] = resolveItemLevels(standard, { ratingOptions: [word], ratingCustom: {} });
      expect(level?.severity, word).toBe('significant');
      expect(level?.isDefect, word).toBe(true);
    }
  });

  it('an owner-configured same-label level still wins over the negation rule', () => {
    const ownerStandard = [
      { id: 'Unsatisfactory', label: 'Unsatisfactory', abbreviation: 'Uns', severity: 'good' as const },
    ];
    const [level] = resolveItemLevels(ownerStandard, { ratingOptions: ['Unsatisfactory'], ratingCustom: {} });
    expect(level?.severity).toBe('good');
    expect(level?.isDefect).toBe(false);
  });
});

describe('resolveItemLevels nonDefectOptions (owner uncheck)', () => {
  const standard = [
    { id: 'Satisfactory', label: 'Satisfactory', abbreviation: 'Sat', severity: 'good' as const },
    { id: 'Repair', label: 'Repair', abbreviation: 'Rep', severity: 'significant' as const, isDefect: true, pausesAdvance: true },
  ];

  it('an unchecked keyword word resolves neutral, not defect', () => {
    // "Safety Hazard" has no same-label level; keyword derivation alone
    // would make it a defect. The recorded uncheck outranks derivation.
    const [level] = resolveItemLevels(standard, {
      ratingOptions: ['Safety Hazard'],
      ratingCustom: { nonDefectOptions: ['Safety Hazard'] },
    });
    expect(level?.isDefect).toBe(false);
    expect(level?.severity).toBeUndefined();
    expect(level?.pausesAdvance).toBeUndefined();
    expect(ratingIsDefect([level!], 'Safety Hazard')).toBe(false);
  });

  it('an unchecked same-label defect word resolves neutral and keeps its abbreviation', () => {
    const [level] = resolveItemLevels(standard, {
      ratingOptions: ['Repair'],
      ratingCustom: { nonDefectOptions: ['repair'] },
    });
    expect(level?.isDefect).toBe(false);
    expect(level?.severity).toBeUndefined();
    expect(level?.abbreviation).toBe('Rep');
  });

  it('the uncheck outranks a defect mark on the same word', () => {
    const [level] = resolveItemLevels(standard, {
      ratingOptions: ['Repair'],
      ratingCustom: { defectOptions: ['Repair'], nonDefectOptions: ['Repair'] },
    });
    expect(level?.isDefect).toBe(false);
    expect(level?.severity).toBeUndefined();
  });

  it('without the key, derivation is unchanged (older data)', () => {
    const [keyword] = resolveItemLevels(standard, {
      ratingOptions: ['Safety Hazard'],
      ratingCustom: {},
    });
    expect(keyword?.isDefect).toBe(true);
    expect(keyword?.severity).toBe('significant');
    const [sameLabel] = resolveItemLevels(standard, {
      ratingOptions: ['Repair'],
      ratingCustom: {},
    });
    expect(sameLabel?.isDefect).toBe(true);
  });

  it('an unchecked word takes no part in the order check', () => {
    const levels = resolveItemLevels(standard, {
      ratingOptions: ['Safety Hazard', 'Satisfactory'],
      ratingCustom: { nonDefectOptions: ['Safety Hazard'] },
    });
    expect(findOrderDeviation(levels).ok).toBe(true);
    // Without the record the same order deviates (significant before good).
    const legacy = resolveItemLevels(standard, {
      ratingOptions: ['Safety Hazard', 'Satisfactory'],
      ratingCustom: {},
    });
    expect(findOrderDeviation(legacy).ok).toBe(false);
  });

  it('marking the word defect again restores the defect level', () => {
    const [level] = resolveItemLevels(standard, {
      ratingOptions: ['Safety Hazard'],
      ratingCustom: { defectOptions: ['Safety Hazard'] },
    });
    expect(level?.isDefect).toBe(true);
    expect(level?.severity).toBe('significant');
    expect(level?.pausesAdvance).toBe(true);
  });
});
