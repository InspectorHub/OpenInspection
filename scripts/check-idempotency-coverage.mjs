#!/usr/bin/env node
/**
 * scripts/check-idempotency-coverage.mjs
 *
 * Retry safety is invisible at the call site: a mutating route with no
 * idempotency story looks identical to a guarded one — every request gets a
 * sensible response, and the duplicate row only shows up when a customer's
 * network retries a POST. The middleware (`app.use('*', idempotencyGuard)` in
 * server/index.ts, mounted AFTER the JWT middleware) covers a route ONLY when a
 * tenant is on the context when it runs AND the client sends an
 * `Idempotency-Key`; a request with no tenant passes through unguarded by
 * design, because a bare key would be a global namespace two tenants could
 * collide in.
 *
 * So this gate keeps a ledger. Every mutating route it discovers must be one of:
 *
 *   verified   := the route is in the table the suite drives
 *                 (tests/unit/idempotency/route-coverage.spec.ts, fed by THIS
 *                 script's `collect()` — one walk, one source of paths).
 *   byDesign   := no tenant reaches it IN SAAS, or it owns its dedup —
 *                 hand-classified, reason required. ⚠️ In standalone
 *                 resolveByFixedTenant stamps a tenant on every request, so
 *                 these routes ARE guarded there; this table does not describe
 *                 that mode.
 *   excluded   := the table cannot drive it — `tableExclusions`, reason
 *                 required.
 *   unreachable:= permanently 401 / not mounted; printed on every run, never
 *                 silently forgotten.
 *   pending    := residual. MUST be empty.
 *
 * ⚠️ THIS GATE ASSERTS COVERAGE, NOT CORRECT REPLAY. The table proves the guard
 * is mounted ahead of each route and claims a key when a tenant is on the
 * context. It does NOT prove that a replay returns the stored response — that
 * needs a business-valid body per route, which is the expensive part and the
 * reason this exists. The surviving end-to-end replay specs remain the proof
 * that the mechanism works through a real route. A future reader must not
 * mistake the weaker guarantee for the stronger one. The JWT layer is STUBBED
 * in the suite, so tenant PRESENCE is assumed, not proved; `uncoveredByDesign`
 * is where that judgement lives.
 *
 * WHY THE EVIDENCE IS A WIRING CHECK AND NOT A HANDSHAKE. The obvious design is
 * an artifact handshake: the suite writes a JSON of the routes it drove and the
 * gate reads it. That does NOT work here — CI runs `lint` BEFORE `test:unit`
 * (.github/workflows/ci.yml), so on every clean checkout the gate would read a
 * stale or missing artifact. Instead the gate verifies the WIRING: the suite
 * file exists and imports `collect` from this very script, so the two cannot
 * drift apart on which routes exist. This is weaker than a handshake and the
 * reader should know which one they have: it proves the suite walks the same
 * surface, not that the suite passed.
 *
 * DISCOVERY LIMITS, stated rather than left to be discovered:
 *   - Only `server/api/**` is walked, reached from the `.route()` mounts in
 *     server/index.ts (directly, plus the `mount*Routes` groups split out
 *     into `server/routes-*.ts`) and followed recursively through sub-router
 *     mounts. A router that server/index.ts never mounts is invisible here.
 *   - Routes registered INLINE in server/index.ts (`app.post(...)` written in
 *     that file rather than in a sub-router) are outside the walk.
 *   - Routes registered through a helper function whose first parameter is
 *     named `router` (`registerR2VideoRoutes(mediaStudioRoutes)`) are followed,
 *     but only when the call is a bare top-level `registerX(someRouter);`
 *     statement. A helper called conditionally, or with a router built inline,
 *     is invisible.
 *   - A router's chain body runs from the `const X = createApiRouter()` line to
 *     the next TOP-LEVEL STATEMENT (`const`/`export`/`function`/…), not to the
 *     next line at column zero: several modules close a registration with a
 *     column-zero `}, { scopes: [...] })), async (c) => {`, and the old
 *     column-zero rule cut those chains off after their first route.
 *
 * THE COUNTERS ARE THE GATE, not a footnote. `declaredMutating` is a raw,
 * parser-independent scan of the source for mutating route declarations, keyed
 * by `<file>:<line>`; `resolvedMutating` is how many of those exact sites the
 * walk placed on a full path. **They must be equal, and the gate fails when
 * they are not.** For months they sat side by side in the baseline reading 316
 * and 306, and that difference of 10 was the precise number of routes the
 * parser could not see — inline `.openapi(createRoute({...}))` registrations it
 * silently dropped, including three money-moving `/services` routes that
 * appeared in no list at all. A counter that reports a hole without failing is
 * a note. A route form this parser does not understand must turn the gate RED,
 * not quietly shrink its coverage.
 *
 * Usage:
 *   node scripts/check-idempotency-coverage.mjs            # verify (exit 1 on drift)
 *   node scripts/check-idempotency-coverage.mjs --update   # regenerate `pending`
 *
 * Exit 0 = OK; exit 1 = drift, or zero routes parsed (fails closed).
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { read } from './lib/idempotency-parse.mjs';
import { collect } from './lib/idempotency-collect.mjs';
import {
    SUITE_FILE,
    checkSuiteWiring,
    findReasonlessEntries,
    routeMatches,
    classifyRoute,
} from './lib/idempotency-classify.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const BASELINE_PATH = join(__dirname, 'idempotency-baseline.json');

// Re-exported so existing importers (route-coverage.spec.ts,
// idempotency-coverage-gate.spec.ts) keep importing from this module.
export { collect } from './lib/idempotency-collect.mjs';
export { SUITE_FILE, checkSuiteWiring, findReasonlessEntries, routeMatches, classifyRoute } from './lib/idempotency-classify.mjs';

function main() {
    const update = process.argv.includes('--update');
    const routes = collect();

    // Fail closed. A parser that silently matches nothing reports a clean gate,
    // which is the failure mode this repo keeps rediscovering.
    if (routes.length === 0) {
        console.error(
            'Idempotency-coverage gate: parsed ZERO mutating routes — this gate would pass vacuously.\n' +
            'The route-declaration shape in server/api/ has probably changed. Fix the parser.'
        );
        process.exit(1);
    }

    const wiring = checkSuiteWiring(SUITE_FILE);

    const prior = existsSync(BASELINE_PATH) ? JSON.parse(read(BASELINE_PATH)) : {};
    const uncoveredByDesign = prior.uncoveredByDesign ?? {};
    const knownUnreachable = prior.knownUnreachable ?? {};
    const tableExclusions = prior.tableExclusions ?? {};
    const priorComment = Array.isArray(prior.comment) ? prior.comment : null;
    const priorCoverage = prior.coverage ?? null;

    const byDesignKeys = Object.keys(uncoveredByDesign);
    const unreachableKeys = Object.keys(knownUnreachable);
    const exclusionKeys = Object.keys(tableExclusions);
    const ctx = { unreachableKeys, byDesignKeys, exclusionKeys, suiteWired: wiring.ok };
    const classify = (r) => classifyRoute(r.route, ctx);

    const pendingNow = routes.filter(r => classify(r) === 'pending');
    const coverage = {
        declaredMutating: routes.declaredMutating,
        resolvedMutating: routes.resolvedMutating,
    };
    const unresolvedReport = () => {
        console.error(
            `Idempotency-coverage gate — ${routes.unresolved.length} mutating routes were ` +
            'DECLARED but could not be resolved to a path:'
        );
        for (const { site, text } of routes.unresolved) {
            console.error(`  x server/api/${site}`);
            console.error(`      ${text}`);
        }
        console.error('');
        console.error('The parser does not understand how these are registered, so they appear in');
        console.error('NO list in the baseline — not pending, not verified, not by-design. Their');
        console.error('retry safety is unaudited and this gate is quietly smaller than it claims.');
        console.error('');
        console.error('Do one of:');
        console.error('  - register them in a shape the walk follows: a router mounted (directly or');
        console.error('    transitively) from server/index.ts, chained with `.openapi(routeConst)`,');
        console.error("    `.openapi(createRoute({...}))`, or `.verb('/path', ...)`;");
        console.error('  - teach parseRouters() / parseRouteConsts() the new registration shape;');
        console.error('  - if the route is genuinely unreachable from server/index.ts, say so with a');
        console.error('    reason rather than leaving it silent.');
        console.error('Do NOT close the gap by lowering the declared count — that is the same');
        console.error('blindness written down as a number.');
    };

    if (update) {
        // --update regenerates `pending`; it cannot launder an unresolved
        // declaration, because the verify path recomputes the gap from source
        // every run rather than diffing it against the baseline.
        if (routes.unresolved.length > 0) unresolvedReport();
        writeFileSync(
            BASELINE_PATH,
            JSON.stringify({
                comment: priorComment ?? [
                    'Ledger for mutating-route retry safety. A route is VERIFIED when it is in',
                    'the table tests/unit/idempotency/route-coverage.spec.ts drives — that suite',
                    'imports collect() from this script, so both walk one source of paths. This',
                    'is COVERAGE (the guard is mounted ahead of the route and claims a key when',
                    'a tenant is present), NOT correct replay; the end-to-end replay specs are',
                    'the proof that a replay returns the stored response.',
                    'uncoveredByDesign holds hand-classified judgement calls with reasons and',
                    'supports a trailing `*` wildcard — and it means "no tenant reaches this IN',
                    'SAAS", because in standalone resolveByFixedTenant stamps a tenant on every',
                    'request and these routes ARE guarded there. tableExclusions holds routes',
                    'the table cannot drive, reason required. knownUnreachable is printed on',
                    'every run so it is never silently forgotten. `pending` MUST be empty.',
                ],
                coverage,
                knownUnreachable,
                uncoveredByDesign,
                tableExclusions,
                pending: pendingNow.map(r => r.route).sort(),
            }, null, 4) + '\n',
            'utf8'
        );
        console.log(`Updated ${BASELINE_PATH}: ${pendingNow.length} pending routes (${routes.length} distinct mutating paths from ${coverage.resolvedMutating} of ${coverage.declaredMutating} declarations).`);
        return;
    }

    if (!existsSync(BASELINE_PATH)) {
        console.error(`Idempotency-coverage gate: baseline missing at ${BASELINE_PATH}. Run with --update.`);
        process.exit(1);
    }

    const pendingBaseline = prior.pending ?? [];
    let failed = false;

    // THE structural check. These two counters sat side by side in the baseline
    // for months, 316 against 306, and the difference was the exact number of
    // mutating routes the parser could not place — inline
    // `.openapi(createRoute({...}))` registrations it dropped in silence. A
    // counter that reports a hole without failing is a note, not a gate.
    if (routes.unresolved.length > 0) {
        failed = true;
        unresolvedReport();
        console.error('');
    }

    if (priorCoverage && coverage.resolvedMutating < priorCoverage.resolvedMutating) {
        failed = true;
        console.error('Idempotency-coverage gate — route resolution DROPPED:');
        console.error(
            `  x resolved ${coverage.resolvedMutating} mutating routes; the baseline recorded ` +
            `${priorCoverage.resolvedMutating}. The parser stopped seeing part of the surface — ` +
            `fix the parser, or if routes were genuinely deleted, run --update and say so in the commit.`
        );
        console.error('');
    }

    const stillUnreachable = routes.filter(r => unreachableKeys.some(p => routeMatches(p, r.route)));
    if (stillUnreachable.length > 0) {
        console.warn('Idempotency-coverage gate — KNOWN UNREACHABLE (declared, not failing):');
        for (const r of stillUnreachable) {
            const key = unreachableKeys.find(p => routeMatches(p, r.route));
            console.warn(`  ! ${r.route} — ${knownUnreachable[key]}`);
        }
        console.warn('');
    }

    // THE evidence check. Every `verified` route rests on one file existing and
    // importing this walk; if it does not, the classification above has already
    // dropped the whole population to `pending`, and this says why.
    if (!wiring.ok) {
        failed = true;
        console.error('Idempotency-coverage gate — the table-driven suite is NOT WIRED:');
        console.error(`  x ${wiring.reason}`);
        console.error('');
    }

    // ⚠️ WHY BOTH HAND-MAINTAINED LISTS ARE POLICED HERE, and not by `pending`.
    //
    // Under the old string-literal definition, deleting an `uncoveredByDesign`
    // entry pushed its route straight into `pending` and the gate went red. That
    // is no longer true: the table drives EVERY route the walk finds, so a route
    // whose by-design entry is deleted simply reclassifies as `verified` and
    // nothing complains. The judgement "no tenant reaches this in saas" would
    // then evaporate silently — which is the failure mode this whole file exists
    // to prevent. So the lists are policed directly: an entry must name a route
    // that still exists, and must carry a written reason.
    for (const [label, map, keys] of [
        ['uncoveredByDesign', uncoveredByDesign, byDesignKeys],
        ['tableExclusions', tableExclusions, exclusionKeys],
    ]) {
        const reasonless = findReasonlessEntries(map);
        if (reasonless.length > 0) {
            failed = true;
            console.error(`Idempotency-coverage gate — ${label} entries with NO written reason:`);
            for (const k of reasonless) console.error(`  x ${k}`);
            console.error('');
            console.error('A bare entry is indistinguishable from a forgotten one. Say WHY: no tenant');
            console.error('reaches this route in saas, it owns its dedup, or the table cannot drive it.');
        }
        const staleKeys = keys.filter(k => !routes.some(r => routeMatches(k, r.route)));
        if (staleKeys.length > 0) {
            failed = true;
            console.error(`Idempotency-coverage gate — STALE ${label} (route gone, or renamed):`);
            for (const k of staleKeys) console.error(`  x ${k}`);
            console.error('');
            console.error('An entry that matches nothing is a judgement about a route that no longer');
            console.error('exists. Delete it, or fix the path it names.');
        }
    }

    if (pendingNow.length > 0) {
        failed = true;
        console.error('Idempotency-coverage gate — mutating routes with NO verified retry safety:');
        for (const r of pendingNow) {
            console.error(`  x ${r.route}  (server/api/${r.file})`);
            console.error(
                '      the table-driven suite drives every route this walk finds, so a residual ' +
                'here means the suite is not wired, or the route is excluded/by-design without ' +
                'an entry saying so'
            );
        }
        console.error('');
        console.error(`\`pending\` MUST be empty. Add the route to "uncoveredByDesign" (no tenant`);
        console.error('reaches it in saas, or it owns its dedup) or to "tableExclusions" (the table');
        console.error(`cannot drive it) in ${BASELINE_PATH}, with a written reason either way.`);
    }

    const stale = pendingBaseline.filter(p => !pendingNow.some(r => r.route === p));
    if (stale.length > 0) {
        failed = true;
        console.error('Idempotency-coverage gate — STALE pending entries (route gone, or now verified):');
        for (const p of stale) console.error(`  x ${p}`);
        console.error('');
        console.error('Delete them from the baseline (or run --update). A ratchet with dead');
        console.error('entries overstates the remaining debt and hides real regressions.');
    }

    if (failed) process.exit(1);
    const counts = { verified: 0, byDesign: 0, excluded: 0, unreachable: 0, pending: 0 };
    for (const r of routes) counts[classify(r)]++;
    console.log(
        `Idempotency-coverage gate: OK (${routes.length} mutating routes resolved; ` +
        `${counts.verified} verified by the coverage table, ${counts.byDesign} by design, ` +
        `${counts.excluded} table-excluded, ${counts.unreachable} unreachable, ` +
        `${counts.pending} pending). Coverage, not correct replay.`
    );
}

// Run only when executed directly, not when imported. `collect` is consumed by
// route-coverage.spec.ts, and an unguarded main() would run the whole gate --
// and call process.exit -- inside the test process.
// Normalize both sides to forward-slash lowercase so Windows drive letters
// don't break the comparison (same idiom as check-tenant-scoping.mjs).
const _scriptPath = new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1').toLowerCase();
const _argv1 = (process.argv[1] ?? '').replace(/\\/g, '/').toLowerCase();
if (_scriptPath === _argv1 || _argv1.endsWith('/check-idempotency-coverage.mjs')) {
    main();
}
