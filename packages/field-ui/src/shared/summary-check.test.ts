/**
 * Rating-model scheme v11.6, §4 — one derivation for the header count and
 * every publish checklist. The rule: defect-rated AND no included defect
 * whose category drives the summary. Ignores move a row from pending to
 * ignored; a dormant monitor ignore on a defect-rated item does not.
 */
import { describe, it, expect } from 'vitest';
import { computeSummaryCheck, findOrphanItems, hasIncludedDrivingDefectComment, includedDefectRefs, type SummaryCheckItem } from './summary-check';
import type { EditorRatingLevel } from './rating-levels';

const LEVELS: EditorRatingLevel[] = [
    { id: 'Satisfactory', label: 'Satisfactory', severity: 'good', isDefect: false },
    { id: 'Monitor', label: 'Monitor', severity: 'marginal', isDefect: false, pausesAdvance: true },
    { id: 'Defect', label: 'Defect', severity: 'significant', isDefect: true, pausesAdvance: true },
    { id: 'Not Inspected', label: 'Not Inspected' },
    { id: 'Not Present', label: 'Not Present' },
];

const CATEGORIES = [
    { id: 'safety', name: 'safety', drivesSummary: true },
    { id: 'maintenance', name: 'maintenance', drivesSummary: false },
    { id: 'recommendation', name: 'recommendation', drivesSummary: false },
];

function item(id: string, extra: Partial<SummaryCheckItem> = {}): SummaryCheckItem {
    return { id, sectionId: 's1', label: `Item ${id}`, ...extra };
}

function run(items: SummaryCheckItem[], results: Record<string, Record<string, unknown>>) {
    return computeSummaryCheck({
        items,
        standardLevels: LEVELS,
        getResult: (itemId) => results[itemId],
        categories: CATEGORIES,
    });
}

describe('computeSummaryCheck (§4)', () => {
    it('defect rating with no defect comment is a pending no-comment row', () => {
        const out = run([item('a')], { a: { rating: 'Defect' } });
        expect(out.pending).toEqual([{ itemId: 'a', sectionId: 's1', label: 'Item a', kind: 'no-comment' }]);
        expect(out.pendingCount).toBe(1);
        expect(out.ignoredCount).toBe(0);
    });

    it('defect rating with an included driving defect is fine', () => {
        const out = run(
            [item('a', { tabs: { defects: [{ id: 'd1', category: 'safety', default: true }] } })],
            { a: { rating: 'Defect' } },
        );
        expect(out.pending).toEqual([]);
        expect(out.ignored).toEqual([]);
    });

    it('defect rating with an included non-driving defect is a category row', () => {
        const out = run(
            [item('a', { tabs: { defects: [{ id: 'd1', category: 'maintenance', default: true }] } })],
            { a: { rating: 'Defect' } },
        );
        expect(out.pending).toEqual([{
            itemId: 'a', sectionId: 's1', label: 'Item a', kind: 'category', categoryName: 'maintenance',
        }]);
    });

    it('defect rating with an excluded defect comment is a category row marked excluded', () => {
        const out = run(
            [item('a', { tabs: { defects: [{ id: 'd1', category: 'safety', default: true }] } })],
            { a: { rating: 'Defect', tabs: { defects: [{ cannedId: 'd1', included: false }] } } },
        );
        expect(out.pending).toEqual([{
            itemId: 'a', sectionId: 's1', label: 'Item a', kind: 'category', categoryName: 'safety', excluded: true,
        }]);
    });

    it('a never-included default-off canned defect is no comment at all', () => {
        const out = run(
            [item('a', { tabs: { defects: [{ id: 'd1', category: 'safety', default: false }] } })],
            { a: { rating: 'Defect' } },
        );
        expect(out.pending[0]?.kind).toBe('no-comment');
    });

    it('an unknown category drives the summary', () => {
        const out = run(
            [item('a', { tabs: { defects: [{ id: 'd1', category: 'structural', default: true }] } })],
            { a: { rating: 'Defect' } },
        );
        expect(out.pending).toEqual([]);
    });

    it('a custom defect with a driving category clears the item', () => {
        const out = run([item('a')], {
            a: { rating: 'Defect', customComments: { defects: [{ id: 'c1', category: 'safety', included: true }] } },
        });
        expect(out.pending).toEqual([]);
    });

    it('#488 — a state-row category override beats the template category', () => {
        // Template says recommendation (non-driving) but the inspector
        // re-graded this defect Safety at capture: the item is fine.
        const out = run(
            [item('a', { tabs: { defects: [{ id: 'd1', category: 'recommendation', default: true }] } })],
            { a: { rating: 'Defect', tabs: { defects: [{ cannedId: 'd1', included: true, category: 'safety' }] } } },
        );
        expect(out.pending).toEqual([]);
    });

    it('#488 — an override away from a driving category makes the row pending', () => {
        const out = run(
            [item('a', { tabs: { defects: [{ id: 'd1', category: 'safety', default: true }] } })],
            { a: { rating: 'Defect', tabs: { defects: [{ cannedId: 'd1', included: true, category: 'maintenance' }] } } },
        );
        expect(out.pending).toEqual([{
            itemId: 'a', sectionId: 's1', label: 'Item a', kind: 'category', categoryName: 'maintenance',
        }]);
    });

    it('an ignored defect prompt moves the row to ignored', () => {
        const out = run([item('a')], { a: { rating: 'Defect', defectPromptDismissed: true } });
        expect(out.pending).toEqual([]);
        expect(out.ignored).toEqual([{
            itemId: 'a', sectionId: 's1', label: 'Item a', kind: 'no-comment',
        }]);
        expect(out.ignoredCount).toBe(1);
    });

    it('an ignored category row moves to ignored with its kind', () => {
        const out = run(
            [item('a', { tabs: { defects: [{ id: 'd1', category: 'maintenance', default: true }] } })],
            { a: { rating: 'Defect', categoryCheckDismissed: true } },
        );
        expect(out.pending).toEqual([]);
        expect(out.ignored[0]?.kind).toBe('category');
    });

    it('a Monitor rating with a monitor ignore is an ignored monitor row', () => {
        const out = run([item('a')], { a: { rating: 'Monitor', monitorPauseDismissed: true } });
        expect(out.pending).toEqual([]);
        expect(out.ignored).toEqual([{
            itemId: 'a', sectionId: 's1', label: 'Item a', kind: 'monitor',
        }]);
    });

    it('a Monitor rating without the ignore is in neither list', () => {
        const out = run([item('a')], { a: { rating: 'Monitor' } });
        expect(out.pending).toEqual([]);
        expect(out.ignored).toEqual([]);
    });

    it('a stale monitor ignore on a defect-rated item does not suppress the pending row', () => {
        const out = run([item('a')], { a: { rating: 'Defect', monitorPauseDismissed: true } });
        expect(out.pending).toHaveLength(1);
        expect(out.ignored).toEqual([]);
    });

    it('a custom defect word counts as a defect rating', () => {
        const custom = item('a', {
            ratingOptions: ['Good', 'Poor'],
            ratingCustom: { defectOptions: ['Poor'] },
        });
        const out = run([custom], { a: { rating: 'Poor' } });
        expect(out.pending).toHaveLength(1);
        expect(out.pending[0]?.kind).toBe('no-comment');
    });

    it('a keyword-defect orphan counts; a non-defect orphan does not', () => {
        const out = run([item('a'), item('b')], {
            a: { rating: 'Poor' },
            b: { rating: 'Fair' },
        });
        expect(out.pending.map((r) => r.itemId)).toEqual(['a']);
    });

    it('a custom defect with a non-driving category leaves a category row — the behaviour the old recommendation default broke', () => {
        const out = run([item('a')], {
            a: { rating: 'Defect', customComments: { defects: [{ id: 'c1', category: 'recommendation', included: true }] } },
        });
        expect(out.pending).toEqual([{
            itemId: 'a', sectionId: 's1', label: 'Item a', kind: 'category', categoryName: 'recommendation',
        }]);
    });

    it('a when-satisfactory default defect does not cover a defect rating', () => {
        const out = run(
            [item('a', { tabs: { defects: [{ id: 'd1', category: 'safety', default: true, defaultWhen: 'when-satisfactory' }] } })],
            { a: { rating: 'Defect' } },
        );
        expect(out.pending).toEqual([{ itemId: 'a', sectionId: 's1', label: 'Item a', kind: 'no-comment' }]);
    });

    it('a non-defect rating is in neither list', () => {
        const out = run([item('a')], { a: { rating: 'Satisfactory' } });
        expect(out.pending).toEqual([]);
        expect(out.ignored).toEqual([]);
    });
});

describe('hasIncludedDrivingDefectComment (§3 leave-defect prompt)', () => {
    // The prompt copy says the note "will still go into the report
    // summary", so it must only fire for a note whose category actually
    // drives the summary. A non-driving note never reaches the summary.
    it('fires for an included driving custom defect', () => {
        expect(hasIncludedDrivingDefectComment(
            item('a'),
            { rating: 'Defect', customComments: { defects: [{ id: 'c1', category: 'safety', included: true }] } },
            CATEGORIES,
        )).toBe(true);
    });

    it('does not fire for an included non-driving custom defect', () => {
        expect(hasIncludedDrivingDefectComment(
            item('a'),
            { rating: 'Defect', customComments: { defects: [{ id: 'c1', category: 'recommendation', included: true }] } },
            CATEGORIES,
        )).toBe(false);
    });

    it('does not fire for an excluded driving defect', () => {
        expect(hasIncludedDrivingDefectComment(
            item('a'),
            { rating: 'Defect', customComments: { defects: [{ id: 'c1', category: 'safety', included: false }] } },
            CATEGORIES,
        )).toBe(false);
    });

    it('fires for an included driving canned defect, not for a non-driving one', () => {
        const driving = item('a', { tabs: { defects: [{ id: 'd1', category: 'safety', default: true }] } });
        expect(hasIncludedDrivingDefectComment(driving, { rating: 'Defect' }, CATEGORIES)).toBe(true);
        const nonDriving = item('a', { tabs: { defects: [{ id: 'd1', category: 'maintenance', default: true }] } });
        expect(hasIncludedDrivingDefectComment(nonDriving, { rating: 'Defect' }, CATEGORIES)).toBe(false);
    });

    it('a when-satisfactory default defect counts only at the rating moved to', () => {
        const gated = item('a', { tabs: { defects: [{ id: 'd1', category: 'safety', default: true, defaultWhen: 'when-satisfactory' }] } });
        // Still rated Defect, moving to Monitor: the gated default is not
        // included, so no leave-defect prompt.
        expect(hasIncludedDrivingDefectComment(gated, { rating: 'Defect' }, CATEGORIES, LEVELS, 'Monitor')).toBe(false);
        // Moving to Satisfactory includes it by default: prompt.
        expect(hasIncludedDrivingDefectComment(gated, { rating: 'Defect' }, CATEGORIES, LEVELS, 'Satisfactory')).toBe(true);
        // An explicit switch-off is never revived by the good rating.
        expect(hasIncludedDrivingDefectComment(
            gated,
            { rating: 'Defect', tabs: { defects: [{ cannedId: 'd1', included: false }] } },
            CATEGORIES, LEVELS, 'Satisfactory',
        )).toBe(false);
    });

    it('an unknown category drives the summary, so it fires', () => {
        expect(hasIncludedDrivingDefectComment(
            item('a'),
            { rating: 'Defect', customComments: { defects: [{ id: 'c1', category: 'structural', included: true }] } },
            CATEGORIES,
        )).toBe(true);
    });
});

describe('findOrphanItems (§2)', () => {
    it('reports ratings that match no level, with the keyword defect attribute', () => {
        const out = findOrphanItems({
            items: [item('a'), item('b'), item('c')],
            standardLevels: LEVELS,
            getResult: (itemId) => ({ a: { rating: 'Poor' }, b: { rating: 'Fair' }, c: { rating: 'Defect' } })[itemId],
        });
        expect(out).toEqual([
            { itemId: 'a', sectionId: 's1', label: 'Item a', rating: 'Poor', isDefect: true },
            { itemId: 'b', sectionId: 's1', label: 'Item b', rating: 'Fair', isDefect: false },
        ]);
    });
});

describe('includedDefectRefs rating override (§3 leave-defect prompt)', () => {
    it('judges a when-satisfactory default at the rating moved to, not the stored one', () => {
        // Before the first collaboration sync the stored rating is still
        // Defect when [Exclude] is chosen; the exclusion must still cover
        // the gated default the Satisfactory write is about to include.
        const gated = item('a', { tabs: { defects: [{ id: 'd1', category: 'safety', default: true, defaultWhen: 'when-satisfactory' }] } });
        expect(includedDefectRefs(gated, { rating: 'Defect' }, LEVELS)).toEqual([]);
        expect(includedDefectRefs(gated, { rating: 'Defect' }, LEVELS, 'Satisfactory'))
            .toEqual([{ kind: 'canned', id: 'd1' }]);
        // An explicit switch-off stays excluded at any rating.
        expect(includedDefectRefs(
            gated,
            { rating: 'Defect', tabs: { defects: [{ cannedId: 'd1', included: false }] } },
            LEVELS, 'Satisfactory',
        )).toEqual([]);
    });
});

describe('computeSummaryCheck owner-unchecked word (nonDefectOptions)', () => {
    const unchecked = item('a', {
        ratingOptions: ['Satisfactory', 'Safety Hazard'],
        ratingCustom: { nonDefectOptions: ['Safety Hazard'] },
    });

    it('rating the unchecked word is not pending for the summary', () => {
        const out = run([unchecked], { a: { rating: 'Safety Hazard' } });
        expect(out.pending).toEqual([]);
        expect(out.pendingCount).toBe(0);
    });

    it('the same word without the recorded uncheck still counts as defect', () => {
        const legacy = item('a', {
            ratingOptions: ['Satisfactory', 'Safety Hazard'],
            ratingCustom: {},
        });
        const out = run([legacy], { a: { rating: 'Safety Hazard' } });
        expect(out.pendingCount).toBe(1);
    });

    it('marking it defect again brings the summary row back', () => {
        const remarked = item('a', {
            ratingOptions: ['Satisfactory', 'Safety Hazard'],
            ratingCustom: { defectOptions: ['Safety Hazard'] },
        });
        const out = run([remarked], { a: { rating: 'Safety Hazard' } });
        expect(out.pendingCount).toBe(1);
    });
});
