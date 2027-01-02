/**
 * Static import graph over the tracked TypeScript sources, shared by the
 * architecture ratchet gate. Regex-based on purpose: it answers census
 * questions (how many edges cross a boundary, how large is the largest
 * cycle, which module has the most importers), not type questions, and a
 * full TypeScript program is the one pass this repo has measured as
 * unaffordable for a gate. Multiline imports are matched; `import type`
 * edges are marked so value-only and value+type graphs can both be built.
 */
import { execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';

export function trackedSources(root) {
    const out = execSync('git ls-files --cached --others --exclude-standard -z', {
        cwd: root, encoding: 'buffer', maxBuffer: 64 * 1024 * 1024,
    }).toString('utf8').split('\0').filter(Boolean);
    return out.filter((f) => /\.(ts|tsx)$/.test(f) && existsSync(join(root, f)));
}

const ALIASES = [
    [/^~\//, 'app/'],
    [/^@core\/domain\/?/, 'packages/domain/src/'],
    [/^@core\/shared-ui\/?/, 'packages/shared-ui/src/'],
    [/^@core\/field-ui\/?/, 'packages/field-ui/src/'],
    [/^@core\/hub-ui\/?/, 'packages/hub-ui/src/'],
    [/^@core\/offline-package\/?/, 'packages/offline-package/'],
    [/^@core\/data-package\/?/, 'packages/data-package/'],
    [/^@inspectorhub\/shared-ui\/?/, 'packages/shared-ui/src/'],
];

function resolveSpecifier(fromFile, spec, fileSet) {
    let base = null;
    if (spec.startsWith('.')) base = normalize(join(dirname(fromFile), spec)).replaceAll('\\', '/');
    else {
        for (const [re, prefix] of ALIASES) {
            if (re.test(spec)) { base = spec.replace(re, prefix); break; }
        }
        if (base === null) return null; // external package
        if (base.endsWith('/')) base = base.slice(0, -1);
        if (!base.includes('.')) { /* fall through to extension search */ }
    }
    const candidates = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`];
    // Alias roots with no subpath land on the package index.
    if (base === 'packages/shared-ui/src' || base === 'packages/field-ui/src' || base === 'packages/hub-ui/src') {
        candidates.push(`${base}/index.ts`);
    }
    return candidates.find((c) => fileSet.has(c)) ?? null;
}

/**
 * Blank out comments, respecting line comments, string/template literals
 * and regex literals: a `/*` inside a `//` comment (e.g. a
 * `/api/platform/*` path) must not open a block comment that swallows the
 * imports after it, a comment opener inside a string is data, and a regex
 * containing comment or quote characters must not be misread.
 * Comment bytes become spaces (newlines kept) so offsets and line
 * anchors survive.
 *
 * Regex vs division is decided from the previous significant token, the
 * standard lexer heuristic: a `/` opens a regex only where an expression
 * can start (after an operator, opener, comma, or a keyword like
 * `return`), never after an identifier, literal, `)`, `]` or `}`.
 */
const REGEX_ALLOWED_AFTER_WORD = new Set([
    'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void',
    'case', 'do', 'else', 'yield', 'await', 'throw',
]);

export function stripComments(text) {
    const out = text.split('');
    let i = 0;
    // Previous significant token in code position: 'value' (identifier,
    // literal, closer) means `/` is division; anything else allows regex.
    let prev = 'operator';
    const blank = (from, to) => {
        for (let k = from; k < to; k += 1) if (text[k] !== '\n') out[k] = ' ';
    };
    // Scan a template literal starting at the backtick; `${}` substitutions
    // re-enter code scanning so nested templates/strings stay balanced.
    function scanTemplate() {
        i += 1; // opening backtick
        while (i < text.length) {
            if (text[i] === '\\') { i += 2; continue; }
            if (text[i] === '`') { i += 1; prev = 'value'; return; }
            if (text[i] === '$' && text[i + 1] === '{') {
                i += 2; prev = 'operator';
                scanCode(1);
                continue;
            }
            i += 1;
        }
        prev = 'value';
    }
    // Scan code. With braceDepth > 0, returns after the matching `}` of a
    // template substitution (consuming it).
    function scanCode(braceDepth) {
        while (i < text.length) {
            const c = text[i];
            const next = text[i + 1];
            if (c === '/' && next === '/') {
                const from = i;
                while (i < text.length && text[i] !== '\n') i += 1;
                blank(from, i);
            } else if (c === '/' && next === '*') {
                const from = i;
                i += 2;
                while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1;
                i = Math.min(i + 2, text.length);
                blank(from, i);
            } else if (c === "'" || c === '"') {
                i += 1;
                while (i < text.length && text[i] !== c && text[i] !== '\n') {
                    if (text[i] === '\\') i += 1;
                    i += 1;
                }
                i += 1;
                prev = 'value';
            } else if (c === '`') {
                scanTemplate();
            } else if (c === '/' && prev !== 'value') {
                // Regex literal: consume to the closing slash, honouring
                // escapes and character classes ([/] does not close).
                i += 1;
                let inClass = false;
                while (i < text.length && text[i] !== '\n') {
                    if (text[i] === '\\') { i += 2; continue; }
                    if (text[i] === '[') inClass = true;
                    else if (text[i] === ']') inClass = false;
                    else if (text[i] === '/' && !inClass) { i += 1; break; }
                    i += 1;
                }
                while (i < text.length && /[a-z]/i.test(text[i])) i += 1; // flags
                prev = 'value';
            } else if (/[A-Za-z_$]/.test(c)) {
                const from = i;
                while (i < text.length && /[A-Za-z0-9_$]/.test(text[i])) i += 1;
                prev = REGEX_ALLOWED_AFTER_WORD.has(text.slice(from, i)) ? 'operator' : 'value';
            } else if (/[0-9]/.test(c)) {
                while (i < text.length && /[A-Za-z0-9_.]/.test(text[i])) i += 1;
                prev = 'value';
            } else if (c === '{') {
                braceDepth += braceDepth > 0 ? 1 : 0;
                prev = 'operator';
                i += 1;
            } else if (c === '}') {
                i += 1;
                if (braceDepth > 0) {
                    braceDepth -= 1;
                    if (braceDepth === 0) return; // back to the template
                }
                prev = 'value';
            } else {
                if (!/\s/.test(c)) prev = (c === ')' || c === ']') ? 'value' : 'operator';
                i += 1;
            }
        }
    }
    scanCode(0);
    return out.join('');
}

/** Parse import/export-from specifiers; returns [{spec, typeOnly}]. */
export function parseImports(rawText) {
    // Braces inside comments must not change an edge's kind.
    const text = stripComments(rawText);
    const imports = [];
    const re = /(?:^|[\n;])\s*(import|export)(?!\s*\()\s+(type\s+)?(?:[^'";]*?\sfrom\s*)?['"]([^'"]+)['"]/g;
    for (const m of text.matchAll(re)) {
        // Inline type-only specifiers (`import { type X }`) are not runtime
        // edges; a clause whose every named specifier is type-only counts
        // as a type edge — unless a default or namespace binding rides
        // along (`import List, { type Row }`), which is a value edge.
        const clause = m[0];
        const braces = clause.match(/\{([^}]*)\}/)?.[1];
        const named = braces ? braces.split(',').map((s) => s.trim()).filter(Boolean) : [];
        const allInlineType = named.length > 0 && named.every((s) => /^type\s/.test(s));
        const head = clause.replace(/^[\s;]*(?:import|export)\s+(?:type\s+)?/, '').trimStart();
        const hasValueBinding = /^[A-Za-z_$*]/.test(head);
        imports.push({ spec: m[3], typeOnly: Boolean(m[2]) || (allInlineType && !hasValueBinding) });
    }
    for (const m of text.matchAll(/import\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) {
        imports.push({ spec: m[1], typeOnly: false });
    }
    return imports;
}

/**
 * Build { files, valueEdges, allEdges } where edges are Map<file, Set<file>>.
 * Test files are excluded from the production graph unless includeTests.
 */
export function buildImportGraph(root, { includeTests = false } = {}) {
    const all = trackedSources(root);
    const fileSet = new Set(all);
    const isTest = (f) => /\.(test|spec)\.tsx?$/.test(f) || f.startsWith('tests/');
    const files = all.filter((f) => includeTests || !isTest(f));
    const valueEdges = new Map(files.map((f) => [f, new Set()]));
    const allEdges = new Map(files.map((f) => [f, new Set()]));
    for (const file of files) {
        const text = readFileSync(join(root, file), 'utf8');
        for (const { spec, typeOnly } of parseImports(text)) {
            const target = resolveSpecifier(file, spec, fileSet);
            if (!target || target === file || !allEdges.has(target)) continue;
            allEdges.get(file).add(target);
            if (!typeOnly) valueEdges.get(file).add(target);
        }
    }
    return { files, valueEdges, allEdges };
}

/** Strongly connected components (Tarjan), largest first. */
export function stronglyConnectedComponents(edges) {
    const index = new Map();
    const low = new Map();
    const onStack = new Set();
    const stack = [];
    const result = [];
    let counter = 0;
    const visit = (v) => {
        index.set(v, counter);
        low.set(v, counter);
        counter += 1;
        stack.push(v);
        onStack.add(v);
        for (const w of edges.get(v) ?? []) {
            if (!index.has(w)) { visit(w); low.set(v, Math.min(low.get(v), low.get(w))); }
            else if (onStack.has(w)) low.set(v, Math.min(low.get(v), index.get(w)));
        }
        if (low.get(v) === index.get(v)) {
            const component = [];
            let w;
            do { w = stack.pop(); onStack.delete(w); component.push(w); } while (w !== v);
            if (component.length > 1) result.push(component);
        }
    };
    for (const v of edges.keys()) if (!index.has(v)) visit(v);
    return result.sort((a, b) => b.length - a.length);
}

export function countEdges(edges, fromPrefix, toPrefix) {
    let n = 0;
    for (const [from, targets] of edges) {
        if (!from.startsWith(fromPrefix)) continue;
        for (const to of targets) if (to.startsWith(toPrefix)) n += 1;
    }
    return n;
}

export function fanIn(edges) {
    const counts = new Map();
    for (const targets of edges.values()) {
        for (const to of targets) counts.set(to, (counts.get(to) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}
