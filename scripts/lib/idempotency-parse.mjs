/**
 * Idempotency-coverage route parsers, split from
 * scripts/check-idempotency-coverage.mjs to keep that file under the
 * file-size cap.
 *
 * The source-level parsers: declaration-site tally, route-const and router
 * extraction, import resolution. No I/O beyond reading the files given.
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname, resolve as resolvePath, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..', '..');
export const API_DIR = join(ROOT, 'server/api');
export const INDEX_FILE = join(ROOT, 'server/index.ts');

export const MUTATING = new Set(['post', 'put', 'patch', 'delete']);

export function read(path) {
    return readFileSync(path, 'utf8');
}

/**
 * Blank comments out rather than removing them, so line numbers hold.
 *
 * A string-aware scanner, not a regex: a slash-star inside a string literal
 * is not a comment. media.ts answers photo bytes with `'image/*'`, and the
 * old non-greedy block-comment regex blanked everything from that string to
 * the next comment close — five POST routes and the whole router declaration
 * — hiding them from BOTH counters at once. The shared scanner in
 * ./route-source.mjs already knows strings, template literals and regex
 * literals; reuse it rather than growing a third copy.
 */
export { stripComments } from './route-source.mjs';

/** Every `.ts` under `dir`, recursively, as paths relative to `dir`. */
export function walkTs(dir, prefix = '') {
    const out = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) out.push(...walkTs(join(dir, entry.name), rel));
        else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) out.push(rel);
    }
    return out;
}

export function countNewlines(s) {
    return (s.match(/\n/g) ?? []).length;
}

/**
 * A DECLARATION SITE: `<file relative to server/api>:<1-based line>` of the line
 * that declares a mutating route — the `method: 'post'` of a createRoute object,
 * or the `.post('/path'` of an inline verb registration. It is the join key
 * between the two counters: the raw source tally (below, deliberately parser-
 * independent) and the set of sites the walk actually resolved to a full path.
 * Line-keyed rather than name-keyed because an INLINE route has no name.
 */
export const DECL_METHOD_RE = /\bmethod:\s*'(?:post|put|patch|delete)'/;
export const DECL_VERB_RE = /\.(?:post|put|patch|delete)\(\s*'\//;

/**
 * The start of a new top-level statement — the terminator for a declaration's
 * block. NOT "any line starting at column zero": several route modules close an
 * `.openapi(createRoute(withMcpMetadata({…}` registration with a column-zero
 * `}, { scopes: […] })), async (c) => {` and a column-zero `})`, so the naive
 * rule cut the chain off after its FIRST route and every registration below was
 * invisible — five in marketplace.ts, two in inspection-sync.ts. A closing
 * brace continues the expression; a `const`/`export`/`function` starts a new one.
 */
const TOP_LEVEL_RE = /^(?:export|const|let|var|function|async\s+function|class|type|interface|enum|declare|import)\b/;

/** Lines `i..end` of a declaration, as one string; `end` is the last line before the next top-level statement. */
export function blockFrom(lines, i) {
    let last = i;
    for (let j = i + 1; j < lines.length && !TOP_LEVEL_RE.test(lines[j]); j++) last = j;
    return lines.slice(i, last + 1).join('\n');
}

export function joinPaths(prefix, path) {
    return (prefix + path).replace(/\/{2,}/g, '/').replace(/(.)\/$/, '$1');
}

/**
 * Resolve a relative import specifier from `fromFile` (a path relative to
 * API_DIR, or null for server/index.ts) to a file relative to API_DIR.
 * Returns null when the target is outside server/api.
 */
export function resolveImport(fromRel, spec) {
    if (!spec.startsWith('.')) return null;
    const baseDir = fromRel === null ? join(ROOT, 'server') : dirname(join(API_DIR, fromRel));
    const abs = resolvePath(baseDir, spec);
    for (const candidate of [`${abs}.ts`, join(abs, 'index.ts')]) {
        if (!existsSync(candidate)) continue;
        const rel = relative(API_DIR, candidate).split('\\').join('/');
        if (rel.startsWith('..')) return null;
        return rel;
    }
    return null;
}

/** local ident -> { file, exported } where `exported` is a name or 'default'. */
export function parseImports(src, fromRel) {
    const map = new Map();
    for (const m of src.matchAll(/import\s+([^;]+?)\s+from\s+'([^']+)'/g)) {
        const clause = m[1];
        const file = resolveImport(fromRel, m[2]);
        if (!file) continue;
        const defaultMatch = clause.match(/^\s*(\w+)/);
        if (defaultMatch) map.set(defaultMatch[1], { file, exported: 'default' });
        const named = clause.match(/\{([\s\S]*)\}/);
        if (named) {
            for (const part of named[1].split(',')) {
                const t = part.trim();
                if (!t) continue;
                const as = t.match(/^(\w+)\s+as\s+(\w+)$/);
                if (as) map.set(as[2], { file, exported: as[1] });
                else if (/^\w+$/.test(t)) map.set(t, { file, exported: t });
            }
        }
    }
    return map;
}

/**
 * `export { X } from './y'` re-exports, as exported name -> { file, exported }.
 * A router re-exported this way (sms.ts re-exports smsWebhookRoutes from
 * ./sms/webhook-routes) is declared in another file; the walk follows the
 * re-export to the declaring file instead of stopping at a file that has no
 * router by that name.
 */
export function parseReexports(src, fromRel) {
    const map = new Map();
    // `[^}]*?` (not `[\s\S]*?`): the list is bare identifiers, and an
    // unbounded capture spans `};` boundaries — it once swallowed the whole
    // file from `export { recordSentStatus };` down to the next `from`, and
    // registered `disclosureText` / `privacyUrl` out of a response object as
    // re-exports.
    for (const m of src.matchAll(/export\s+\{([^}]*?)\}\s+from\s+'([^']+)'/g)) {
        const file = resolveImport(fromRel, m[2]);
        if (!file) continue;
        for (const part of m[1].split(',')) {
            const t = part.trim();
            if (!t) continue;
            const as = t.match(/^(\w+)\s+as\s+(\w+)$/);
            if (as) map.set(as[2], { file, exported: as[1] });
            else if (/^\w+$/.test(t)) map.set(t, { file, exported: t });
        }
    }
    return map;
}

/**
 * `const NAME = createRoute(...)` declarations, keyed by const name. OI wraps
 * most of them in `withMcpMetadata({...})`, so the body is read from the
 * declaration up to the next top-level `const`/`export`/`function` line rather
 * than by matching a fixed closing shape.
 */
export function parseRouteConsts(src) {
    const lines = src.split('\n');
    const out = new Map();
    for (let i = 0; i < lines.length; i++) {
        // `const X = createRoute(…)` and `const X = withMcpMetadata(createRoute(…))`
        // are the same declaration wearing different wrappers; inspection-prefs.ts
        // uses the second and its PATCH route was invisible for it.
        const decl = lines[i].match(/^(?:export )?const (\w+)(?::[^=]+)? = (?:\w+\()*createRoute\(/);
        if (!decl) continue;
        const body = blockFrom(lines, i);
        const m = body.match(/\bmethod:\s*'(\w+)'/);
        const path = body.match(/\bpath:\s*'([^']*)'/)?.[1];
        if (!m || path === undefined) continue;
        out.set(decl[1], { method: m[1], path, line: i + 1 + countNewlines(body.slice(0, m.index)) });
    }
    return out;
}

/**
 * Routers declared in one file: for each, the route consts it chains via
 * `.openapi()`, the verbs it registers inline, and the sub-routers it mounts.
 * Two registration shapes are read — the chain that follows the declaration
 * (delimited by indentation) and later `IDENT.verb(...)` / `IDENT.route(...)`
 * statements written against the same ident.
 */
export function parseRouters(src) {
    const lines = src.split('\n');
    const routers = new Map();
    const ensure = (name) => {
        if (!routers.has(name)) routers.set(name, { routeConsts: [], chained: [], mounts: [] });
        return routers.get(name);
    };

    /**
     * `baseLine` is the 1-based file line of `body`'s first line, so every route
     * harvested out of a substring still carries the declaration site it came
     * from. Without it an inline route could be seen but not attributed, and the
     * declared-vs-resolved reconciliation below would have nothing to join on.
     */
    const harvest = (target, body, baseLine) => {
        // Two registration shapes, told apart by what follows the ident:
        //   `.openapi(NAME, handler)`            → a named const, resolved later
        //                                          via the const/import tables.
        //   `.openapi(FACTORY({ … }), handler)`  → the route object is written
        //                                          INLINE; there is no const to
        //                                          look up, so method+path are
        //                                          read from the literal here.
        // The discriminator is the trailing `(` — a CALL — not the callee's
        // name. Matching on the name `createRoute` would go blind again the day
        // someone wraps it, and the old `.openapi(\s*(\w+)` captured the literal
        // word `createRoute` as if it were a const, found no declaration, and
        // dropped the route in silence.
        const opens = [...body.matchAll(/\.openapi\(\s*(\w+)\s*(\()?/g)];
        for (let k = 0; k < opens.length; k++) {
            const m = opens[k];
            if (!m[2]) {
                target.routeConsts.push(m[1]);
                continue;
            }
            // The inline object runs until the next registration in the chain.
            const stop = k + 1 < opens.length ? opens[k + 1].index : body.length;
            const chunk = body.slice(m.index, stop);
            const method = chunk.match(/\bmethod:\s*'(\w+)'/);
            const path = chunk.match(/\bpath:\s*'([^']*)'/)?.[1];
            if (!method || path === undefined) continue;
            target.chained.push({
                method: method[1],
                path,
                line: baseLine + countNewlines(body.slice(0, m.index + method.index)),
            });
        }
        for (const m of body.matchAll(/\.route\(\s*'([^']*)'\s*,\s*(\w+)\s*\)/g)) {
            target.mounts.push({ prefix: m[1], ident: m[2] });
        }
        // The leading `/` separates a route registration from an unrelated
        // method call (`ALLOWED.delete('x')`, `map.get('k')`).
        for (const m of body.matchAll(/\.(post|put|patch|delete|get)\(\s*'(\/[^']*)'/g)) {
            target.chained.push({
                method: m[1],
                path: m[2],
                line: baseLine + countNewlines(body.slice(0, m.index)),
            });
        }
    };

    const bodyFrom = (i) => blockFrom(lines, i);

    for (let i = 0; i < lines.length; i++) {
        // A router factory wrapped in a register helper:
        // `const agreementRoutes = registerAgreementReadRoutes(createApiRouter())`
        // registers the helper's routes on a fresh router and returns it, so
        // the `.openapi(…)` chain that follows still belongs to this router.
        const decl = lines[i].match(/^(?:export )?const (\w+)(?::[^=]+)? = (?:\w+\()?(?:createApiRouter\(|new (?:OpenAPIHono|Hono))/);
        if (!decl) continue;
        harvest(ensure(decl[1]), bodyFrom(i), i + 1);
    }

    // Alias chains: `const base = createApiRouter();` followed by
    // `const exported = base.openapi(...)...` — portal.ts and the notice
    // modules split the declaration from the chain that way, and reading only
    // the factory line would resolve those routers to nothing.
    for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i < lines.length; i++) {
            const decl = lines[i].match(/^(?:export )?const (\w+)(?::[^=]+)? = (\w+)\s*$/);
            if (!decl || routers.has(decl[1]) || !routers.has(decl[2])) continue;
            const target = ensure(decl[1]);
            const base = routers.get(decl[2]);
            target.routeConsts.push(...base.routeConsts);
            target.chained.push(...base.chained);
            target.mounts.push(...base.mounts);
            harvest(target, bodyFrom(i), i + 1);
        }
    }

    // Statements written against the ident after the declaration:
    // `clientMessageRoutes.post('/inspections/:id/messages', …)`.
    for (const name of [...routers.keys()]) {
        const stmt = new RegExp(`^${name}\\s*\\n?\\s*\\.[\\s\\S]*?(?=\\n\\S|$)`, 'gm');
        for (const m of src.matchAll(stmt)) {
            harvest(routers.get(name), m[0], countNewlines(src.slice(0, m.index)) + 1);
        }
    }

    return routers;
}

/**
 * `export function registerX(router, …) { router.post('/p', …) }` — a helper
 * that takes a router and registers on it. Keyed by function name; the call
 * site decides which router (and therefore which prefix) they land on.
 * Each entry is `{ chained, routeConsts }`: inline verbs plus the route
 * consts the helper registers via `.openapi(routeConst, …)` — the split-out
 * register helpers (admin-settings-*, sms/*, migration-intake/create-batch)
 * use the second shape, and the old verbs-only harvest dropped every route
 * they registered. An inline `.openapi(createRoute({…}))` inside a helper is
 * NOT harvested; it stays unresolved and fails the gate loudly.
 */
export function parseRouterHelpers(src) {
    const lines = src.split('\n');
    const out = new Map();
    for (let i = 0; i < lines.length; i++) {
        // The router parameter is usually named `router`, but the split-out
        // helpers in migration-intake/create-batch.ts and public-report.ts
        // call it `app` — the first parameter IS the router either way, so
        // the registration patterns below anchor on its actual name.
        const decl = lines[i].match(/^export function (\w+)\(\s*(\w+)\b/);
        if (!decl) continue;
        const param = decl[2];
        const body = `\n${blockFrom(lines, i + 1)}`;
        // `body` starts with a leading "\n", so its first character sits on the
        // helper's declaration line: baseLine is that line, 1-based.
        const chained = [...body.matchAll(new RegExp(`\\b${param}\\.(post|put|patch|delete|get)\\(\\s*'(\\/[^']*)'`, 'g'))]
            .map(m => ({
                method: m[1],
                path: m[2],
                line: i + 1 + countNewlines(body.slice(0, m.index)),
            }));
        // Bare-ident `.openapi(NAME, …)` only: a trailing `(` means an inline
        // factory call, which has no const to resolve.
        const routeConsts = [...body.matchAll(new RegExp(`\\b${param}\\.openapi\\(\\s*(\\w+)\\s*,`, 'g'))]
            .map(m => m[1]);
        out.set(decl[1], { chained, routeConsts });
    }
    return out;
}

/** `registerX(someRouter);` call sites — helper name paired with the router ident. */
export function parseHelperCalls(src) {
    return [...src.matchAll(/^(\w+)\(\s*(\w+)\s*\);/gm)].map(m => ({ fn: m[1], ident: m[2] }));
}

/** `export default someRouter;` — the local name behind a default import. */
export function parseDefaultExport(src) {
    return src.match(/^export default (\w+);/m)?.[1] ?? null;
}
