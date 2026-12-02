/**
 * Rating-model scheme v11.6, §9 — the standard an import generates.
 *
 * The five-word vocabulary maps through the §9 special case; any other
 * vocabulary goes through the generic §8 keyword rules. A deviating order
 * is reported, not silently fixed; a template with no rich items gets no
 * standard; an already-embedded standard is left alone.
 */
import { describe, it, expect } from 'vitest';
import { attachImportedStandard, RATING_ORDER_DEVIATION_WARNING } from '../../../server/lib/migration-intake/imported-standard';
import type { TemplateSchemaV2 } from '../../../packages/field-ui/src/shared/template-schema';

function schemaWithWords(wordSets: string[][]): TemplateSchemaV2 {
    return {
        schemaVersion: 2,
        sections: [{
            id: 's1',
            title: 'S',
            items: wordSets.map((words, i) => ({
                id: `i${i + 1}`,
                label: `Item ${i + 1}`,
                type: 'rich' as const,
                ratingOptions: words,
                tabs: { defects: [], information: [], limitations: [] },
            })),
        }],
    };
}

describe('attachImportedStandard (§9)', () => {
    it('maps the five-word vocabulary through the special case, in order', () => {
        const { schema, orderDeviates } = attachImportedStandard(schemaWithWords([
            ['Inspected', 'Not Inspected', 'Not Present', 'Repair', 'Safety Hazard'],
        ]));
        expect(orderDeviates).toBe(false);
        expect(schema.ratingSystem?.name).toBe('Imported');
        expect(schema.ratingSystem?.levels).toEqual([
            { id: 'Inspected', label: 'Inspected', abbreviation: 'INS', color: '#22c55e', severity: 'good', isDefect: false },
            { id: 'Not Inspected', label: 'Not Inspected', abbreviation: 'NI' },
            { id: 'Not Present', label: 'Not Present', abbreviation: 'NP' },
            { id: 'Repair', label: 'Repair', abbreviation: 'REP', color: '#f43f5e', severity: 'significant', isDefect: true, pausesAdvance: true },
            { id: 'Safety Hazard', label: 'Safety Hazard', abbreviation: 'SH', color: '#f43f5e', severity: 'significant', isDefect: true, pausesAdvance: true },
        ]);
    });

    it('maps a generic vocabulary through the §8 keyword rules', () => {
        const { schema, orderDeviates } = attachImportedStandard(schemaWithWords([
            ['Good', 'Fair', 'Poor'],
        ]));
        expect(orderDeviates).toBe(false);
        expect(schema.ratingSystem?.levels).toEqual([
            { id: 'Good', label: 'Good', abbreviation: 'GOO', color: '#22c55e', severity: 'good', isDefect: false, pausesAdvance: false },
            { id: 'Fair', label: 'Fair', abbreviation: 'FAI', color: '#f59e0b', severity: 'marginal', isDefect: false, pausesAdvance: true },
            { id: 'Poor', label: 'Poor', abbreviation: 'POO', color: '#f43f5e', severity: 'significant', isDefect: true, pausesAdvance: true },
        ]);
    });

    it('reports a reversed vocabulary instead of silently fixing it', () => {
        const { schema, orderDeviates } = attachImportedStandard(schemaWithWords([
            ['Poor', 'Fair', 'Good'],
        ]));
        expect(orderDeviates).toBe(true);
        expect(RATING_ORDER_DEVIATION_WARNING.code).toBe('RATING_ORDER_DEVIATION');
        // Words are kept verbatim — only the order is flagged.
        expect(schema.ratingSystem?.levels.map((l) => l.label)).toEqual(['Poor', 'Fair', 'Good']);
        expect(schema.ratingSystem?.orderDeviationConfirmed).toBeUndefined();
    });

    it('leaves a template with no rich items without a standard', () => {
        const input: TemplateSchemaV2 = {
            schemaVersion: 2,
            sections: [{ id: 's1', title: 'S', items: [{ id: 't1', label: 'Note', type: 'textarea' }] }],
        };
        const { schema, orderDeviates } = attachImportedStandard(input);
        expect(orderDeviates).toBe(false);
        expect(schema.ratingSystem).toBeUndefined();
    });

    it('leaves an already-embedded standard alone', () => {
        const input = schemaWithWords([['Good', 'Bad']]);
        const embedded = { name: 'Mine', levels: [{ id: 'Good', label: 'Good' }] };
        const { schema, orderDeviates } = attachImportedStandard({ ...input, ratingSystem: embedded });
        expect(orderDeviates).toBe(false);
        expect(schema.ratingSystem).toEqual(embedded);
    });

    it('generates from the most common vocabulary when items differ', () => {
        const { schema } = attachImportedStandard(schemaWithWords([
            ['Good', 'Fair', 'Poor'],
            ['Good', 'Fair', 'Poor'],
            ['Inspected', 'Not Inspected', 'Not Present', 'Repair', 'Safety Hazard'],
        ]));
        expect(schema.ratingSystem?.levels.map((l) => l.label)).toEqual(['Good', 'Fair', 'Poor']);
    });
});
