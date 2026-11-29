/**
 * Source-reading half of the agent-terms classification gate.
 *
 * Extracted from ./check-agent-terms-classification.mjs so both files stay
 * under the large-file ceiling. The CLI, the judgement and the self-test
 * stay in that file; everything that reads routers out of source lives here.
 */
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { recordLink, readStatementRegistrations } from './lib/router-registrations.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The mounts an authenticated agent session reaches. Matched exactly. */
export const AGENT_MOUNTS = ['/api/agent', '/api/agent-signup', '/api/identities'];

const ENTRY = 'server/index.ts';
export const TABLE = 'server/lib/middleware/agent-terms-routes.ts';

/* ────────────────────────────── source reading ────────────────────────────── */

function parse(source, fileName) {
    return ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

/** Walk every node, depth first. */
function walk(node, visit) {
    visit(node);
    ts.forEachChild(node, (child) => walk(child, visit));
}

/**
 * The string a node denotes, or null.
 *
 * Handles `'a' + 'b'` because the table's prose is written that way to stay
 * inside the line length, and a `why` that read as null would look like a
 * missing reason rather than a parser that stopped at the first plus.
 */
export function literalString(node) {
    if (!node) return null;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
        const left = literalString(node.left);
        const right = literalString(node.right);
        return left === null || right === null ? null : left + right;
    }
    return null;
}

/** The object literal a `createRoute(...)` call ultimately describes. */
function routeObjectLiteral(call) {
    for (const arg of call.arguments) {
        if (ts.isObjectLiteralExpression(arg)) return arg;
        // `createRoute(withMcpMetadata({ … }, { … }))` — the shape every route
        // in this tree uses. The route is the wrapper's FIRST argument.
        if (ts.isCallExpression(arg) && arg.arguments.length && ts.isObjectLiteralExpression(arg.arguments[0])) {
            return arg.arguments[0];
        }
    }
    return null;
}

function propertyValue(objectLiteral, name) {
    for (const prop of objectLiteral.properties) {
        if (!ts.isPropertyAssignment(prop)) continue;
        const key = ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) ? prop.name.text : null;
        if (key === name) return prop.initializer;
    }
    return null;
}

/**
 * OpenAPI writes parameters as `{id}`; the router serves them as `:id`. Both
 * spellings name one path and only one of them is what a request presents.
 */
export function normalizeRoutePath(path) {
    return path.replace(/\{([^}]+)\}/g, ':$1');
}

/** Join a mount prefix with a declared route path. */
export function joinPath(mount, routePath) {
    const base = mount === '/' ? '' : mount.replace(/\/$/, '');
    const tail = routePath === '/' ? '' : `/${routePath.replace(/^\//, '').replace(/\/$/, '')}`;
    return `${base}${tail}` || '/';
}

/**
 * Everything this gate needs from one module: which named route definitions
 * exist, which router carries which of them, what each router re-mounts, and
 * where its imported identifiers come from.
 */
export function parseModule(source, fileName) {
    const sf = parse(source, fileName);

    /** routeConstName -> declared path */
    const routeDefs = new Map();
    /** routerName -> { openapi: string[], mounts: {prefix, ident}[] } */
    const routers = new Map();
    /** localName -> { specifier, exported } */
    const imports = new Map();
    /** localName re-exported as the module default */
    let defaultExport = null;

    walk(sf, (node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
            const specifier = node.moduleSpecifier.text;
            const clause = node.importClause;
            if (!clause) return;
            if (clause.name) imports.set(clause.name.text, { specifier, exported: 'default' });
            if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
                for (const el of clause.namedBindings.elements) {
                    imports.set(el.name.text, { specifier, exported: (el.propertyName ?? el.name).text });
                }
            }
            return;
        }

        if (ts.isExportAssignment(node) && !node.isExportEquals && ts.isIdentifier(node.expression)) {
            defaultExport = node.expression.text;
            return;
        }

        if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name) || !node.initializer) return;
        const name = node.name.text;

        // `const someRoute = createRoute(...)`
        if (ts.isCallExpression(node.initializer)
            && ts.isIdentifier(node.initializer.expression)
            && node.initializer.expression.text === 'createRoute') {
            const obj = routeObjectLiteral(node.initializer);
            const declared = obj ? literalString(propertyValue(obj, 'path')) : null;
            if (declared !== null) routeDefs.set(name, normalizeRoutePath(declared));
            return;
        }

        // `const someRouter = createApiRouter().openapi(x, …).route('/', y)`
        const chain = { openapi: [], mounts: [], inline: [], nested: [] };
        let cursor = node.initializer;
        let rooted = false;
        while (ts.isCallExpression(cursor)) {
            const callee = cursor.expression;
            if (ts.isIdentifier(callee)) {
                rooted = callee.text === 'createApiRouter' || callee.text === 'OpenAPIHono';
                break;
            }
            if (!ts.isPropertyAccessExpression(callee)) break;
            recordLink(ts, chain, callee.name.text, cursor, literalString);
            cursor = callee.expression;
            if (ts.isNewExpression(cursor)) { rooted = true; break; }
        }
        if (rooted) routers.set(name, chain);
    });
    readStatementRegistrations(ts, sf, routers, walk, literalString);

    return { routeDefs, routers, imports, defaultExport };
}

/** Every `.route('<prefix>', <ident>)` in a file, regardless of what it hangs off. */
export function parseMounts(source, fileName) {
    const sf = parse(source, fileName);
    const mounts = [];
    walk(sf, (node) => {
        if (!ts.isCallExpression(node)) return;
        if (!ts.isPropertyAccessExpression(node.expression)) return;
        if (node.expression.name.text !== 'route') return;
        if (node.arguments.length < 2) return;
        const prefix = literalString(node.arguments[0]);
        const ident = ts.isIdentifier(node.arguments[1]) ? node.arguments[1].text : null;
        if (prefix !== null && ident) mounts.push({ prefix, ident });
    });
    return { mounts, imports: parseModule(source, fileName).imports };
}

/* ─────────────────────────── the universe of routes ────────────────────────── */

/**
 * Resolve every agent-reachable path from source.
 *
 * `readFile(path)` takes a repo-relative path and returns its text or null;
 * injected so the self-test can drive this over literal fixtures rather than
 * over the tree it is meant to be checking.
 */
export function collectAgentRoutes({ readFile, entry = ENTRY, mounts = AGENT_MOUNTS }) {
    const paths = new Set();
    const skipped = [];
    const problems = [];

    const entrySource = readFile(entry);
    if (entrySource === null) {
        problems.push(`could not read ${entry}`);
        return { paths: [], skipped, problems, mountsExamined: 0, mountsSeen: 0 };
    }

    const { mounts: declared, imports } = parseMounts(entrySource, entry);
    let mountsExamined = 0;

    const resolveModule = (fromFile, specifier) => {
        if (!specifier.startsWith('.')) return null;
        const base = join(dirname(fromFile), specifier).replace(/\\/g, '/');
        for (const candidate of [`${base}.ts`, `${base}/index.ts`]) {
            if (readFile(candidate) !== null) return candidate;
        }
        return null;
    };

    // The file-size split moved the mount chain out of the entry into
    // `server/routes-*.ts`: each exports a `mountXRoutes(app)` that returns
    // `app.route(...).route(...)`, and the entry only composes them. A
    // reader that stops at the entry sees none of the agent mounts, so it
    // examines zero routes and fails safe — which is this gate's whole
    // failure mode. Follow each mount function the entry calls, and treat
    // the mounts in that file as declared here, resolved through that
    // file's own imports. A mount file that itself composes another mount
    // group is followed the same way; `seenFiles` stops a cycle.
    const declaredWithImports = declared.map((mount) => ({ ...mount, imports, fromFile: entry }));
    const seenFiles = new Set([entry]);
    const followMountFile = (file) => {
        if (seenFiles.has(file)) return;
        seenFiles.add(file);
        const source = readFile(file);
        if (source === null) { problems.push(`could not read ${file}`); return; }
        const { mounts, imports: fileImports } = parseMounts(source, file);
        for (const mount of mounts) declaredWithImports.push({ ...mount, imports: fileImports, fromFile: file });
        // A mount group composed from inside another mount group.
        const inner = parseModule(source, file);
        for (const [local, imported] of inner.imports) {
            if (!/^mount\w+Routes$/.test(local)) continue;
            const target = resolveModule(file, imported.specifier);
            if (target) followMountFile(target);
        }
    };
    {
        const entryModule = parseModule(entrySource, entry);
        for (const [local, imported] of entryModule.imports) {
            if (!/^mount\w+Routes$/.test(local)) continue;
            const target = resolveModule(entry, imported.specifier);
            if (!target) { problems.push(`${entry}: cannot resolve module ${imported.specifier}`); continue; }
            followMountFile(target);
        }
    }

    const descend = (file, exportName, prefix, seen) => {
        const key = `${file}#${exportName}@${prefix}`;
        if (seen.has(key)) return;
        seen.add(key);

        const source = readFile(file);
        if (source === null) { problems.push(`could not read ${file}`); return; }
        const mod = parseModule(source, file);

        const routerName = exportName === 'default' ? mod.defaultExport : exportName;
        const chain = routerName ? mod.routers.get(routerName) : null;
        if (!chain) {
            problems.push(`no router named ${exportName} found in ${file}`);
            return;
        }

        for (const shown of chain.inline) problems.push(`${file}: ${routerName} registers a route that is not a named constant (${shown})`);
        for (const shown of chain.nested) problems.push(`${file}: ${routerName} registers through ${shown}…) outside a top-level statement`);

        for (const routeConst of chain.openapi) {
            const declaredPath = mod.routeDefs.get(routeConst);
            if (declaredPath === undefined) {
                problems.push(`${file}: route constant ${routeConst} has no readable path`);
                continue;
            }
            paths.add(joinPath(prefix, declaredPath));
        }

        for (const sub of chain.mounts) {
            const nested = joinPath(prefix, sub.prefix);
            const localChain = mod.routers.get(sub.ident);
            if (localChain) { descend(file, sub.ident, nested, seen); continue; }
            const imported = mod.imports.get(sub.ident);
            if (!imported) { problems.push(`${file}: cannot resolve ${sub.ident}`); continue; }
            const target = resolveModule(file, imported.specifier);
            if (!target) { problems.push(`${file}: cannot resolve module ${imported.specifier}`); continue; }
            descend(target, imported.exported, nested, seen);
        }
    };

    for (const mount of declaredWithImports) {
        if (!mounts.includes(mount.prefix)) {
            skipped.push(`${mount.prefix} → ${mount.ident}`);
            continue;
        }
        const imported = mount.imports.get(mount.ident);
        if (!imported) { problems.push(`${mount.fromFile}: cannot resolve ${mount.ident}`); continue; }
        const target = resolveModule(mount.fromFile, imported.specifier);
        if (!target) { problems.push(`${mount.fromFile}: cannot resolve module ${imported.specifier}`); continue; }
        mountsExamined += 1;
        descend(target, imported.exported, mount.prefix, new Set());
    }

    return {
        paths: [...paths].sort(),
        skipped,
        problems,
        mountsExamined,
        mountsSeen: declaredWithImports.length,
    };
}

/* ──────────────────────────── the classification table ─────────────────────── */

/** Read `AGENT_ROUTE_BINDING` out of its module without executing it. */
export function collectBindingTable(source, fileName = TABLE) {
    const sf = parse(source, fileName);
    const rows = [];
    let found = false;

    walk(sf, (node) => {
        if (!ts.isVariableDeclaration(node)) return;
        if (!ts.isIdentifier(node.name) || node.name.text !== 'AGENT_ROUTE_BINDING') return;
        let init = node.initializer;
        while (init && (ts.isAsExpression(init) || ts.isSatisfiesExpression?.(init))) init = init.expression;
        if (!init || !ts.isArrayLiteralExpression(init)) return;
        found = true;
        for (const element of init.elements) {
            if (!ts.isObjectLiteralExpression(element)) continue;
            const path = literalString(propertyValue(element, 'path'));
            const why = literalString(propertyValue(element, 'why'));
            const requires = propertyValue(element, 'requiresBinding');
            rows.push({
                path,
                why: why ?? '',
                requiresBinding: requires ? requires.kind === ts.SyntaxKind.TrueKeyword : null,
            });
        }
    });

    return { rows, found };
}
