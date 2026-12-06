/**
 * Rating-model scheme v11.6, §9 — the save-time derivation and the
 * template-level flag are the two things the template editor must get
 * exactly right, because a wrong derivation silently rewrites an inspector's
 * words on every save.
 *
 * - An unmarked rich item follows the standard: its `ratingOptions` are the
 *   standard's level labels in order, whatever words it held in the editor.
 * - A marked item keeps its own words untouched, including `ratingCustom`.
 * - `ratingBackfillPendingConfirm` is passed through when the caller derived
 *   it (true or false); omitting it leaves the key off the payload, so an
 *   old save never clears a flag it did not compute.
 * - `ratingSystem.orderDeviationConfirmed` rides on the standard object.
 */
import { describe, it, expect } from 'vitest';
import { buildTemplatePayload, newRichItemSeed } from './template-edit-payload';
import type { RatingSystem, TemplateSection } from '~/components/template/types';

const STANDARD: RatingSystem = {
    name: 'Standard 5-Level',
    defaultLevelId: 'S',
    levels: [
        { id: 'S', label: 'Satisfactory', abbreviation: 'Sat', severity: 'good', isDefect: false },
        { id: 'M', label: 'Monitor', abbreviation: 'Mon', severity: 'marginal', isDefect: false },
        { id: 'D', label: 'Defect', abbreviation: 'Def', severity: 'significant', isDefect: true },
    ],
};

function sectionsWith(item: Record<string, unknown>): TemplateSection[] {
    return [{ id: 's1', title: 'Roof', items: [item as never] }];
}

function payloadItems(payload: Record<string, unknown>): Record<string, unknown>[] {
    return (payload.sections as Array<{ items: Record<string, unknown>[] }>)[0].items;
}

describe('buildTemplatePayload rating derivation', () => {
    it('derives an unmarked rich item from the standard labels', () => {
        const payload = buildTemplatePayload({
            propertyType: undefined,
            commercialSubtype: undefined,
            sections: sectionsWith({ id: 'a', label: 'Shingles', type: 'rich', ratingOptions: ['Inspected', 'Repair'] }),
            ratingSystem: STANDARD,
        });
        expect(payloadItems(payload)[0].ratingOptions).toEqual(['Satisfactory', 'Monitor', 'Defect']);
    });

    it('keeps a marked item’s own words and marker', () => {
        const payload = buildTemplatePayload({
            propertyType: undefined,
            commercialSubtype: undefined,
            sections: sectionsWith({
                id: 'a', label: 'Shingles', type: 'rich',
                ratingOptions: ['Good', 'Poor'],
                ratingCustom: { defectOptions: ['Poor'] },
            }),
            ratingSystem: STANDARD,
        });
        const item = payloadItems(payload)[0];
        expect(item.ratingOptions).toEqual(['Good', 'Poor']);
        expect(item.ratingCustom).toEqual({ defectOptions: ['Poor'] });
    });

    it('leaves non-rich items without ratingOptions', () => {
        const payload = buildTemplatePayload({
            propertyType: undefined,
            commercialSubtype: undefined,
            sections: sectionsWith({ id: 'a', label: 'Age', type: 'number' }),
            ratingSystem: STANDARD,
        });
        expect('ratingOptions' in payloadItems(payload)[0]).toBe(false);
    });

    it('passes the pending-confirm flag through when derived', () => {
        const base = {
            propertyType: undefined,
            commercialSubtype: undefined,
            sections: sectionsWith({ id: 'a', label: 'Shingles', type: 'rich' }),
            ratingSystem: STANDARD,
        };
        expect(buildTemplatePayload({ ...base, ratingBackfillPendingConfirm: true }).ratingBackfillPendingConfirm).toBe(true);
        expect(buildTemplatePayload({ ...base, ratingBackfillPendingConfirm: false }).ratingBackfillPendingConfirm).toBe(false);
        expect('ratingBackfillPendingConfirm' in buildTemplatePayload(base)).toBe(false);
    });

    it('carries orderDeviationConfirmed on the standard object', () => {
        const payload = buildTemplatePayload({
            propertyType: undefined,
            commercialSubtype: undefined,
            sections: sectionsWith({ id: 'a', label: 'Shingles', type: 'rich' }),
            ratingSystem: { ...STANDARD, orderDeviationConfirmed: true },
        });
        expect((payload.ratingSystem as { orderDeviationConfirmed?: boolean }).orderDeviationConfirmed).toBe(true);
        const plain = buildTemplatePayload({
            propertyType: undefined,
            commercialSubtype: undefined,
            sections: sectionsWith({ id: 'a', label: 'Shingles', type: 'rich' }),
            ratingSystem: STANDARD,
        });
        expect('orderDeviationConfirmed' in (plain.ratingSystem as Record<string, unknown>)).toBe(false);
    });

    // #479 — NC summary-page opt-in: only written when true, so absent stays
    // the ordinary case and older templates keep a clean schema.
    it('writes ncSummary only when the template opts in', () => {
        const base = {
            propertyType: undefined,
            commercialSubtype: undefined,
            sections: sectionsWith({ id: 'a', label: 'Shingles', type: 'rich' }),
            ratingSystem: STANDARD,
        };
        expect(buildTemplatePayload({ ...base, ncSummary: true }).ncSummary).toBe(true);
        expect('ncSummary' in buildTemplatePayload({ ...base, ncSummary: false })).toBe(false);
        expect('ncSummary' in buildTemplatePayload(base)).toBe(false);
    });

    // #556 — generic summary-page opt-in: the same write-only-when-true
    // rule as ncSummary, and the two flags are independent — opting into
    // one never writes the other.
    it('writes summaryPage only when the template opts in', () => {
        const base = {
            propertyType: undefined,
            commercialSubtype: undefined,
            sections: sectionsWith({ id: 'a', label: 'Shingles', type: 'rich' }),
            ratingSystem: STANDARD,
        };
        expect(buildTemplatePayload({ ...base, summaryPage: true }).summaryPage).toBe(true);
        expect('summaryPage' in buildTemplatePayload({ ...base, summaryPage: false })).toBe(false);
        expect('summaryPage' in buildTemplatePayload(base)).toBe(false);
        const both = buildTemplatePayload({ ...base, ncSummary: true, summaryPage: true });
        expect(both.ncSummary).toBe(true);
        expect(both.summaryPage).toBe(true);
    });
});

describe('newRichItemSeed', () => {
    it('seeds a new rich item from the template standard', () => {
        expect(newRichItemSeed(['Satisfactory', 'Monitor', 'Defect']).ratingOptions)
            .toEqual(['Satisfactory', 'Monitor', 'Defect']);
    });

    it('falls back to the five-word seed with no standard', () => {
        expect(newRichItemSeed([]).ratingOptions)
            .toEqual(['Inspected', 'Not Inspected', 'Not Present', 'Repair', 'Safety Hazard']);
    });
});
