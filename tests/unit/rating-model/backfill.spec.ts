/**
 * Rating-model scheme v11.6 (§9) — the one-time backfill is the only place
 * where follow-vs-custom may be inferred. These specs pin the marker rules,
 * the guessed-word review state, the order-deviation count and the
 * template-level pending flag, including idempotency (a word the owner
 * unchecked is never re-guessed).
 */
import { describe, it, expect } from 'vitest';
import {
    computePendingConfirm,
    computeTemplateBackfill,
} from '../../../packages/field-ui/src/shared/rating-backfill';
import type { EditorRatingLevel } from '../../../packages/field-ui/src/shared/rating-levels';
import type { TemplateSection } from '../../../packages/field-ui/src/shared/template-schema';

const STANDARD_FIVE: EditorRatingLevel[] = [
    { id: 'S', label: 'Satisfactory', abbreviation: 'SAT', color: '#22c55e', severity: 'good' },
    { id: 'M', label: 'Monitor', abbreviation: 'MON', color: '#f59e0b', severity: 'marginal', pausesAdvance: true },
    { id: 'D', label: 'Defect', abbreviation: 'DEF', color: '#f43f5e', severity: 'significant', isDefect: true, pausesAdvance: true },
    { id: 'NI', label: 'Not Inspected', abbreviation: 'NI', color: '#3b82f6', severity: 'minor' },
    { id: 'NP', label: 'Not Present', abbreviation: 'NP', color: '#3b82f6', severity: 'minor' },
];

const rich = (id: string, ratingOptions: string[]) => ({
    id,
    label: id,
    type: 'rich' as const,
    ratingOptions,
    tabs: { information: [], limitations: [], defects: [] },
});

describe('computeTemplateBackfill', () => {
    it('guesses a negated good word as a defect awaiting review', () => {
        const sections: TemplateSection[] = [{
            id: 's1', title: 'Roof',
            items: [rich('roof', ['Satisfactory', 'Unsatisfactory'])],
        }];
        const { sections: out } = computeTemplateBackfill(sections, STANDARD_FIVE);
        expect(out[0].items[0].ratingCustom?.defectOptions).toEqual(['Unsatisfactory']);
        expect(out[0].items[0].ratingCustom?.pendingDefectReview).toEqual(['Unsatisfactory']);
    });

    it('marks imported-template items custom and keeps their words byte for byte', () => {
        const sections: TemplateSection[] = [
            {
                id: 's1',
                title: 'Roof',
                items: [
                    rich('roof', ['Inspected', 'Not Inspected', 'Not Present', 'Repair', 'Safety Hazard']),
                    rich('gutter', ['Satisfactory', 'Monitor', 'Defect', 'Not Inspected', 'Not Present']),
                ],
            },
        ];
        const { sections: out, counts, pendingConfirm, backfilledItemIds } = computeTemplateBackfill(
            sections,
            STANDARD_FIVE,
        );
        // The five-word item differs from the standard labels → marked custom.
        expect(out[0].items[0].ratingCustom).toBeDefined();
        expect(out[0].items[0].ratingOptions).toEqual([
            'Inspected',
            'Not Inspected',
            'Not Present',
            'Repair',
            'Safety Hazard',
        ]);
        // The second item's words ARE the standard labels → untouched.
        expect(out[0].items[1].ratingCustom).toBeUndefined();
        expect(counts.custom).toBe(1);
        expect(backfilledItemIds).toEqual(['roof']);
        // Repair + Safety Hazard are keyword-guessed defects → pending review.
        expect(out[0].items[0].ratingCustom?.defectOptions).toEqual(['Repair', 'Safety Hazard']);
        expect(out[0].items[0].ratingCustom?.pendingDefectReview).toEqual(['Repair', 'Safety Hazard']);
        expect(counts.guessed).toBe(2);
        expect(pendingConfirm).toBe(true);
    });

    it('treats a same-label system defect word as certain, not guessed', () => {
        const sections: TemplateSection[] = [
            {
                id: 's1',
                title: 'Roof',
                items: [rich('roof', ['Satisfactory', 'Defect', 'Not Inspected'])],
            },
        ];
        const { sections: out, counts } = computeTemplateBackfill(sections, STANDARD_FIVE);
        expect(out[0].items[0].ratingCustom?.defectOptions).toEqual(['Defect']);
        // 'Defect' matches the system defect level label → certain.
        expect(out[0].items[0].ratingCustom?.pendingDefectReview).toBeUndefined();
        expect(counts.guessed).toBe(0);
        expect(counts.custom).toBe(1);
    });

    it('counts order-deviating items and sets the pending flag for them', () => {
        const sections: TemplateSection[] = [
            {
                id: 's1',
                title: 'Roof',
                items: [rich('roof', ['Poor', 'Fair', 'Good'])],
            },
        ];
        const { counts, pendingConfirm } = computeTemplateBackfill(sections, STANDARD_FIVE);
        expect(counts.orderDeviating).toBe(1);
        expect(pendingConfirm).toBe(true);
    });

    it('is idempotent: already-marked items are never recomputed', () => {
        const sections: TemplateSection[] = [
            {
                id: 's1',
                title: 'Roof',
                items: [
                    {
                        ...rich('roof', ['Inspected', 'Repair']),
                        ratingCustom: { defectOptions: [] },
                    },
                ],
            },
        ];
        const { sections: out, counts } = computeTemplateBackfill(sections, STANDARD_FIVE);
        // The owner's empty defectOptions (Repair unchecked) survives.
        expect(out[0].items[0].ratingCustom).toEqual({ defectOptions: [] });
        expect(counts.custom).toBe(0);
        expect(counts.guessed).toBe(0);
    });

    it('skips non-rich items and items with no words', () => {
        const sections: TemplateSection[] = [
            {
                id: 's1',
                title: 'Roof',
                items: [
                    { id: 'note', label: 'Note', type: 'textarea' as const },
                    rich('empty', []),
                ],
            },
        ];
        const { counts } = computeTemplateBackfill(sections, STANDARD_FIVE);
        expect(counts).toEqual({ custom: 0, guessed: 0, orderDeviating: 0 });
    });
});

describe('computePendingConfirm', () => {
    const sectionsWith = (ratingCustom: Record<string, unknown>, ratingOptions: string[]) =>
        [
            {
                id: 's1',
                title: 'Roof',
                items: [{ ...rich('roof', ratingOptions), ratingCustom: ratingCustom as never }],
            },
        ] as TemplateSection[];

    it('stays set while a guessed word is unreviewed', () => {
        expect(
            computePendingConfirm(
                sectionsWith({ defectOptions: ['Repair'], pendingDefectReview: ['Repair'] }, ['Inspected', 'Repair']),
                STANDARD_FIVE,
            ),
        ).toBe(true);
    });

    it('clears when the guessed words are reviewed and no order deviates', () => {
        expect(
            computePendingConfirm(
                sectionsWith({ defectOptions: ['Repair'], pendingDefectReview: [] }, ['Inspected', 'Repair']),
                STANDARD_FIVE,
            ),
        ).toBe(false);
    });

    it('stays set while an order deviation is unconfirmed, clears on confirm', () => {
        const deviating = sectionsWith({}, ['Poor', 'Fair', 'Good']);
        expect(computePendingConfirm(deviating, STANDARD_FIVE)).toBe(true);
        const confirmed = sectionsWith(
            { orderDeviationConfirmed: true },
            ['Poor', 'Fair', 'Good'],
        );
        expect(computePendingConfirm(confirmed, STANDARD_FIVE)).toBe(false);
    });

    it('ignores follow items: a deviating standard is confirmed on the standard, not per item', () => {
        const follow = [
            {
                id: 's1',
                title: 'Roof',
                items: [rich('roof', ['Satisfactory', 'Monitor', 'Defect'])],
            },
        ] as TemplateSection[];
        const deviatingStandard: EditorRatingLevel[] = [
            { id: 'D', label: 'Defect', severity: 'significant', isDefect: true },
            { id: 'M', label: 'Monitor', severity: 'marginal' },
            { id: 'S', label: 'Satisfactory', severity: 'good' },
        ];
        expect(computePendingConfirm(follow, deviatingStandard)).toBe(false);
    });
});
