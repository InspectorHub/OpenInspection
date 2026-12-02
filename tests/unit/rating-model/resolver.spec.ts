/**
 * Rating-model scheme v11.6 (§2, §8, §9) — the shared rating resolver is the
 * single source of truth for word → level mapping, so its keyword rules,
 * order check, abbreviation rules and import mapping are pinned here. The
 * editor, the report service and the import pipeline all call this module.
 */
import { describe, it, expect } from 'vitest';
import {
    buildImportedStandard,
    defaultAbbreviation,
    fallbackAbbreviation,
    findOrderDeviation,
    matchKeywordSeverity,
    orphanIsDefect,
    ratingAdvanceDecision,
    resolveAbbreviationConflicts,
    resolveItemLevels,
    type EditorRatingLevel,
} from '../../../packages/field-ui/src/shared/rating-levels';

const STANDARD_FIVE: EditorRatingLevel[] = [
    { id: 'S', label: 'Satisfactory', abbreviation: 'SAT', color: '#22c55e', severity: 'good' },
    { id: 'M', label: 'Monitor', abbreviation: 'MON', color: '#f59e0b', severity: 'marginal', pausesAdvance: true },
    { id: 'D', label: 'Defect', abbreviation: 'DEF', color: '#f43f5e', severity: 'significant', isDefect: true, pausesAdvance: true },
    { id: 'NI', label: 'Not Inspected', abbreviation: 'NI', color: '#3b82f6', severity: 'minor' },
    { id: 'NP', label: 'Not Present', abbreviation: 'NP', color: '#3b82f6', severity: 'minor' },
];

describe('matchKeywordSeverity (§8)', () => {
    it('classifies the three groups', () => {
        expect(matchKeywordSeverity('Good')).toBe('good');
        expect(matchKeywordSeverity('Satisfactory')).toBe('good');
        expect(matchKeywordSeverity('Acceptable')).toBe('good');
        expect(matchKeywordSeverity('Fair')).toBe('marginal');
        expect(matchKeywordSeverity('Watch')).toBe('marginal');
        expect(matchKeywordSeverity('Monitor')).toBe('marginal');
        expect(matchKeywordSeverity('Poor')).toBe('significant');
        expect(matchKeywordSeverity('Repair')).toBe('significant');
        expect(matchKeywordSeverity('Safety Hazard')).toBe('significant');
        expect(matchKeywordSeverity('Damage')).toBe('significant');
    });

    it('is case-insensitive and matches substrings for 4+ letter keywords', () => {
        expect(matchKeywordSeverity('SAFETY HAZARD')).toBe('significant');
        expect(matchKeywordSeverity('Repairs Needed')).toBe('significant');
        expect(matchKeywordSeverity('Damaged')).toBe('significant');
    });

    it('matches short keywords only as whole words or word starts', () => {
        expect(matchKeywordSeverity('Okay')).toBe('good');
        expect(matchKeywordSeverity('ok')).toBe('good');
        // 'ok' inside 'Smoke' is a substring, not a word start — must not match.
        expect(matchKeywordSeverity('Smoke')).toBeUndefined();
    });

    it('applies the pass exception: Bypass is not a good word', () => {
        expect(matchKeywordSeverity('Pass')).toBe('good');
        expect(matchKeywordSeverity('Passing')).toBe('good');
        expect(matchKeywordSeverity('Bypass')).toBeUndefined();
    });

    it('returns undefined for words in no group', () => {
        expect(matchKeywordSeverity('Not Inspected')).toBeUndefined();
        expect(matchKeywordSeverity('Not Present')).toBeUndefined();
        expect(matchKeywordSeverity('Fair')).toBe('marginal');
    });

    it('prefers defect when a word matches two groups', () => {
        expect(matchKeywordSeverity('Pass/Fail')).toBe('significant');
    });
});

describe('abbreviations (§8)', () => {
    it('defaults: one word takes the first 3 letters, several words take initials', () => {
        expect(defaultAbbreviation('Inspected')).toBe('INS');
        expect(defaultAbbreviation('Safety Hazard')).toBe('SH');
        expect(defaultAbbreviation('Not Inspected')).toBe('NI');
        expect(defaultAbbreviation('Structural Hazard Assessment')).toBe('SHA');
    });

    it('conflict fallback takes the first 3 letters of the label, spaces removed', () => {
        expect(fallbackAbbreviation('Not Inspected')).toBe('Not');
        expect(fallbackAbbreviation('Needs Inspection')).toBe('Nee');
        expect(fallbackAbbreviation('Safety Hazard')).toBe('Saf');
    });

    it('resolves NI/NI and SH/SH conflicts with the fallback', () => {
        const { levels, conflicts } = resolveAbbreviationConflicts([
            { label: 'Not Inspected', abbreviation: 'NI' },
            { label: 'Needs Inspection', abbreviation: 'NI' },
            { label: 'Safety Hazard', abbreviation: 'SH' },
            { label: 'Structural Hazard', abbreviation: 'SH' },
        ]);
        expect(levels.map((l) => l.abbreviation)).toEqual(['NI', 'Nee', 'SH', 'Str']);
        expect(conflicts).toEqual([]);
    });

    it('reports a conflict that the fallback cannot fix', () => {
        const { levels, conflicts } = resolveAbbreviationConflicts([
            { label: 'Not Inspected', abbreviation: 'NI' },
            { label: 'Not', abbreviation: 'NI' },
        ]);
        // 'Not' falls back to 'Not', which collides with nothing, so this
        // resolves; a truly unresolvable pair is two identical labels.
        expect(levels.map((l) => l.abbreviation)).toEqual(['NI', 'Not']);
        expect(conflicts).toEqual([]);
        const stuck = resolveAbbreviationConflicts([
            { label: 'Repair', abbreviation: 'REP' },
            { label: 'Repair', abbreviation: 'REP' },
        ]);
        expect(stuck.conflicts).toHaveLength(1);
    });
});

describe('findOrderDeviation (§8)', () => {
    it('passes the five-word import: no-severity words do not take part', () => {
        const levels = buildImportedStandard([
            'Inspected',
            'Not Inspected',
            'Not Present',
            'Repair',
            'Safety Hazard',
        ]);
        expect(findOrderDeviation(levels)).toEqual({ ok: true, deviatingIds: [] });
    });

    it('flags a reversed word list', () => {
        const levels = buildImportedStandard(['Poor', 'Fair', 'Good']);
        const { ok, deviatingIds } = findOrderDeviation(levels);
        expect(ok).toBe(false);
        expect(deviatingIds).toEqual(['Fair', 'Good']);
    });

    it('passes good → marginal → significant and ignores minor', () => {
        expect(findOrderDeviation(STANDARD_FIVE).ok).toBe(true);
        const withMinorFirst: EditorRatingLevel[] = [
            { id: 'NI', label: 'Not Inspected', severity: 'minor' },
            { id: 'S', label: 'Satisfactory', severity: 'good' },
            { id: 'D', label: 'Defect', severity: 'significant', isDefect: true },
        ];
        expect(findOrderDeviation(withMinorFirst).ok).toBe(true);
    });
});

describe('resolveItemLevels (§2)', () => {
    it('returns the standard unchanged when the item has no marker', () => {
        const resolved = resolveItemLevels(STANDARD_FIVE, {
            ratingOptions: ['Satisfactory', 'Monitor', 'Defect', 'Not Inspected', 'Not Present'],
        });
        expect(resolved).toEqual(STANDARD_FIVE);
    });

    it('maps custom words, inheriting same-label levels', () => {
        const resolved = resolveItemLevels(STANDARD_FIVE, {
            ratingOptions: ['Satisfactory', 'Watch', 'Defect'],
            ratingCustom: { defectOptions: ['Defect'] },
        });
        expect(resolved.map((l) => l.id)).toEqual(['Satisfactory', 'Watch', 'Defect']);
        // Same-label inherit: Satisfactory keeps the system colour and severity.
        expect(resolved[0]).toMatchObject({ severity: 'good', color: '#22c55e', abbreviation: 'SAT' });
        // 'Watch' hits the marginal keyword group: amber, pauses advance.
        expect(resolved[1]).toMatchObject({ severity: 'marginal', color: '#f59e0b', pausesAdvance: true });
        // 'Defect' is explicit-defect and same-label: red, defect, pauses.
        expect(resolved[2]).toMatchObject({ severity: 'significant', isDefect: true, pausesAdvance: true });
    });

    it('lets defectOptions override a non-defect same-label level', () => {
        const resolved = resolveItemLevels(STANDARD_FIVE, {
            ratingOptions: ['Monitor'],
            ratingCustom: { defectOptions: ['Monitor'] },
        });
        expect(resolved[0]).toMatchObject({
            severity: 'significant',
            isDefect: true,
            pausesAdvance: true,
            color: '#f43f5e',
        });
        // The abbreviation still inherits from the same-label level.
        expect(resolved[0].abbreviation).toBe('MON');
    });

    it('classifies new words by keyword and leaves unmatched words neutral', () => {
        const resolved = resolveItemLevels(STANDARD_FIVE, {
            ratingOptions: ['Poor', 'Fair', 'Custom Note'],
            ratingCustom: {},
        });
        expect(resolved[0]).toMatchObject({ severity: 'significant', isDefect: true });
        expect(resolved[1]).toMatchObject({ severity: 'marginal', isDefect: false });
        expect(resolved[2].severity).toBeUndefined();
        expect(resolved[2].isDefect).toBeUndefined();
        expect(resolved[2].abbreviation).toBe('CN');
    });

    it('matches labels case-insensitively', () => {
        const resolved = resolveItemLevels(STANDARD_FIVE, {
            ratingOptions: ['DEFECT'],
            ratingCustom: {},
        });
        expect(resolved[0]).toMatchObject({ severity: 'significant', isDefect: true });
    });
});

describe('buildImportedStandard (§9)', () => {
    it('maps the five-word set with the Inspected → good special case', () => {
        const levels = buildImportedStandard([
            'Inspected',
            'Not Inspected',
            'Not Present',
            'Repair',
            'Safety Hazard',
        ]);
        expect(levels).toEqual([
            { id: 'Inspected', label: 'Inspected', abbreviation: 'INS', color: '#22c55e', severity: 'good', isDefect: false },
            { id: 'Not Inspected', label: 'Not Inspected', abbreviation: 'NI' },
            { id: 'Not Present', label: 'Not Present', abbreviation: 'NP' },
            { id: 'Repair', label: 'Repair', abbreviation: 'REP', color: '#f43f5e', severity: 'significant', isDefect: true, pausesAdvance: true },
            { id: 'Safety Hazard', label: 'Safety Hazard', abbreviation: 'SH', color: '#f43f5e', severity: 'significant', isDefect: true, pausesAdvance: true },
        ]);
    });

    it('maps other vocabularies with the generic keyword rules', () => {
        const levels = buildImportedStandard(['Good', 'Fair', 'Poor']);
        expect(levels[0]).toMatchObject({ severity: 'good', isDefect: false });
        expect(levels[1]).toMatchObject({ severity: 'marginal', pausesAdvance: true });
        expect(levels[2]).toMatchObject({ severity: 'significant', isDefect: true, pausesAdvance: true });
        expect(levels.map((l) => l.abbreviation)).toEqual(['GOO', 'FAI', 'POO']);
    });
});

describe('orphanIsDefect (§2)', () => {
    it('derives the defect attribute from the defect keyword group', () => {
        expect(orphanIsDefect('Poor')).toBe(true);
        expect(orphanIsDefect('Repair')).toBe(true);
        expect(orphanIsDefect('Fair')).toBe(false);
        expect(orphanIsDefect('Satisfactory')).toBe(false);
    });
});

describe('ratingAdvanceDecision (§3 pointer rule)', () => {
    const defect = STANDARD_FIVE[2];
    const good = STANDARD_FIVE[0];

    it('never moves focus on a pointer tap, even for a pausing level', () => {
        expect(ratingAdvanceDecision({ source: 'pointer', level: defect, mode: 'always' })).toEqual({
            advance: false,
            focusNotes: false,
        });
    });

    it('moves focus on a keyboard rating of a pausing level', () => {
        expect(ratingAdvanceDecision({ source: 'keyboard', level: defect, mode: 'keyboard' })).toEqual({
            advance: false,
            focusNotes: true,
        });
    });

    it('keeps the old advance behaviour for non-pausing levels', () => {
        expect(ratingAdvanceDecision({ source: 'keyboard', level: good, mode: 'keyboard' })).toEqual({
            advance: true,
            focusNotes: false,
        });
        expect(ratingAdvanceDecision({ source: 'pointer', level: good, mode: 'always' })).toEqual({
            advance: true,
            focusNotes: false,
        });
    });
});
