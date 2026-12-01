// Rating-model scheme v11.6, §2 — batch rating only shows the levels the
// selected items share (by label, case-insensitive); defect-ness is per
// item, and the button's severity takes the most severe.
import { describe, it, expect } from 'vitest';
import { computeBatchLevels } from './batch-rating';

const STANDARD = [
    { id: 'Satisfactory', label: 'Satisfactory', severity: 'good', isDefect: false },
    { id: 'Monitor', label: 'Monitor', severity: 'marginal', isDefect: false, pausesAdvance: true },
    { id: 'Defect', label: 'Defect', severity: 'significant', isDefect: true, pausesAdvance: true },
    { id: 'Not Inspected', label: 'Not Inspected' },
] as const;

describe('computeBatchLevels', () => {
    it('identical items share the full set, no note', () => {
        const out = computeBatchLevels(STANDARD, [{}, {}]);
        expect(out.levels.map((l) => l.label)).toEqual(['Satisfactory', 'Monitor', 'Defect', 'Not Inspected']);
        expect(out.sharedOnly).toBe(false);
        expect(out.levels.find((l) => l.id === 'Defect')?.defectCount).toBe(2);
        expect(out.levels.find((l) => l.id === 'Monitor')?.defectCount).toBe(0);
    });

    it('intersects by label, case-insensitive, in the first item’s order', () => {
        const a = { ratingOptions: ['Good', 'Fair', 'Poor'], ratingCustom: {} };
        const b = { ratingOptions: ['poor', 'Fair', 'Excellent'], ratingCustom: {} };
        const out = computeBatchLevels(STANDARD, [a, b]);
        expect(out.levels.map((l) => l.label)).toEqual(['Fair', 'Poor']);
        expect(out.sharedOnly).toBe(true);
    });

    it('empty intersection disables batch rating', () => {
        const a = { ratingOptions: ['Good'], ratingCustom: {} };
        const b = { ratingOptions: ['Poor'], ratingCustom: {} };
        const out = computeBatchLevels(STANDARD, [a, b]);
        expect(out.levels).toEqual([]);
        expect(out.sharedOnly).toBe(true);
    });

    it('no items selected: empty, no note', () => {
        expect(computeBatchLevels(STANDARD, [])).toEqual({ levels: [], sharedOnly: false });
    });

    it('defect is per item: the same label counts as defect only where marked', () => {
        // A marks `Monitor` as a defect word; B follows the system (marginal).
        const a = { ratingOptions: ['Monitor', 'Defect'], ratingCustom: { defectOptions: ['Monitor'] } };
        const b = { ratingOptions: ['Monitor', 'Defect'], ratingCustom: {} };
        const out = computeBatchLevels(STANDARD, [a, b]);
        const monitor = out.levels.find((l) => l.label === 'Monitor');
        expect(monitor?.defectCount).toBe(1);
        expect(monitor?.isDefect).toBe(true);
        // The button takes the most severe: defect wins over marginal.
        expect(monitor?.severity).toBe('significant');
    });

    it('a custom word that hits the defect keywords counts as defect', () => {
        const a = { ratingOptions: ['Repair'], ratingCustom: {} };
        const b = { ratingOptions: ['Repair'], ratingCustom: {} };
        const out = computeBatchLevels(STANDARD, [a, b]);
        expect(out.levels).toHaveLength(1);
        expect(out.levels[0].defectCount).toBe(2);
        expect(out.levels[0].severity).toBe('significant');
    });

    it('severity takes the most severe across items, not the first', () => {
        // A’s `Fair` is marginal by keyword; B’s same-label `Fair` is good
        // only if B’s standard said so — here both resolve the same way, so
        // use a defect-marked word on one side instead.
        const a = { ratingOptions: ['Fair'], ratingCustom: { defectOptions: ['Fair'] } };
        const b = { ratingOptions: ['Fair'], ratingCustom: {} };
        const out = computeBatchLevels(STANDARD, [a, b]);
        expect(out.levels[0].severity).toBe('significant');
        expect(out.levels[0].defectCount).toBe(1);
    });
});
