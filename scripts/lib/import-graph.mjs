/**
 * Static import graph over the tracked TypeScript sources, shared by the
 * architecture ratchet gate. Specifiers come from the TypeScript AST in
 * parse-only mode (no program — that is the pass this repo has measured
 * as unaffordable for a gate); `import type` and import-type edges are
 * marked so value-only and value+type graphs can both be built.
 *
 * Known blind spot, stated rather than hidden: a COMPUTED dynamic import
 * — `import(`./${name}`)`, `import(someVariable)` — has no literal
 * specifier for the AST pass to read, so it contributes no edge. The
 * census this graph feeds therefore undercounts whatever is only reached
 * that way; a new computed import is invisible to the ratchet until it is
 * rewritten with a literal specifier. (Pinned by the ratchet self-test so
 * the blind spot stays a documented fact, not a surprise.)
 */
import { execSync } from 'node:child_process';
import ts from 'typescript';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';

export function trackedSources(root) {
    const out = execSync('git ls-files --cached --others --exclude-standard -z', {
        cwd: root, encoding: 'buffer', maxBuffer: 64 * 1024 * 1024,
    }).toString('utf8').split('\0').filter(Boolean);
    return out.filter((f) => /\.(ts|tsx)$/.test(f) && existsSync(join(root, f)));
}

/**
 * Specifier aliases this graph resolves, named so the ratchet can assert
 * parity against the tsconfig `paths` declarations (aliasParityProblems
 * below): an alias added to a tsconfig but not here silently drops those
 * edges from the census, and one added here but not there resolves
 * specifiers the compiler would reject. `via` records the one legitimate
 * asymmetry — `@core/domain` is a workspace package resolved through its
 * package.json exports, so no tsconfig declares it as a path.
 */
export const ALIASES = [
    { name: '~', pattern: /^~\//, prefix: 'app/' },
    { name: '@core/domain', pattern: /^@core\/domain\/?/, prefix: 'packages/domain/src/', via: 'workspace package exports, not a tsconfig path' },
    { name: '@core/api-types', pattern: /^@core\/api-types\/?/, prefix: 'packages/api-types/' },
    { name: '@core/shared-ui', pattern: /^@core\/shared-ui\/?/, prefix: 'packages/shared-ui/src/' },
    { name: '@core/field-ui', pattern: /^@core\/field-ui\/?/, prefix: 'packages/field-ui/src/' },
    { name: '@core/hub-ui', pattern: /^@core\/hub-ui\/?/, prefix: 'packages/hub-ui/src/' },
    { name: '@core/offline-package', pattern: /^@core\/offline-package\/?/, prefix: 'packages/offline-package/' },
    { name: '@core/data-package', pattern: /^@core\/data-package\/?/, prefix: 'packages/data-package/' },
    { name: '@inspectorhub/shared-ui', pattern: /^@inspectorhub\/shared-ui\/?/, prefix: 'packages/shared-ui/src/' },
    { name: '@inspectorhub/hub-ui', pattern: /^@inspectorhub\/hub-ui\/?/, prefix: 'packages/hub-ui/src/' },
];

/**
 * Parity between ALIASES and the tsconfig `paths` declarations.
 * `configs` is [{ file, paths }] with paths as written in that file
 * (targets relative to the config's directory). Returns one problem per
 * disagreement: a tsconfig alias this graph does not resolve, a graph
 * alias no tsconfig declares (unless it carries a `via`), or a target
 * that lands outside the alias prefix the graph rewrites to.
 */
export function aliasParityProblems(configs) {
    const problems = [];
    const byName = new Map(ALIASES.map((a) => [a.name, a]));
    const declared = new Set();
    for (const { file, paths } of configs) {
        for (const [key, targets] of Object.entries(paths ?? {})) {
            const name = key.replace(/\/\*$/, '');
            declared.add(name);
            const alias = byName.get(name);
            if (!alias) {
                problems.push(`${file}: tsconfig path "${key}" has no import-graph alias — those edges are invisible to the census`);
                continue;
            }
            for (const target of targets ?? []) {
                const landed = normalize(join(dirname(file), target.replace(/\/\*$/, ''))).replaceAll('\\', '/');
                const prefix = alias.prefix.replace(/\/$/, '');
                if (landed !== prefix && !landed.startsWith(`${prefix}/`)) {
                    problems.push(`${file}: tsconfig path "${key}" lands on ${landed}, outside the import-graph prefix ${alias.prefix}`);
                }
            }
        }
    }
    for (const alias of ALIASES) {
        if (!declared.has(alias.name) && !alias.via) {
            problems.push(`import-graph alias "${alias.name}" is declared in no tsconfig paths — the graph resolves specifiers the compiler would reject`);
        }
    }
    return problems;
}

function resolveSpecifier(fromFile, spec, fileSet) {
    let base = null;
    if (spec.startsWith('.')) base = normalize(join(dirname(fromFile), spec)).replaceAll('\\', '/');
    else {
        for (const { pattern, prefix } of ALIASES) {
            if (pattern.test(spec)) { base = spec.replace(pattern, prefix); break; }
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
 * Parse import/export-from/dynamic-import/import-type specifiers from the
 * TypeScript AST (parse-only, no program); returns [{spec, typeOnly}].
 *
 * The AST is the point: text scanning cannot tell a specifier in code
 * from one quoted in a string or comment, cannot see a second import on
 * one line reliably, and counts `import('x').Type` type positions as
 * runtime edges. All three distorted the census this graph feeds.
 *
 * Blind spot: computed dynamic imports (`import(`./${x}`)`) carry no
 * literal specifier and produce no edge — see the file header.
 */
export function parseImports(rawText, fileName = 'source.tsx') {
    const source = ts.createSourceFile(fileName, rawText, ts.ScriptTarget.Latest, true);
    const imports = [];
    const namedAllType = (elements) => elements.length > 0 && elements.every((e) => e.isTypeOnly);
    const visit = (node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
            const clause = node.importClause;
            let typeOnly = Boolean(clause?.isTypeOnly);
            if (!typeOnly && clause && !clause.name
                && clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
                typeOnly = namedAllType(clause.namedBindings.elements);
            }
            imports.push({ spec: node.moduleSpecifier.text, typeOnly });
        } else if (ts.isExportDeclaration(node) && node.moduleSpecifier
            && ts.isStringLiteralLike(node.moduleSpecifier)) {
            let typeOnly = Boolean(node.isTypeOnly);
            if (!typeOnly && node.exportClause && ts.isNamedExports(node.exportClause)) {
                typeOnly = namedAllType(node.exportClause.elements);
            }
            imports.push({ spec: node.moduleSpecifier.text, typeOnly });
        } else if (ts.isCallExpression(node)
            && node.expression.kind === ts.SyntaxKind.ImportKeyword
            && node.arguments.length >= 1 && ts.isStringLiteralLike(node.arguments[0])) {
            imports.push({ spec: node.arguments[0].text, typeOnly: false });
        } else if (ts.isImportTypeNode(node)
            && ts.isLiteralTypeNode(node.argument)
            && ts.isStringLiteralLike(node.argument.literal)) {
            imports.push({ spec: node.argument.literal.text, typeOnly: true });
        }
        ts.forEachChild(node, visit);
    };
    visit(source);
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
        for (const { spec, typeOnly } of parseImports(text, file)) {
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
