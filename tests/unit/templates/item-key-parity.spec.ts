/**
 * Self-test for the item-key-parity gate.
 *
 * A gate that reports "0 problems" is indistinguishable from a gate whose
 * parser never matched anything. So this spec feeds the gate's own comparator
 * a shape it MUST reject, and a shape it MUST accept, before anyone trusts a
 * green run -- and pins the two empty-input cases that would otherwise read as
 * agreement with nothing.
 */
import { describe, it, expect } from 'vitest';
// @ts-expect-error -- a gate script is plain .mjs and ships no declarations;
// the comparator under test is the whole reason it is importable at all.
import { compareKeySets, retiredKeyHits } from '../../../scripts/check-item-key-parity.mjs';

describe('compareKeySets', () => {
    it('reports a key the mirror is missing and did not declare skipped', () => {
        const problems = compareKeySets({
            authority: ['id', 'label', 'parentId'],
            mirror: { name: 'ITEM_KEYS', keys: ['id', 'label'], skips: {} },
        });
        expect(problems).toHaveLength(1);
        expect(problems[0]).toContain('parentId');
    });

    it('accepts a missing key that carries an explicit reason', () => {
        // The positive control, and the whole point of the design: SchemaItem
        // reads a handful of the keys on purpose. A gate demanding all seven
        // mirrors be byte-identical would be wrong, not strict.
        const problems = compareKeySets({
            authority: ['id', 'label', 'parentId'],
            mirror: {
                name: 'SchemaItem', keys: ['id', 'label'],
                skips: { parentId: 'the report projection resolves depth separately' },
            },
        });
        expect(problems).toEqual([]);
    });

    it('reports a key the mirror has that the authority does not', () => {
        // Drift in the other direction is still drift.
        const problems = compareKeySets({
            authority: ['id', 'label'],
            mirror: { name: 'ITEM_KEYS', keys: ['id', 'label', 'ghost'], skips: {} },
        });
        expect(problems[0]).toContain('ghost');
    });

    it('treats an EMPTY authority key set as a failure, not as parity', () => {
        // An empty result reads as green. If the parser that extracts the
        // authority keys ever stops matching, every mirror trivially "agrees"
        // with nothing -- which is the failure mode this gate exists to have.
        expect(() => compareKeySets({
            authority: [],
            mirror: { name: 'ITEM_KEYS', keys: ['id'], skips: {} },
        })).toThrow(/authority key set is empty/i);
    });

    it('treats an EMPTY mirror key set as a failure too', () => {
        // Same failure wearing the other hat: a mirror whose parser stopped
        // matching would be missing every key, and reporting fourteen
        // "missing" lines hides the one fact that matters -- the reader broke.
        expect(() => compareKeySets({
            authority: ['id'],
            mirror: { name: 'SchemaItem', keys: [], skips: {} },
        })).toThrow(/key set is empty/i);
    });
});

describe('stale skips and retired keys (#523)', () => {
    it('reports a declared skip for a key the authority no longer has', () => {
        // How the retired `number`/`icon` skips outlived the fields: the
        // authority dropped them, the excuse stayed, and nothing complained.
        const problems = compareKeySets({
            authority: ['id', 'label'],
            mirror: { name: 'FormField', keys: ['id', 'label'], skips: { ghost: 'drawn elsewhere' } },
        });
        expect(problems.some((p: string) => p.includes('stale skip'))).toBe(true);
    });

    it('reports a retired key even when every mirror agrees on it', () => {
        const problems = compareKeySets({
            authority: ['id', 'label', 'number'],
            mirror: { name: 'ITEM_KEYS', keys: ['id', 'label', 'number'], skips: {} },
        });
        expect(problems.some((p: string) => p.includes('retired'))).toBe(true);
    });

    it('retiredKeyHits flags member, allowlist and assignment declarations', () => {
        expect(retiredKeyHits('interface S {\n  icon?: string;\n}')).toHaveLength(1);
        expect(retiredKeyHits("const SECTION_KEYS = [\n    'applicableTo',\n];")).toHaveLength(1);
        expect(retiredKeyHits('base.number = item.number;')).toHaveLength(1);
        expect(retiredKeyHits('  defaultScope: z.string(),')).toHaveLength(1);
    });

    it('retiredKeyHits flags quoted, computed and mid-line declarations', () => {
        expect(retiredKeyHits("interface S {\n  'icon'?: string;\n}")).toHaveLength(1);
        expect(retiredKeyHits('interface S {\n  "identifier": string;\n}')).toHaveLength(1);
        expect(retiredKeyHits("base['icon'] = item.icon;")).toHaveLength(1);
        expect(retiredKeyHits('const x = { ["number"]: 1 };')).toHaveLength(1);
        // Mid-line members: a one-line type literal and an inline spread.
        expect(retiredKeyHits('type S = { id: string; icon?: string };')).toHaveLength(1);
        expect(retiredKeyHits('const s = { ...(x ? { icon: x.icon } : {}) };')).toHaveLength(1);
        expect(retiredKeyHits('const s = { id, applicableTo: x };')).toHaveLength(1);
    });

    it('retiredKeyHits accepts prose, the strip list, and the numeric item type', () => {
        // The deletion may be explained in comments; the ingress strip list
        // is the one allowed declaration; 'number' as an item TYPE is live.
        expect(retiredKeyHits('// icon and number were deleted in #523\nconst x = 1;')).toEqual([]);
        expect(retiredKeyHits("const RETIRED_SECTION_KEYS = ['applicableTo', 'icon'] as const;")).toEqual([]);
        expect(retiredKeyHits("type: z.literal('number'),")).toEqual([]);
        expect(retiredKeyHits("const ITEM_TYPES = ['rich', 'number'] as const;")).toEqual([]);
        // The numeric type as a value, mid-line and in a switch, is not a key.
        expect(retiredKeyHits("const x = { type: 'number', label: 'Age' };")).toEqual([]);
        expect(retiredKeyHits("switch (t) { case 'number': break; }")).toEqual([]);
    });

    it('retiredKeyHits ignores member-shaped text inside string literals', () => {
        // Data, not a declaration — in every quote style, and with a
        // comment marker inside the string. A quoted retired key in key
        // position is still a declaration (asserted above).
        expect(retiredKeyHits('const text = "{ icon: value }";')).toEqual([]);
        expect(retiredKeyHits("const text = '{ icon: value }';")).toEqual([]);
        expect(retiredKeyHits('const text = `{ icon: value }`;')).toEqual([]);
        expect(retiredKeyHits('const text = "a // icon: b"; const o = { label: 1 };')).toEqual([]);
        // But code inside a template expression is code.
        expect(retiredKeyHits('const text = `x ${ { icon: 1 } } y`;')).toHaveLength(1);
    });

    it('retiredKeyHits does not let a regex literal close a template expression', () => {
        // A `}` inside a regex in `${...}` is regex text, not the end of
        // the interpolation: reading it as the end blanked the rest of
        // the expression as template text, declaration included. The
        // same applied to a backtick or quote inside a plain regex.
        expect(retiredKeyHits('const t = `${ /}/.test(s) ? { icon: 1 } : {} }`;')).toHaveLength(1);
        expect(retiredKeyHits('const t = `${ /[}]/.test(s) ? { icon: 1 } : {} }`;')).toHaveLength(1);
        expect(retiredKeyHits('const t = `${ x && /}/.test(s) && { icon: 1 } }`;')).toHaveLength(1);
        expect(retiredKeyHits('const re = /`/; const o = { icon: 1 };')).toHaveLength(1);
        expect(retiredKeyHits("const re = /'/; const o = { icon: 1 };")).toHaveLength(1);
        // Member-shaped text inside a regex is data, like inside a string.
        expect(retiredKeyHits('const re = /{ icon: 1 }/;')).toEqual([]);
    });

    it('retiredKeyHits still reads a slash after a value as division', () => {
        // The other direction of the same distinction: blanking from a
        // division slash to the next one would swallow the declaration
        // between them. Each case puts one there on purpose.
        expect(retiredKeyHits('const x = a / b; const o = { icon: 1 }; const y = c / d;')).toHaveLength(1);
        expect(retiredKeyHits('const t = `${ a / b + c / d, { icon: 1 } }`;')).toHaveLength(1);
        expect(retiredKeyHits('const x = (a + b) / c; const o = { icon: 1 }; const y = d / e;')).toHaveLength(1);
        expect(retiredKeyHits('let x = a++ / b; const o = { icon: 1 }; const y = c / d;')).toHaveLength(1);
    });

    it('retiredKeyHits reads `of` as a variable outside a for-of head', () => {
        // `of` is a keyword only in `for (... of ...)`; as a variable name
        // a slash after it divides, and blanking from that slash to the
        // next one would swallow the declaration between them.
        expect(retiredKeyHits('const of = 8; const x = of / 2; base.icon = item.icon; const y = 3 / 4;')).toHaveLength(1);
        expect(retiredKeyHits('for (of = 8; of / 2 < 9; of++) { base.icon = 1; } const y = 3 / 4;')).toHaveLength(1);
        // The genuine keyword still introduces an operand, regex included,
        // and the binding may itself be named `of`.
        expect(retiredKeyHits('for (const x of /}/.source) { const o = { icon: 1 }; }')).toHaveLength(1);
        expect(retiredKeyHits('for (const of of xs) { base.icon = 1; }')).toHaveLength(1);
        expect(retiredKeyHits('for await (const x of xs) /}/.test(s); const o = { icon: 1 };')).toHaveLength(1);
        // Destructuring bindings too: after a pattern's `]` or `}` the
        // `of` is still the keyword, so a regex after it is data -- and a
        // declaration after that regex is still seen.
        expect(retiredKeyHits('for (const [a] of /{ icon: 1 }/.source) {}')).toEqual([]);
        expect(retiredKeyHits('for (const { a } of /{ icon: 1 }/.source) {}')).toEqual([]);
        expect(retiredKeyHits('for ([a] of /}/.source) { const o = { icon: 1 }; }')).toHaveLength(1);
        // Comments may sit between `for`, `await` and the head's `(`.
        expect(retiredKeyHits('for /*c*/ await /*c*/ (const [a] of /{ icon: 1 }/.source) {}')).toEqual([]);
    });

    it('retiredKeyHits tells a non-null assertion from prefix negation', () => {
        // Postfix `!` is a value, so the slash after it divides; reading it
        // as prefix negation blanked through the next slash and hid the
        // declaration between them.
        expect(retiredKeyHits('const x = total! / count; base.icon = item.icon; const y = 3 / 4;')).toHaveLength(1);
        expect(retiredKeyHits('const x = f()! / count; base.icon = 1; const y = 3 / 4;')).toHaveLength(1);
        // Prefix negation still introduces an operand: a regex after it is
        // blanked as data, member-shaped text inside it included.
        expect(retiredKeyHits('const ok = !/pattern/.test(s); const o = { icon: 1 };')).toHaveLength(1);
        expect(retiredKeyHits('const ok = !/{ icon: 1 }/.test(s);')).toEqual([]);
        expect(retiredKeyHits('if (x) !/}/.test(s); const o = { icon: 1 };')).toHaveLength(1);
    });
});
