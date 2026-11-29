/**
 * Idempotency-coverage route walk, split from
 * scripts/check-idempotency-coverage.mjs to keep that file under the
 * file-size cap.
 *
 * EXPORTED so the table-driven suite (tests/unit/idempotency/
 * route-coverage.spec.ts) drives exactly the routes this gate classifies.
 * One walk, one source of paths.
 */
import { existsSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import {
    read, stripComments, walkTs, countNewlines, joinPaths,
    parseImports, parseReexports, parseRouteConsts, parseRouters, parseRouterHelpers,
    parseHelperCalls, parseDefaultExport,
    API_DIR, INDEX_FILE, MUTATING, DECL_METHOD_RE, DECL_VERB_RE,
} from './idempotency-parse.mjs';

/**
 * The route walk, EXPORTED so the table-driven suite
 * (tests/unit/idempotency/route-coverage.spec.ts) drives exactly the routes
 * this gate classifies. One walk, one source of paths — an artifact handshake
 * between the two would go stale, because CI runs `lint` before `test:unit`.
 */
export function collect() {
    const files = walkTs(API_DIR);
    const parsed = new Map();
    /** declaration site -> the source line that declares it. */
    const declSites = new Map();

    for (const f of files) {
        const src = stripComments(read(join(API_DIR, f)));
        // Declared-side tally: every mutating createRoute + every inline
        // mutating verb with a quoted path, recorded BY SITE rather than as a
        // bare count. This scan is deliberately independent of the parser —
        // a parser that quietly sees less than the surface reports OK either
        // way, so the surface has to be measured without it. Every site here
        // must come back resolved; see the reconciliation in main().
        src.split('\n').forEach((text, i) => {
            if (!DECL_METHOD_RE.test(text) && !DECL_VERB_RE.test(text)) return;
            declSites.set(`${f}:${i + 1}`, text.trim());
        });
        parsed.set(f, {
            imports: parseImports(src, f),
            reexports: parseReexports(src, f),
            consts: parseRouteConsts(src),
            routers: parseRouters(src),
            helpers: parseRouterHelpers(src),
            helperCalls: parseHelperCalls(src),
            defaultExport: parseDefaultExport(src),
        });
    }

    const indexSrc = stripComments(read(INDEX_FILE));
    const indexImports = parseImports(indexSrc, null);

    const routes = [];
    const seen = new Set();
    /** Declaration sites the walk placed on a full path. */
    const resolvedSites = new Set();
    const push = (method, fullPath, file, site) => {
        if (!MUTATING.has(method)) return;
        // Marked resolved even when the path is a duplicate: a dual-mounted
        // router (stripeWebhookRoutes, at `/webhooks/stripe/:tenant` and at
        // `/webhooks/stripe`) resolves ONE declaration to two paths; a router
        // reached twice resolves it to the same path twice. Either way it landed.
        resolvedSites.add(site);
        const route = `${method.toUpperCase()} ${fullPath}`;
        if (seen.has(route)) return;
        seen.add(route);
        routes.push({ route, file });
    };

    /** Follow `export { X } from './y'` re-exports to the file that declares
     *  the router (sms.ts re-exports smsWebhookRoutes from
     *  ./sms/webhook-routes). Returns null when the name is not a router
     *  anywhere reachable; the hop cap stops a re-export cycle. */
    const derefRouter = (file, name, hops = 0) => {
        if (hops > 5) return null;
        const entry = parsed.get(file);
        if (!entry) return null;
        if (entry.routers.has(name)) return { file, name };
        const re = entry.reexports.get(name);
        if (!re) return null;
        const target = parsed.get(re.file);
        if (!target) return null;
        const targetName = re.exported === 'default' ? target.defaultExport : re.exported;
        if (!targetName) return null;
        return derefRouter(re.file, targetName, hops + 1);
    };

    /** Follow one router ident inside one file, accumulating full paths. */
    const visit = (file, routerName, prefix, stack) => {
        const found = derefRouter(file, routerName);
        if (!found) return;
        const targetFile = found.file;
        const targetName = found.name;
        const entry = parsed.get(targetFile);
        if (!entry) return;
        const router = entry.routers.get(targetName);
        if (!router) return;
        const key = `${targetFile}#${targetName}#${prefix}`;
        if (stack.has(key)) return;
        stack.add(key);

        /** Resolve one route const and push it: same-file consts win;
         *  route-const names collide across modules (several files declare
         *  `deleteRoute`), so the import table is consulted before any
         *  global lookup. */
        const pushConst = (constEntry, constFile, constName) => {
            const imported = constEntry.imports.get(constName);
            const own = constEntry.consts.get(constName);
            const rc = own ?? (imported ? parsed.get(imported.file)?.consts.get(imported.exported) : undefined);
            if (!rc) return;
            push(rc.method, joinPaths(prefix, rc.path), constFile, `${own ? constFile : imported.file}:${rc.line}`);
        };

        for (const constName of router.routeConsts) {
            pushConst(entry, targetFile, constName);
        }
        for (const { method, path, line } of router.chained) {
            push(method, joinPaths(prefix, path), targetFile, `${targetFile}:${line}`);
        }
        // Helper-registered verbs land on the router the helper was called with.
        for (const { fn, ident } of entry.helperCalls) {
            if (ident !== targetName) continue;
            const imported = entry.imports.get(fn);
            const source = imported ? parsed.get(imported.file) : entry;
            const helper = source?.helpers.get(imported ? imported.exported : fn);
            if (!helper) continue;
            const declFile = imported ? imported.file : targetFile;
            for (const { method, path, line } of helper.chained) {
                push(method, joinPaths(prefix, path), declFile, `${declFile}:${line}`);
            }
            // Helper-registered `.openapi(routeConst)` calls resolve exactly
            // like a router's own chained consts (same-file consts win).
            for (const constName of helper.routeConsts) {
                pushConst(source, declFile, constName);
            }
        }
        for (const { prefix: sub, ident } of router.mounts) {
            const target = resolveRouter(entry, targetFile, ident);
            if (!target) continue;
            visit(target.file, target.name, joinPaths(prefix, sub), stack);
        }
    };

    /** An ident used in a mount → the file + local router name it names. */
    function resolveRouter(entry, file, ident) {
        if (entry.routers.has(ident)) return { file, name: ident };
        const imported = entry.imports.get(ident);
        if (!imported) return null;
        const target = parsed.get(imported.file);
        if (!target) return null;
        const name = imported.exported === 'default' ? target.defaultExport : imported.exported;
        if (!name) return null;
        return derefRouter(imported.file, name);
    }

    for (const m of indexSrc.matchAll(/\.route\(\s*'([^']*)'\s*,\s*(\w+)\s*[),]/g)) {
        const [, prefix, ident] = m;
        const imported = indexImports.get(ident);
        if (!imported) continue;
        const target = parsed.get(imported.file);
        if (!target) continue;
        const name = imported.exported === 'default' ? target.defaultExport : imported.exported;
        if (!name) continue;
        visit(imported.file, name, prefix, new Set());
    }

    // The file-size split moved the mount chain out of server/index.ts into
    // server/routes-*.ts: each exports a mountXRoutes(app) returning
    // app.route(...).route(...), and index.ts only composes them
    // (mountWebhookRoutes(mountAdminAgentRoutes(...mountAuthRoutes(app)))).
    // Follow those mount functions exactly like the index mounts above.
    // parseImports() cannot resolve them — resolveImport() returns null for
    // targets outside server/api, and the mount files live in server/ — so
    // each mount function is resolved with a server-relative lookup here.
    const serverDir = dirname(INDEX_FILE);
    const mountSpecs = new Map();
    for (const m of indexSrc.matchAll(/import\s+[^;]*?\b(mount\w+Routes)\b[^;]*?\s+from\s+'([^']+)'/g)) {
        mountSpecs.set(m[1], m[2]);
    }
    for (const m of indexSrc.matchAll(/\b(mount\w+Routes)\s*\(/g)) {
        const spec = mountSpecs.get(m[1]);
        if (!spec) continue;
        let mountAbs = null;
        for (const candidate of [join(serverDir, `${spec}.ts`), join(serverDir, spec, 'index.ts')]) {
            if (existsSync(candidate)) { mountAbs = candidate; break; }
        }
        if (!mountAbs) continue;
        const mountSrc = stripComments(read(mountAbs));
        // The mount file sits in server/, one level above server/api, so its
        // ./api/* imports resolve like index.ts's: fromRel is its path
        // relative to API_DIR (e.g. '../routes-auth.ts').
        const mountFromRel = relative(API_DIR, mountAbs).split('\\').join('/');
        const mountImports = parseImports(mountSrc, mountFromRel);
        for (const rm of mountSrc.matchAll(/\.route\(\s*'([^']*)'\s*,\s*(\w+)\s*[),]/g)) {
            const [, prefix, ident] = rm;
            const imported = mountImports.get(ident);
            if (!imported) continue;
            const target = parsed.get(imported.file);
            if (!target) continue;
            const name = imported.exported === 'default' ? target.defaultExport : imported.exported;
            if (!name) continue;
            visit(imported.file, name, prefix, new Set());
        }
    }

    // Reconciliation. `resolvedSites` is a subset of `declSites` by
    // construction (the parser reads method/path with the same patterns the raw
    // scan uses), so the difference is exactly the surface the walk cannot see.
    const unresolved = [...declSites.keys()]
        .filter(site => !resolvedSites.has(site))
        .map(site => ({ site, text: declSites.get(site) }));

    return Object.assign(routes, {
        declaredMutating: declSites.size,
        resolvedMutating: declSites.size - unresolved.length,
        unresolved,
    });
}
