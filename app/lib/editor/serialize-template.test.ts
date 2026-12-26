/**
 * The editor's save serializer builds each item key-by-key. A key it does not
 * name is not sent -- which is how `number` was quietly lost on every save.
 * This spec pins parentId to the wire before it can join it.
 */
import { describe, it, expect } from 'vitest';
import { serializeItemForSave } from './serialize-template';

describe('serializeItemForSave', () => {
    it('sends parentId when the item is nested', () => {
        const out = serializeItemForSave({
            id: 'a1', label: 'Fully adhered', type: 'boolean', parentId: 'a',
        });
        expect(out.parentId).toBe('a');
    });

    it('sends an explicit null when the item was un-nested', () => {
        // Omitting the key on un-nest would leave the stored document's old
        // parentId in place: the author drags an item out, saves, reloads, and
        // it is nested again with nothing to explain why.
        expect(serializeItemForSave({ id: 'a', label: 'A', type: 'boolean', parentId: null }).parentId)
            .toBe(null);
    });

    it('omits the key entirely on a template that never nested anything', () => {
        // Positive control, and it protects every stored flat template from
        // growing a key on its next save.
        expect('parentId' in serializeItemForSave({ id: 'a', label: 'A', type: 'boolean' }))
            .toBe(false);
    });
});

describe('serializeItemForSave rating derivation (scheme v11.6, §9)', () => {
    const standard = ['Satisfactory', 'Monitor', 'Defect'];

    it('derives an unmarked rich item from the standard labels', () => {
        const out = serializeItemForSave(
            { id: 'a', label: 'Shingles', type: 'rich', ratingOptions: ['Inspected', 'Repair'] },
            standard,
        );
        expect(out.ratingOptions).toEqual(standard);
    });

    it('keeps a marked item’s own words', () => {
        const out = serializeItemForSave(
            {
                id: 'a', label: 'Shingles', type: 'rich',
                ratingOptions: ['Good', 'Poor'],
                ratingCustom: { defectOptions: ['Poor'] },
            },
            standard,
        );
        expect(out.ratingOptions).toEqual(['Good', 'Poor']);
        expect(out.ratingCustom).toEqual({ defectOptions: ['Poor'] });
    });

    it('without a standard keeps the item’s own words', () => {
        const out = serializeItemForSave(
            { id: 'a', label: 'Shingles', type: 'rich', ratingOptions: ['Inspected', 'Repair'] },
        );
        expect(out.ratingOptions).toEqual(['Inspected', 'Repair']);
    });

    it('without a standard or words still falls back to ["Inspected"]', () => {
        const out = serializeItemForSave({ id: 'a', label: 'Shingles', type: 'rich' });
        expect(out.ratingOptions).toEqual(['Inspected']);
    });
});

describe('serializeItemForSave rich stash (#481 preserve-only)', () => {
    const tabs = {
        information: [{ id: 'c1', title: 'Note', comment: 'All good', default: false }],
        limitations: [],
        defects: [{ id: 'c2', title: 'Cracked', category: 'safety', location: 'Roof', comment: 'Crack', photos: [], default: false }],
    };
    const wireTabs = {
        information: [{ id: 'c1', title: 'Note', comment: 'All good', default: false }],
        limitations: [],
        defects: [{ id: 'c2', title: 'Cracked', category: 'safety', location: 'Roof', comment: 'Crack', photos: [], default: false }],
    };

    it('stashes the tabs of a non-rich item that still carries them live', () => {
        // The bug: switching rich → text kept the tabs in memory but the save
        // dropped them, and the server rejected them at the top level.
        const out = serializeItemForSave({ id: 'a', label: 'Shingles', type: 'text', tabs });
        expect('tabs' in out).toBe(false);
        expect('ratingOptions' in out).toBe(false);
        expect(out.richStash).toEqual({ tabs: wireTabs });
    });

    it('stashes a marked item’s own words and marker with the tabs', () => {
        const out = serializeItemForSave({
            id: 'a', label: 'Shingles', type: 'text', tabs,
            ratingOptions: ['Good', 'Poor'],
            ratingCustom: { defectOptions: ['Poor'] },
        });
        expect(out.richStash).toEqual({
            tabs: wireTabs,
            ratingCustom: { defectOptions: ['Poor'] },
            ratingOptions: ['Good', 'Poor'],
        });
    });

    it('does not stash an unmarked item’s words — the standard re-derives them', () => {
        // Stashing them would freeze words the standard has since moved past;
        // only the tabs are irreplaceable here.
        const out = serializeItemForSave({
            id: 'a', label: 'Shingles', type: 'text', tabs,
            ratingOptions: ['Satisfactory', 'Monitor', 'Defect'],
        });
        expect(out.richStash).toEqual({ tabs: wireTabs });
    });

    it('carries a stored stash forward unchanged when the item has no live data', () => {
        // The save+reload shape: a template loaded from storage as non-rich
        // with a stash, saved again without ever switching type.
        const out = serializeItemForSave({ id: 'a', label: 'Shingles', type: 'text', richStash: { tabs } });
        expect(out.richStash).toEqual({ tabs: wireTabs });
    });

    it('live data wins over a carried stash', () => {
        const staleTabs = {
            information: [{ id: 'c0', title: 'Old', comment: 'Stale', default: false }],
            limitations: [],
            defects: [],
        };
        const out = serializeItemForSave({
            id: 'a', label: 'Shingles', type: 'text', tabs, richStash: { tabs: staleTabs },
        });
        expect(out.richStash).toEqual({ tabs: wireTabs });
    });

    it('never writes a stash for a rich item, even when one is present in memory', () => {
        const out = serializeItemForSave({
            id: 'a', label: 'Shingles', type: 'rich',
            ratingOptions: ['Good', 'Poor'],
            ratingCustom: { defectOptions: ['Poor'] },
            tabs, richStash: { tabs },
        });
        expect('richStash' in out).toBe(false);
        expect(out.tabs).toEqual(wireTabs);
    });

    it('stashes for boolean and date too, not only for types with options', () => {
        const out = serializeItemForSave({ id: 'a', label: 'Shingles', type: 'boolean', tabs });
        expect(out.richStash).toEqual({ tabs: wireTabs });
    });

    it('writes no stash at all when there is nothing worth keeping', () => {
        const out = serializeItemForSave({ id: 'a', label: 'Shingles', type: 'text' });
        expect('richStash' in out).toBe(false);
        expect('tabs' in out).toBe(false);
    });
});

describe('serializeItemForSave default scope', () => {
    it('writes a when-satisfactory scope and the abbrev, and omits an always scope', () => {
        const out = serializeItemForSave({
            id: 'a', label: 'Roof', type: 'rich',
            tabs: {
                information: [
                    { id: 'c1', title: 'Condition', comment: 'Fine.', default: true, defaultWhen: 'when-satisfactory', abbrev: 'cond' },
                    { id: 'c2', title: 'Scope', comment: 'Visual only.', default: true, defaultWhen: 'always' },
                    { id: 'c3', title: 'Off', comment: 'Nope.', default: false, defaultWhen: 'when-satisfactory' },
                ],
                limitations: [],
                defects: [{ id: 'd1', title: 'Cracked', category: 'safety', location: '', comment: 'Crack', photos: [], default: true, defaultWhen: 'when-satisfactory', abbrev: 'crk' }],
            },
        });
        const tabs = out.tabs as { information: Array<Record<string, unknown>>; defects: Array<Record<string, unknown>> };
        expect(tabs.information[0]).toMatchObject({ default: true, defaultWhen: 'when-satisfactory', abbrev: 'cond' });
        expect('defaultWhen' in tabs.information[1]).toBe(false);
        expect('defaultWhen' in tabs.information[2]).toBe(false);
        expect(tabs.defects[0]).toMatchObject({ defaultWhen: 'when-satisfactory', abbrev: 'crk' });
    });
});
