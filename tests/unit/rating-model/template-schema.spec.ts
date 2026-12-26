/**
 * Rating-model scheme v11.6 (§1) — the new template-schema fields must pass
 * the strict validators, and the strictness that rejects unknown keys must
 * still hold (negative control).
 */
import { describe, it, expect } from 'vitest';
import { TemplateSchemaV2Schema } from '../../../server/lib/validations/template.schema';

const baseTemplate = {
    schemaVersion: 2,
    sections: [
        {
            id: 's1',
            title: 'Roof',
            items: [
                {
                    id: 'roof',
                    label: 'Roof covering',
                    type: 'rich',
                    ratingOptions: ['Satisfactory', 'Defect'],
                    tabs: { information: [], limitations: [], defects: [] },
                },
            ],
        },
    ],
};

describe('rating-model template schema fields', () => {
    it('accepts ratingCustom on a rich item', () => {
        const parsed = TemplateSchemaV2Schema.safeParse({
            ...baseTemplate,
            sections: [
                {
                    ...baseTemplate.sections[0],
                    items: [
                        {
                            ...baseTemplate.sections[0].items[0],
                            ratingCustom: {
                                defectOptions: ['Defect'],
                                pendingDefectReview: ['Repair'],
                                orderDeviationConfirmed: true,
                            },
                        },
                    ],
                },
            ],
        });
        expect(parsed.success).toBe(true);
    });

    it('accepts nonDefectOptions, the owner-unchecked defect words', () => {
        const parsed = TemplateSchemaV2Schema.safeParse({
            ...baseTemplate,
            sections: [{
                ...baseTemplate.sections[0],
                items: [{
                    ...baseTemplate.sections[0].items[0],
                    ratingCustom: { nonDefectOptions: ['Defect'] },
                }],
            }],
        });
        expect(parsed.success).toBe(true);
    });

    it('rejects a word in both nonDefectOptions and defectOptions', () => {
        const parsed = TemplateSchemaV2Schema.safeParse({
            ...baseTemplate,
            sections: [{
                ...baseTemplate.sections[0],
                items: [{
                    ...baseTemplate.sections[0].items[0],
                    ratingCustom: {
                        defectOptions: ['Repair'],
                        nonDefectOptions: ['repair'],
                    },
                }],
            }],
        });
        expect(parsed.success).toBe(false);
        if (!parsed.success) {
            expect(parsed.error.issues.some(i => /both nonDefectOptions and defectOptions/.test(i.message))).toBe(true);
        }
    });

    it('rejects a word in both nonDefectOptions and pendingDefectReview', () => {
        const parsed = TemplateSchemaV2Schema.safeParse({
            ...baseTemplate,
            sections: [{
                ...baseTemplate.sections[0],
                items: [{
                    ...baseTemplate.sections[0].items[0],
                    ratingCustom: {
                        pendingDefectReview: ['Repair'],
                        nonDefectOptions: ['Repair'],
                    },
                }],
            }],
        });
        expect(parsed.success).toBe(false);
    });

    it('accepts ratingBackfillPendingConfirm and ratingSystem.orderDeviationConfirmed', () => {
        const parsed = TemplateSchemaV2Schema.safeParse({
            ...baseTemplate,
            ratingBackfillPendingConfirm: true,
            ratingSystem: {
                name: 'Standard 5-Level',
                defaultLevelId: 'S',
                orderDeviationConfirmed: true,
                levels: [
                    { id: 'S', label: 'Satisfactory', severity: 'good' },
                    { id: 'D', label: 'Defect', severity: 'significant', isDefect: true },
                ],
            },
        });
        expect(parsed.success).toBe(true);
    });

    it('still rejects unknown keys on a rich item (strictness preserved)', () => {
        const parsed = TemplateSchemaV2Schema.safeParse({
            ...baseTemplate,
            sections: [
                {
                    ...baseTemplate.sections[0],
                    items: [{ ...baseTemplate.sections[0].items[0], ratingBogus: true }],
                },
            ],
        });
        expect(parsed.success).toBe(false);
        if (!parsed.success) {
            expect(parsed.error.issues[0].message).toMatch(/Unrecognized key/);
        }
    });

    // #479 — NC summary-page opt-in: accepted at the top level, absent by
    // default, and still refused when it is not a boolean.
    it('accepts ncSummary as a top-level opt-in', () => {
        expect(TemplateSchemaV2Schema.safeParse({ ...baseTemplate, ncSummary: true }).success).toBe(true);
        const absent = TemplateSchemaV2Schema.safeParse(baseTemplate);
        expect(absent.success).toBe(true);
        if (absent.success) expect(absent.data.ncSummary).toBeUndefined();
        expect(TemplateSchemaV2Schema.safeParse({ ...baseTemplate, ncSummary: 'yes' }).success).toBe(false);
    });

    // #556 — generic summary-page opt-in: same shape as ncSummary, and
    // independent of it — both flags on at once must still parse.
    it('accepts summaryPage as a top-level opt-in', () => {
        expect(TemplateSchemaV2Schema.safeParse({ ...baseTemplate, summaryPage: true }).success).toBe(true);
        const absent = TemplateSchemaV2Schema.safeParse(baseTemplate);
        expect(absent.success).toBe(true);
        if (absent.success) expect(absent.data.summaryPage).toBeUndefined();
        expect(TemplateSchemaV2Schema.safeParse({ ...baseTemplate, summaryPage: 'yes' }).success).toBe(false);
        expect(TemplateSchemaV2Schema.safeParse({ ...baseTemplate, ncSummary: true, summaryPage: true }).success).toBe(true);
    });
});
