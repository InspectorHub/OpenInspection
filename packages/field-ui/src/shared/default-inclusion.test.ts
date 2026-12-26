import { describe, expect, it } from 'vitest';
import { isIncludedByDefault, ratingIsGood, resolveCannedIncluded } from './default-inclusion';
import { resolveItemLevels, type EditorRatingLevel } from './rating-levels';

const LEVELS: EditorRatingLevel[] = [
    { id: 'S', label: 'Satisfactory', abbreviation: 'Sat', severity: 'good', isDefect: false },
    { id: 'M', label: 'Monitor', abbreviation: 'Mon', severity: 'marginal', isDefect: false },
    { id: 'D', label: 'Defect', abbreviation: 'D', severity: 'significant', isDefect: true },
    { id: 'NI', label: 'Not Inspected', abbreviation: 'NI', severity: 'minor', isDefect: false },
    { id: 'NP', label: 'Not Present', abbreviation: 'NP', severity: 'minor', isDefect: false },
];

describe('ratingIsGood', () => {
    it('counts only the good level, by id, label or abbreviation', () => {
        expect(ratingIsGood(LEVELS, 'S')).toBe(true);
        expect(ratingIsGood(LEVELS, 'Satisfactory')).toBe(true);
        expect(ratingIsGood(LEVELS, 'Sat')).toBe(true);
    });

    it('does not count unrated, Monitor, Defect, NI or NP', () => {
        for (const rating of [null, undefined, '', 'M', 'Monitor', 'D', 'Defect', 'NI', 'Not Inspected', 'NP', 'Not Present']) {
            expect(ratingIsGood(LEVELS, rating), String(rating)).toBe(false);
        }
    });

    it('counts an orphan good word and refuses an orphan defect word', () => {
        expect(ratingIsGood(LEVELS, 'Acceptable')).toBe(true);
        expect(ratingIsGood(LEVELS, 'Needs repair')).toBe(false);
        // Negated good words contain the good keyword as a substring.
        for (const rating of ['Unsatisfactory', 'Not satisfactory', 'Non-acceptable', 'Not good']) {
            expect(ratingIsGood(LEVELS, rating), rating).toBe(false);
        }
    });

    it('refuses a custom "Unsatisfactory" level resolved from the item words', () => {
        const levels = resolveItemLevels(LEVELS, { ratingOptions: ['Unsatisfactory'], ratingCustom: {} });
        expect(ratingIsGood(levels, 'Unsatisfactory')).toBe(false);
    });

    it('an owner-unchecked defect word is neutral, not good', () => {
        // The uncheck answers "not a defect"; it does not make the rating
        // satisfactory, so a when-satisfactory default stays off.
        const levels = resolveItemLevels(LEVELS, {
            ratingOptions: ['Safety Hazard'],
            ratingCustom: { nonDefectOptions: ['Safety Hazard'] },
        });
        expect(ratingIsGood(levels, 'Safety Hazard')).toBe(false);
        expect(isIncludedByDefault(
            { default: true, defaultWhen: 'when-satisfactory' },
            ratingIsGood(levels, 'Safety Hazard'),
        )).toBe(false);
    });

    it('refuses a good-severity level the author marked as a defect', () => {
        expect(ratingIsGood([{ id: 'X', label: 'Odd', severity: 'good', isDefect: true }], 'X')).toBe(false);
    });
});

describe('isIncludedByDefault', () => {
    it('an always default (absent scope) is included whatever the rating', () => {
        expect(isIncludedByDefault({ default: true }, false)).toBe(true);
        expect(isIncludedByDefault({ default: true, defaultWhen: 'always' }, false)).toBe(true);
        expect(isIncludedByDefault({ default: true }, true)).toBe(true);
    });

    it('a when-satisfactory default is included only on a good rating', () => {
        const entry = { default: true, defaultWhen: 'when-satisfactory' as const };
        expect(isIncludedByDefault(entry, false)).toBe(false);
        expect(isIncludedByDefault(entry, true)).toBe(true);
    });

    it('a non-default entry is never included by default, scope or not', () => {
        expect(isIncludedByDefault({ default: false }, true)).toBe(false);
        expect(isIncludedByDefault({ default: false, defaultWhen: 'when-satisfactory' }, true)).toBe(false);
        expect(isIncludedByDefault({}, true)).toBe(false);
    });
});

describe('resolveCannedIncluded', () => {
    const gated = { default: true, defaultWhen: 'when-satisfactory' as const };

    it('an explicit switch-off is never revived by a good rating', () => {
        expect(resolveCannedIncluded(gated, false, true)).toBe(false);
        expect(resolveCannedIncluded({ default: true }, false, true)).toBe(false);
    });

    it('an explicit switch-on stays on whatever the rating', () => {
        expect(resolveCannedIncluded(gated, true, false)).toBe(true);
        expect(resolveCannedIncluded({ default: false }, true, false)).toBe(true);
    });

    it('untouched entries follow the default under the current rating', () => {
        expect(resolveCannedIncluded(gated, undefined, false)).toBe(false);
        expect(resolveCannedIncluded(gated, undefined, true)).toBe(true);
        expect(resolveCannedIncluded({ default: true }, undefined, false)).toBe(true);
    });
});
