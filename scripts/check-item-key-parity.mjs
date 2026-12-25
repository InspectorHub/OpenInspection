#!/usr/bin/env node
/**
 * Item-key parity gate (`gate -- item-key-parity`).
 *
 * -- WHAT THIS EXISTS FOR ---------------------------------------------------
 * SEVEN places in this repo decide what keys a template item has. Only two of
 * them fail loudly when they disagree: the TS interface (a compile error) and
 * the Zod union (a 400 naming the key). The other five discard silently -- a
 * key strips out in `stripRuntimeKeys`, never gets serialized on save, or is
 * simply not read by the report projection, and nothing anywhere says so.
 *
 * That is not hypothetical. `number` was on the authority type, in the Zod base
 * fields, in ITEM_KEYS and in SchemaItem -- and was NOT in the editor's own type
 * nor in the editor's save serializer. So authoring a `number` used to lose it,
 * with no error. This gate exists so the next key added does not repeat that.
 * (`number` itself was later deleted with the other retired template
 * settings, #523; RETIRED_KEYS below keeps it, and its section-level
 * siblings, from quietly coming back, and a declared skip naming a key the
 * authority no longer has is now a failure rather than a stale excuse.)
 *
 * -- WHY IT DOES NOT DEMAND BYTE-IDENTICAL MIRRORS --------------------------
 * `SchemaItem` reads a handful of the keys on purpose; the report does not need
 * `attributes`. Demanding equality would be wrong, not strict. So the rule is:
 * every mirror carries an explicit list of the keys it deliberately does not
 * want, and only an UNDECLARED absence fails. A declared gap is a decision; an
 * undeclared one is a bug.
 *
 * -- WHY MEMBERS ARE READ BY BRACE DEPTH, NOT BY INDENTATION ----------------
 * The seven files are indented four, two and ONE space respectively, and
 * `FormField.tsx` indents a nested object exactly as deep as the interface's
 * own members. An indentation rule reads `information` / `limitations` /
 * `defects` off the `tabs` object and reports three keys `TemplateItem` does
 * not have -- a gate failing on its own parser. Depth is the property that
 * actually distinguishes a member from a member of a member.
 *
 * Prints BOTH numbers -- authority keys and mirrors compared -- and names every
 * skipped key per mirror. Zero mirrors compared is a FAILURE: an empty result
 * reads as green.
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

/**
 * Keys each mirror deliberately does not carry, with the reason.
 * An entry here is a reviewed decision. Adding one to silence a real drift is
 * the misuse this file cannot prevent and review has to.
 */
const DECLARED_SKIPS = {
    'server/lib/validations/template.schema.ts': {
        ratingOptions: 'lives on RichItemSchema, not on the shared base fields',
        ratingCustom:  'lives on RichItemSchema, not on the shared base fields',
        tabs:          'lives on RichItemSchema',
        options:       'lives on the seven non-rich member schemas',
        type:          'the discriminator; declared per member',
    },
    'packages/field-ui/src/shared/structure-ops.ts': {},
    'app/lib/editor/serialize-template.ts': {},
    'app/components/template/types.ts': {},
    'packages/field-ui/src/components/form/FormField.tsx': {
        attributes:            'the field renderer draws one control; attributes are a panel',
        source:                'import provenance is an editor concern, not a render one',
        defaultRecommendation: 'rendered by the report, never by the input control',
        parentId:              'nesting is drawn by ItemList; a single field has no depth',
        ratingCustom:          'only rich items carry it; FormField returns null for rich items',
        richStash:             'parked rich data on a non-rich item; never drawn by the input control',
    },
    'server/services/inspection/report-schema-types.ts': {
        options:               'the report prints the answer, not the input constraints',
        attributes:            'projected separately by the attributes resolver',
        source:                'import provenance is never printed',
        required:              'a report shows what was answered, not what was mandatory',
        isSafety:              'severity comes from the rating level, not the item flag',
        defaultRecommendation: 'resolved per-defect, not per-item, in the projection',
        description:           'projected from the resolved tabs',
        richStash:              'the report prints the live item, never a payload stashed for a later type switch back to rich',
    },
};

/**
 * Template settings deleted in #523. They may not reappear as keys on any
 * authority surface: the only place these names still belong is the ingress
 * strip list in server/lib/validations/template-retired-keys.ts, which removes
 * them from older documents on arrival. `defaultScope` is deliberately not
 * scanned as a bare word across the repo -- the clone-last control has a
 * live prop of that name -- so the scan below is scoped to the files that
 * declare what keys a template section or item has, and to member-shaped
 * declarations inside them (see retiredKeyHits).
 */
export const RETIRED_KEYS = ['applicableTo', 'defaultScope', 'identifier', 'icon', 'number'];

const RETIRED_KEY_SURFACES = [
    'packages/field-ui/src/shared/template-schema.ts',
    'packages/field-ui/src/shared/structure-ops.ts',
    'packages/field-ui/src/data-source-types.ts',
    'packages/field-ui/src/hooks/inspection/types.ts',
    'app/components/template/types.ts',
    'app/lib/editor/serialize-template.ts',
    'app/lib/editor/template-edit-payload.ts',
    'app/components/portal/sections/report/types.ts',
    'server/lib/validations/template.schema.ts',
    'server/lib/validations/template-retired-keys.ts',
    'server/lib/validations/inspection/report-data.schema.ts',
    'server/services/inspection/report-schema-types.ts',
];

/**
 * Retired keys declared in one source text, as `key (line N)` strings.
 * Comments and string contents are blanked first: prose may still explain
 * the deletion, and member-shaped text inside a string literal
 * (`"{ icon: value }"`) is data, not a declaration. A quoted retired key
 * itself is kept when it sits where a key sits (followed by `:`, `?`, `]`
 * or `,`), so quoted/computed/allowlist declarations still count. The ingress strip list is the one allowed
 * declaration, so its two lines are removed before scanning that file.
 * Exported so a spec can prove it rejects and accepts.
 */
export function retiredKeyHits(src) {
    const clean = withoutCommentsOrStringContents(src)
        .replace(/const RETIRED_(?:SECTION|ITEM)_KEYS = \[[^\]]*\] as const;/g, '');
    const hits = [];
    for (const key of RETIRED_KEYS) {
        // Member-shaped only, wherever the member sits: an interface/zod
        // member or object key (quoted or not) after a brace, semicolon,
        // comma or line start — `{ ...; icon?: string }` and an inline
        // spread `{ icon: s.icon }` count, not just line-start members —
        // a computed key (`['icon'] =`, `["icon"]:`), an allowlist entry
        // alone on its line, or a serializer assignment. A bare quoted
        // 'number' is the numeric item TYPE, not the retired display-number
        // key, and must not trip this: it is a VALUE (`type: 'number'`,
        // `z.literal('number')`), never followed by the colon a key carries.
        const declaration = new RegExp(
            `(?:^|[{;,(])[ \\t]*['"]?${key}['"]?\\??[ \\t]*:`
            + `|\\[[ \\t]*['"]${key}['"][ \\t]*\\][ \\t]*[:=]`
            + `|^[ \\t]*['"]${key}['"],[ \\t]*$`
            + `|\\.${key}[ \\t]*=`,
            'gm',
        );
        for (const match of clean.matchAll(declaration)) {
            const line = clean.slice(0, match.index).split('\n').length;
            hits.push(`'${key}' (line ${line})`);
        }
    }
    return hits;
}

/** Source with comments blanked, so a brace inside prose cannot move the depth. */
function withoutComments(src) {
    return src
        .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
        .replace(/\/\/[^\n]*/g, (m) => ' '.repeat(m.length));
}

/**
 * Keywords after which an expression (so a regex literal) may follow, as
 * opposed to an identifier, after which `/` is division. `of`/`yield`/
 * `await` are contextual, but in the scanned modules they introduce an
 * operand far more often than they name a variable being divided.
 */
const REGEX_AFTER_KEYWORD = new Set([
    'await', 'case', 'default', 'delete', 'do', 'else', 'extends', 'in',
    'instanceof', 'new', 'of', 'return', 'throw', 'typeof', 'void', 'yield',
]);

/** Keywords whose parenthesised head is followed by a statement. */
const CONTROL_PAREN_KEYWORD = new Set(['catch', 'for', 'if', 'switch', 'while', 'with']);

/**
 * Source with comments and string-literal contents blanked (length and
 * newlines preserved, so line numbers hold). Template-literal `${...}`
 * expressions are code and stay. The one string kept verbatim is a quoted
 * retired key in key position — blanking it would blind the scan to
 * `'icon':`, `['icon']` and allowlist entries, which are declarations.
 *
 * Regex literals are blanked too, which means telling them from division:
 * a `/` opens a regex only where an expression may start — after an
 * operator, an opener, a keyword like `return`, a `${`, a statement
 * position — and is division after a value (identifier, number, string,
 * template, regex, `)`, `]`, an object literal's `}`, postfix `++`/`--`).
 * Without that context a `}` inside a regex in a template expression
 * (`${ /}/.test(s) ? { icon: 1 } : {} }`) read as the end of the
 * interpolation, and the declaration after it was blanked as template
 * text; a backtick or quote inside a plain regex swallowed the code
 * after it the same way.
 */
function withoutCommentsOrStringContents(src) {
    const out = src.split('');
    const blank = (i) => { if (i < out.length && out[i] !== '\n') out[i] = ' '; };
    // Whether a `/` here may open a regex literal (see above), the
    // immediately preceding token, and whether the next identifier is a
    // property name (`x.return` is a value, not the keyword).
    let regexAllowed = true;
    let prevToken = 'start';
    let prevIdentifier = null;
    let expectProperty = false;
    // One entry per open `(`: true for a control-flow head, whose `)` is
    // followed by a statement rather than continuing an expression.
    const parenStack = [];
    // One entry per open code `{`: a block's `}` returns to statement
    // position, an object literal's `}` is a value.
    const braceStack = [];
    // One entry per open template `${...}`: the brace-stack height at
    // entry, so a `}` at that height closes the interpolation and any
    // deeper `}` closes a brace opened inside it.
    const templateExprFrames = [];
    // Blank template text from `i` (just past a backtick or a closed
    // `${...}`) up to the closing backtick, or to the next `${`, whose
    // expression is code: push its frame and return just past the `${`.
    const blankTemplateText = (i) => {
        while (i < src.length && src[i] !== '`') {
            if (src[i] === '\\') { blank(i); blank(i + 1); i += 2; continue; }
            if (src[i] === '$' && src[i + 1] === '{') {
                blank(i); blank(i + 1);
                templateExprFrames.push(braceStack.length);
                regexAllowed = true;
                prevToken = '${';
                prevIdentifier = null;
                expectProperty = false;
                return i + 2;
            }
            blank(i); i += 1;
        }
        // A closed template literal is a value: a following `/` divides.
        regexAllowed = false;
        prevToken = 'value';
        prevIdentifier = null;
        expectProperty = false;
        return i + 1; // past the closing backtick (or EOF)
    };
    let i = 0;
    while (i < src.length) {
        const ch = src[i];
        const next = src[i + 1] ?? '';
        // Whitespace and comments change no lexical context: `if /*c*/ (`
        // is still a control head and `a /*c*/ / b` is still division.
        if (/\s/.test(ch)) { i += 1; continue; }
        if (ch === '/' && next === '/') {
            while (i < src.length && src[i] !== '\n') { blank(i); i += 1; }
            continue;
        }
        if (ch === '/' && next === '*') {
            blank(i); blank(i + 1); i += 2;
            while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) { blank(i); i += 1; }
            if (i < src.length) { blank(i); blank(i + 1); i += 2; }
            continue;
        }
        if (ch === "'" || ch === '"') {
            let j = i + 1;
            while (j < src.length && src[j] !== ch && src[j] !== '\n') {
                if (src[j] === '\\') j += 1;
                j += 1;
            }
            const content = src.slice(i + 1, j);
            const after = /^\s*(\S)/.exec(src.slice(j + 1))?.[1] ?? '';
            const keep = RETIRED_KEYS.includes(content) && '?:],'.includes(after);
            if (!keep) for (let k = i + 1; k < j; k += 1) blank(k);
            i = j + 1;
            regexAllowed = false;
            prevToken = 'value';
            prevIdentifier = null;
            expectProperty = false;
            continue;
        }
        if (ch === '`') { i = blankTemplateText(i + 1); continue; }
        if (ch === '/') {
            if (regexAllowed) {
                // Scan to the closing slash: escapes and `[...]` classes
                // may contain `/`, `}` and quotes without ending it.
                let j = i + 1;
                let inClass = false;
                while (j < src.length && src[j] !== '\n') {
                    if (src[j] === '\\') { j += 2; continue; }
                    if (src[j] === '[') inClass = true;
                    else if (src[j] === ']') inClass = false;
                    else if (src[j] === '/' && !inClass) break;
                    j += 1;
                }
                if (src[j] === '/') {
                    j += 1;
                    while (j < src.length && /[a-zA-Z]/.test(src[j])) j += 1; // flags
                    for (let k = i; k < j; k += 1) blank(k);
                    i = j;
                    regexAllowed = false;
                    prevToken = 'value';
                    prevIdentifier = null;
                    expectProperty = false;
                    continue;
                }
                // No closing slash on the line: not a regex after all, so
                // fall through and read it as the division operator.
            }
            i += next === '=' ? 2 : 1;
            regexAllowed = true;
            prevToken = 'operator';
            prevIdentifier = null;
            expectProperty = false;
            continue;
        }
        if (/[A-Za-z_$]/.test(ch)) {
            let j = i + 1;
            while (j < src.length && /[A-Za-z0-9_$]/.test(src[j])) j += 1;
            const identifier = src.slice(i, j);
            regexAllowed = !expectProperty && REGEX_AFTER_KEYWORD.has(identifier);
            prevToken = 'identifier';
            prevIdentifier = expectProperty ? null : identifier;
            expectProperty = false;
            i += identifier.length;
            continue;
        }
        if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(next))) {
            // A number is a value. Letters cover hex/exponent/BigInt
            // suffixes; a `.` joins only before a digit, so `1..toString`
            // still leaves the member dot to the property rule below.
            let j = i;
            while (j < src.length && /[0-9A-Za-z_]/.test(src[j])) j += 1;
            if (src[j] === '.' && /[0-9]/.test(src[j + 1] ?? '')) {
                j += 1;
                while (j < src.length && /[0-9A-Za-z_]/.test(src[j])) j += 1;
            }
            i = j;
            regexAllowed = false;
            prevToken = 'value';
            prevIdentifier = null;
            expectProperty = false;
            continue;
        }
        if (ch === '(') {
            parenStack.push(prevIdentifier !== null && CONTROL_PAREN_KEYWORD.has(prevIdentifier));
            regexAllowed = true;
            prevToken = '(';
            prevIdentifier = null;
            expectProperty = false;
            i += 1;
            continue;
        }
        if (ch === ')') {
            regexAllowed = parenStack.pop() ?? false;
            prevToken = ')';
            prevIdentifier = null;
            expectProperty = false;
            i += 1;
            continue;
        }
        if (ch === '[') {
            regexAllowed = true;
            prevToken = '[';
            prevIdentifier = null;
            expectProperty = false;
            i += 1;
            continue;
        }
        if (ch === ']') {
            regexAllowed = false;
            prevToken = 'value';
            prevIdentifier = null;
            expectProperty = false;
            i += 1;
            continue;
        }
        if (ch === '{') {
            // A brace after a statement head (`)`, `else`, `;`, a block),
            // a declaration name (`class X`, `interface S`) or an arrow is
            // a block or declaration body; after an operator, opener or
            // expression keyword (`return`, `case`) it is an object (or
            // type) literal. The distinction only decides what a `/`
            // after the matching `}` means.
            const block = prevIdentifier !== null
                ? !REGEX_AFTER_KEYWORD.has(prevIdentifier)
                    || ['do', 'else'].includes(prevIdentifier)
                : ['start', ')', '=>', ';', '{block', '}block'].includes(prevToken);
            braceStack.push(block ? 'block' : 'object');
            regexAllowed = true;
            prevToken = block ? '{block' : '{object';
            prevIdentifier = null;
            expectProperty = false;
            i += 1;
            continue;
        }
        if (ch === '}') {
            const frame = templateExprFrames[templateExprFrames.length - 1];
            if (frame !== undefined && braceStack.length === frame) {
                templateExprFrames.pop();
                blank(i);
                i = blankTemplateText(i + 1);
                continue;
            }
            const kind = braceStack.pop();
            regexAllowed = kind !== 'object';
            prevToken = kind === 'object' ? '}object' : '}block';
            prevIdentifier = null;
            expectProperty = false;
            i += 1;
            continue;
        }
        if ((ch === '+' && next === '+') || (ch === '-' && next === '-')) {
            // Prefix or postfix, the next token is an operand or an
            // operator, never a regex: `x++ / y` divides.
            regexAllowed = false;
            prevToken = 'value';
            prevIdentifier = null;
            expectProperty = false;
            i += 2;
            continue;
        }
        if (ch === '.' && next === '.' && src[i + 2] === '.') {
            regexAllowed = true; // spread: `[.../re/.source]`
            prevToken = 'operator';
            prevIdentifier = null;
            expectProperty = false;
            i += 3;
            continue;
        }
        if (ch === '?' && next === '.' && !/[0-9]/.test(src[i + 2] ?? '')) {
            regexAllowed = false;
            prevToken = '.';
            prevIdentifier = null;
            expectProperty = true;
            i += 2;
            continue;
        }
        if (ch === '.') {
            regexAllowed = false;
            prevToken = '.';
            prevIdentifier = null;
            expectProperty = true;
            i += 1;
            continue;
        }
        if (ch === '=' && next === '>') {
            regexAllowed = true;
            prevToken = '=>';
            prevIdentifier = null;
            expectProperty = false;
            i += 2;
            continue;
        }
        // Any other punctuation is an operator (or `#`/`@`, whose name
        // follows): an expression, so a regex, may come next.
        regexAllowed = true;
        prevToken = 'operator';
        prevIdentifier = null;
        expectProperty = ch === '#' || ch === '@';
        i += 1;
    }
    return out.join('');
}

/**
 * The DIRECT members of a `{ ... }` block that starts at `opener`.
 *
 * Walks braces so a nested object's members are read at depth 2 and skipped,
 * whatever the file's indentation happens to be.
 */
function directMembers(src, opener) {
    const clean = withoutComments(src);
    const start = clean.indexOf(opener);
    if (start < 0) return [];
    let depth = 0;
    let atMemberStart = false;
    const keys = [];
    for (let i = start + opener.length - 1; i < clean.length; i += 1) {
        const ch = clean[i];
        if (ch === '{' || ch === '(' || ch === '[') { depth += 1; atMemberStart = depth === 1; continue; }
        if (ch === '}' || ch === ')' || ch === ']') { depth -= 1; if (depth === 0) break; atMemberStart = false; continue; }
        if (ch === ';' || ch === ',' || ch === '\n') { atMemberStart = depth === 1; continue; }
        if (depth !== 1 || !atMemberStart) continue;
        if (/\s/.test(ch)) continue;
        const member = /^([A-Za-z][A-Za-z0-9]*)\s*\??\s*:/.exec(clean.slice(i));
        if (member) keys.push(member[1]);
        atMemberStart = false;
    }
    return keys;
}

/** Keys of the authority interface, in declaration order. */
function authorityKeys() {
    return directMembers(read('packages/field-ui/src/shared/template-schema.ts'), 'export interface TemplateItem {');
}

const MIRRORS = [
    {
        file: 'server/lib/validations/template.schema.ts',
        keys: () => directMembers(read('server/lib/validations/template.schema.ts'), 'const BaseItemFields = {'),
    },
    {
        file: 'packages/field-ui/src/shared/structure-ops.ts',
        keys: () => {
            const src = read('packages/field-ui/src/shared/structure-ops.ts');
            const body = /const ITEM_KEYS = new Set<string>\(\[([\s\S]*?)\]\);/.exec(src)?.[1] ?? '';
            return [...body.matchAll(/'([A-Za-z][A-Za-z0-9]*)'/g)].map((m) => m[1]);
        },
    },
    {
        // The save serializer builds the wire object key by key. A key it does
        // not name is a key the editor silently never saves, which is the exact
        // failure this gate was written after.
        file: 'app/lib/editor/serialize-template.ts',
        keys: () => {
            const src = withoutComments(read('app/lib/editor/serialize-template.ts'));
            const fn = /export function serializeItemForSave\([\s\S]*?\n\}/.exec(src)?.[0] ?? '';
            const seeded = /const base: Record<string, unknown> = \{([^}]*)\}/.exec(fn)?.[1] ?? '';
            return [...new Set([
                ...[...seeded.matchAll(/([A-Za-z][A-Za-z0-9]*)\s*:/g)].map((m) => m[1]),
                ...[...fn.matchAll(/\bbase\.([A-Za-z][A-Za-z0-9]*)\s*=/g)].map((m) => m[1]),
            ])];
        },
    },
    {
        file: 'app/components/template/types.ts',
        keys: () => directMembers(read('app/components/template/types.ts'), 'export interface TemplateItem {'),
    },
    {
        file: 'packages/field-ui/src/components/form/FormField.tsx',
        keys: () => directMembers(read('packages/field-ui/src/components/form/FormField.tsx'), 'export interface TemplateItem {'),
    },
    {
        file: 'server/services/inspection/report-schema-types.ts',
        keys: () => directMembers(read('server/services/inspection/report-schema-types.ts'), 'export interface SchemaItem {'),
    },
];

/** Pure comparator — exported so a spec can prove it rejects and accepts. */
export function compareKeySets({ authority, mirror }) {
    if (!authority || authority.length === 0) {
        throw new Error('authority key set is empty — the TemplateItem parser matched nothing');
    }
    if (!mirror.keys || mirror.keys.length === 0) {
        throw new Error(`mirror ${mirror.name} key set is empty — its parser matched nothing`);
    }
    const problems = [];
    const have = new Set(mirror.keys);
    const skips = mirror.skips ?? {};
    for (const key of authority) {
        if (have.has(key) || key in skips) continue;
        problems.push(`${mirror.name}: missing '${key}' with no declared reason`);
    }
    const known = new Set(authority);
    for (const key of mirror.keys) {
        if (!known.has(key)) problems.push(`${mirror.name}: has '${key}', which TemplateItem does not`);
    }
    // A skip for a key the authority no longer has is a stale excuse: it
    // reads as a reviewed decision and decides nothing. That is how the
    // retired `number`/`icon` skips outlived the fields they excused (#523).
    for (const key of Object.keys(skips)) {
        if (!known.has(key)) {
            problems.push(`${mirror.name}: declares a skip for '${key}', which TemplateItem does not have -- remove the stale skip`);
        }
    }
    for (const key of [...authority, ...mirror.keys, ...Object.keys(skips)]) {
        if (RETIRED_KEYS.includes(key)) {
            problems.push(`${mirror.name}: '${key}' is a retired template setting (#523) and must not come back`);
        }
    }
    return problems;
}

function main() {
    const authority = authorityKeys();
    const problems = [];
    let compared = 0;
    for (const mirror of MIRRORS) {
        let keys;
        try {
            keys = mirror.keys();
        } catch (err) {
            problems.push(`${mirror.file}: could not be read — ${err.message}`);
            continue;
        }
        const skips = DECLARED_SKIPS[mirror.file] ?? {};
        compared += 1;
        for (const [key, reason] of Object.entries(skips)) {
            console.log(`  skip  ${mirror.file}  '${key}'  — ${reason}`);
        }
        try {
            problems.push(...compareKeySets({ authority, mirror: { name: mirror.file, keys, skips } }));
        } catch (err) {
            problems.push(err.message);
        }
    }
    let retiredSurfaces = 0;
    for (const file of RETIRED_KEY_SURFACES) {
        let src;
        try {
            src = read(file);
        } catch (err) {
            problems.push(`${file}: could not be read for the retired-key scan -- ${err.message}`);
            continue;
        }
        retiredSurfaces += 1;
        for (const hit of retiredKeyHits(src)) {
            problems.push(`${file}: retired template setting ${hit} is declared again (#523)`);
        }
    }
    if (retiredSurfaces !== RETIRED_KEY_SURFACES.length) {
        problems.push(`retired-key scan read ${retiredSurfaces} of ${RETIRED_KEY_SURFACES.length} surfaces`);
    }
    // BOTH numbers, side by side, every run.
    console.log(`item-key-parity: ${authority.length} authority keys × ${compared} mirrors compared, ${retiredSurfaces} surfaces scanned for retired keys`);
    for (const p of problems) console.error(`FAIL: ${p}`);
    // A mirror that could not be read is its own failure, and a separate one:
    // "five of six agree" is not a pass, it is five sixths of an answer.
    if (compared !== MIRRORS.length) {
        console.error(`FAIL: compared ${compared} of ${MIRRORS.length} mirrors`);
        process.exit(1);
    }
    if (problems.length) process.exit(1);
    console.log('item-key-parity: OK');
}

if (process.argv[1] && process.argv[1].endsWith('check-item-key-parity.mjs')) main();
