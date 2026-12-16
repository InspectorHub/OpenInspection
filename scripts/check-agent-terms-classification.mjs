#!/usr/bin/env node
/**
 * Agent-terms route classification gate.
 *
 * The agent-terms middleware is mounted on `*` and keyed on the actor, so a new
 * agent route is behind it without anyone remembering. That default is the safe
 * one. Its cost is that the OPPOSITE decision is invisible: a route deliberately
 * left open and a route nobody has looked at are both spelled as absence from a
 * short hand-kept exemption list.
 *
 * `server/lib/middleware/agent-terms-routes.ts` replaces that list with a table
 * carrying one row per agent-reachable path, each answering in prose whether
 * using it requires the agent to be bound by the Agent Terms; the exempt Set is
 * derived from the rows that answer no. This gate is the half that cannot be
 * forgotten: it reads the routers the application mounts, and fails when a path
 * has no row.
 *
 * ---------------------------------------------------------------------------
 * DO NOT CONFUSE THIS WITH `gate -- agent-routes`
 * ---------------------------------------------------------------------------
 * `scripts/check-agent-routes.mjs` is about UI route PREFIXES under
 * `app/routes/agent-layout.tsx` and which sign-in door a session lands on. It
 * shares three words with this gate and has nothing to do with it. Different
 * registry key (`agenttermsclass` against `agentroutes`), different input,
 * different failure.
 *
 * ---------------------------------------------------------------------------
 * BOTH NUMBERS, EVERY RUN
 * ---------------------------------------------------------------------------
 * Routes examined prints beside routes flagged, pass or fail, plus what was
 * skipped and why. Zero flagged is a pass. **Zero examined is a hard failure** —
 * it means the reader is broken, not that the repo is clean. This repository has
 * shipped gates that ran green because they could not reach their target: one
 * searched for a word a cleanup had renamed, one was anchored to a line ending
 * so a whole section went invisible. A gate that speaks only when it is angry
 * cannot be checked on the day it is quiet.
 *
 * ---------------------------------------------------------------------------
 * LIMITS, stated so a green run is not read as more than it is
 * ---------------------------------------------------------------------------
 *   - The universe is the three mounts an authenticated agent session reaches
 *     with its own cookie: `/api/agent`, `/api/agent-signup`, `/api/identities`.
 *     Mounts are matched EXACTLY, which is what keeps the staff-facing
 *     `/api/agents` router (plural, different audience) out of the reckoning.
 *   - `GET /agent/magic-login` is mounted at the ROOT rather than under one of
 *     those, and is therefore not examined here. It is a redeem endpoint reached
 *     without a session in every normal flow. Counted and named in the skip
 *     line, never dropped silently.
 *   - Anything under `/api/public` is outside the middleware entirely: the JWT
 *     middleware short-circuits those paths before it classifies anybody, so the
 *     actor variable is never set. That is a third answer — outside the
 *     reckoning — and `server/api/unsubscribe.ts` says in its own header that it
 *     must never be moved into the exempt list.
 *   - Routes are read from source, statically. The companion spec
 *     `tests/unit/legal/agent-terms-classification.spec.ts` reads the same
 *     universe from the RUNNING application and asserts the two agree, which is
 *     the positive control on this parser going blind.
 *   - A router may be a chain or plain statements (`app.openapi(a, …); app.route('/', b);`); both are read
 *     (`scripts/lib/router-registrations.mjs`). A registration the reader cannot follow is a reader PROBLEM.
 *
 * Usage:
 *   node scripts/check-agent-terms-classification.mjs
 *   node scripts/check-agent-terms-classification.mjs --self-test
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    AGENT_MOUNTS,
    TABLE,
    collectAgentRoutes,
    collectBindingTable,
} from './check-agent-terms-classification-parse.mjs';

// Re-exported so existing import sites keep working: the reader lives in
// ./check-agent-terms-classification-parse.mjs, this file is the CLI + judgement.
export { AGENT_MOUNTS } from './check-agent-terms-classification-parse.mjs';
export {
    collectAgentRoutes,
    collectBindingTable,
    literalString,
    normalizeRoutePath,
    joinPath,
    parseModule,
    parseMounts,
} from './check-agent-terms-classification-parse.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/* ──────────────────────────────── the judgement ────────────────────────────── */

const MIN_REASON_CHARS = 20;

/** Compare the universe against the table. Pure; the self-test drives it. */
export function evaluate(universe, rows) {
    const classified = new Set(rows.map((row) => row.path));
    const mounted = new Set(universe);

    const unclassified = universe.filter((path) => !classified.has(path));
    const orphaned = rows.map((row) => row.path).filter((path) => path && !mounted.has(path));
    const patterned = rows
        .filter((row) => row.requiresBinding === false && /[:*{]/.test(row.path ?? ''))
        .map((row) => row.path);
    const undecided = rows.filter((row) => row.requiresBinding === null).map((row) => row.path);
    const reasonless = rows
        .filter((row) => (row.why ?? '').trim().length < MIN_REASON_CHARS)
        .map((row) => row.path);
    const seen = new Map();
    for (const row of rows) seen.set(row.path, (seen.get(row.path) ?? 0) + 1);
    const duplicated = [...seen].filter(([, n]) => n > 1).map(([path]) => path);

    const findings = [
        ['reach this route with an agent session and answer nothing — add a row saying whether using it requires the agent to be bound', unclassified],
        ['are named in the table but mounted nowhere — a stale exempt string is indistinguishable from a live exemption', orphaned],
        ['are exempt AND written as a route pattern — the match is exact, so this exempts nothing at all', patterned],
        ['carry no readable requiresBinding value', undecided],
        [`carry a reason shorter than ${MIN_REASON_CHARS} characters — the table answers a question and a blank answers none`, reasonless],
        ['appear on more than one row — two answers to one question, and the second wins silently', duplicated],
    ].filter(([, items]) => items.length > 0);

    const flagged = findings.reduce((sum, [, items]) => sum + items.length, 0);
    return { examined: universe.length, flagged, findings };
}

/* ─────────────────────────────────── CLI ───────────────────────────────────── */

/** The whole run; `readFile` and `io` are injectable so a test can drive this over fixtures. */
export function run(readFile = (relative) => (existsSync(join(ROOT, relative)) ? readFileSync(join(ROOT, relative), 'utf8') : null), io = console) {
    const universeResult = collectAgentRoutes({ readFile });
    const tableSource = readFile(TABLE);
    if (tableSource === null) {
        io.error(`agent-terms classification: could not read ${TABLE} — the reader is broken, not the repo.`);
        return 1;
    }
    const { rows, found } = collectBindingTable(tableSource);
    if (!found) {
        io.error('agent-terms classification: AGENT_ROUTE_BINDING was not found in its own module — the reader is broken, not the repo.');
        return 1;
    }

    const result = evaluate(universeResult.paths, rows);

    io.log(
        `agent-terms classification: examined ${result.examined} agent-reachable route(s) · `
        + `flagged ${result.flagged} · rows in the table ${rows.length} · `
        + `mounts descended ${universeResult.mountsExamined} of ${universeResult.mountsSeen} declared `
        + `(${universeResult.skipped.length} skipped: not one of ${AGENT_MOUNTS.join(', ')})`,
    );

    // Zero examined means the reader is broken, not that the repo is clean.
    if (result.examined === 0) {
        io.error('  ✘ ZERO routes examined. A gate that reaches nothing passes everything — the reader is broken, not the repo.');
        return 1;
    }
    if (rows.length === 0) {
        io.error('  ✘ the classification table is EMPTY — an empty table would leave every route below unanswered and still print a count.');
        return 1;
    }

    if (universeResult.problems.length) {
        for (const problem of universeResult.problems) io.error(`  ✘ reader problem: ${problem}`);
        return 1;
    }

    if (result.flagged === 0) {
        io.log('  ✓ every agent-reachable route says whether using it requires the agent to be bound.');
        return 0;
    }

    for (const [why, items] of result.findings) {
        io.error(`  ✘ ${items.length} route(s) ${why}:`);
        for (const item of items) io.error(`      ${item}`);
    }
    io.error(`\n  fix: ${TABLE}`);
    return 1;
}

/* ───────────────────────────────── self-test ───────────────────────────────── */

const FIXTURE_ENTRY = `
import agentRoutes from './api/agent';
import identityRoutes from './api/identity';
import agentsRoutes from './api/agents';
const app = new OpenAPIHono()
  .route('/api/agent', agentRoutes)
  .route('/api/identities', identityRoutes)
  .route('/api/agents', agentsRoutes);
`;

const FIXTURE_AGENT = `
import { createRoute } from '@hono/zod-openapi';
import { createApiRouter } from '../lib/openapi-router';
import prefRoutes from './agent/prefs';
const listRoute = createRoute(withMcpMetadata({ method: 'get', path: '/referrals' }, {}));
const noticeRoute = createRoute({ method: 'delete', path: '/notices/{id}' });
const agentRoutes = createApiRouter()
  .route('/', prefRoutes)
  .openapi(listRoute, async () => {})
  .openapi(noticeRoute, async () => {});
export default agentRoutes;
`;

const FIXTURE_PREFS = `
import { createRoute } from '@hono/zod-openapi';
const getRoute = createRoute({ method: 'get', path: '/notification-preferences' });
const prefRoutes = createApiRouter().openapi(getRoute, async () => {});
export default prefRoutes;
`;

const FIXTURE_IDENTITY = `
import { createRoute } from '@hono/zod-openapi';
const identityRoutes = createApiRouter().openapi(exportRoute, async () => {});
const exportRoute = createRoute({ method: 'post', path: '/account/export' });
export default identityRoutes;
`;

const FIXTURE_AGENTS = `
export const agentsRoutes = createApiRouter().openapi(inviteRoute, async () => {});
const inviteRoute = createRoute({ method: 'post', path: '/invite' });
`;

const FIXTURE_FILES = {
    'server/index.ts': FIXTURE_ENTRY,
    'server/api/agent.ts': FIXTURE_AGENT,
    'server/api/agent/prefs.ts': FIXTURE_PREFS,
    'server/api/identity.ts': FIXTURE_IDENTITY,
    'server/api/agents.ts': FIXTURE_AGENTS,
};

const FIXTURE_UNIVERSE = [
    '/api/agent/notices/:id',
    '/api/agent/notification-preferences',
    '/api/agent/referrals',
    '/api/identities/account/export',
];

// The file-size split: the entry composes a `mountXRoutes` group that holds
// the `.route(...)` calls, instead of mounting the routers itself.
const FIXTURE_SPLIT_ENTRY = `
import { mountAdminAgentRoutes } from './routes-admin-agent';
const app = new OpenAPIHono();
const routes = mountAdminAgentRoutes(app);
`;

const FIXTURE_SPLIT_MOUNT = `
import agentRoutes from './api/agent';
import identityRoutes from './api/identity';
export function mountAdminAgentRoutes(app) {
  return app.route('/api/agent', agentRoutes).route('/api/identities', identityRoutes);
}
`;

function selfTest() {
    const failures = [];
    const check = (label, actual, expected) => {
        const a = JSON.stringify(actual);
        const e = JSON.stringify(expected);
        if (a === e) { console.log(`  ✓ ${label}`); return; }
        failures.push(`${label}\n      expected ${e}\n      actual   ${a}`);
        console.error(`  ✘ ${label}`);
    };

    const readFixture = (path) => FIXTURE_FILES[path] ?? null;
    const universe = collectAgentRoutes({ readFile: readFixture });

    // The reader itself: mounts resolved through an import, a nested `.route()`,
    // an OpenAPI `{id}` normalised to `:id`, and the staff-facing `/api/agents`
    // NOT swept in by a prefix match on `/api/agent`.
    check('reads the fixture universe', universe.paths, FIXTURE_UNIVERSE);
    check('reports no reader problems on the fixture', universe.problems, []);
    check('skips the mount that is not an agent mount', universe.skipped, ['/api/agents → agentsRoutes']);

    // The split form: the entry composes a mount group, and the agent mounts
    // live in that group file rather than in the entry itself.
    const splitFiles = {
        'server/index.ts': FIXTURE_SPLIT_ENTRY,
        'server/routes-admin-agent.ts': FIXTURE_SPLIT_MOUNT,
        'server/api/agent.ts': FIXTURE_AGENT,
        'server/api/agent/prefs.ts': FIXTURE_PREFS,
        'server/api/identity.ts': FIXTURE_IDENTITY,
        'server/api/agents.ts': FIXTURE_AGENTS,
    };
    const split = collectAgentRoutes({ readFile: (path) => splitFiles[path] ?? null });
    check('follows a mount group split out of the entry', split.paths, FIXTURE_UNIVERSE);
    check('reports no reader problems on the split fixture', split.problems, []);
    check('counts the mounts descended from the group', [split.mountsExamined, split.mountsSeen], [2, 2]);

    const complete = FIXTURE_UNIVERSE.map((path) => ({
        path, requiresBinding: true, why: 'a reason long enough to be a reason',
    }));
    check('a fully classified table passes', evaluate(universe.paths, complete).flagged, 0);
    check('and still reports what it examined', evaluate(universe.paths, complete).examined, 4);

    const missingOne = complete.filter((row) => row.path !== '/api/agent/referrals');
    const missing = evaluate(universe.paths, missingOne);
    check('an unclassified route is flagged', missing.flagged, 1);
    check('and is NAMED, not counted', missing.findings[0][1], ['/api/agent/referrals']);

    // The blinding case. A reader that reaches nothing must fail, not pass.
    const blind = evaluate([], complete);
    check('an empty universe flags nothing — which is why the CLI treats it as fatal', blind.flagged, 4);
    check('and the CLI\'s own guard sees zero examined', blind.examined, 0);

    const patterned = [
        { path: '/api/agent/notices/:id', requiresBinding: false, why: 'a reason long enough to be a reason' },
        ...complete.filter((row) => row.path !== '/api/agent/notices/:id'),
    ];
    check('an exemption written as a pattern is flagged', evaluate(universe.paths, patterned).flagged, 1);

    const orphan = [...complete, { path: '/api/agent/gone', requiresBinding: true, why: 'a reason long enough to be a reason' }];
    check('a row naming an unmounted path is flagged', evaluate(universe.paths, orphan).flagged, 1);

    const blank = complete.map((row, i) => (i === 0 ? { ...row, why: 'too short' } : row));
    check('a row with no real reason is flagged', evaluate(universe.paths, blank).flagged, 1);

    // The table reader, over the shape the real module is written in.
    const parsed = collectBindingTable(
        "export const AGENT_ROUTE_BINDING = [{ path: '/a', requiresBinding: false, why: 'one ' + 'two' }];",
        'fixture.ts',
    );
    check('reads a row out of source', parsed.rows, [{ path: '/a', why: 'one two', requiresBinding: false }]);
    check('and knows when the table is absent', collectBindingTable('export const OTHER = [];', 'fixture.ts').found, false);

    console.log(`\nagent-terms classification self-test: ${failures.length === 0 ? 'PASS' : 'FAIL'} · ${failures.length} failure(s)`);
    if (failures.length) {
        for (const failure of failures) console.error(`  ✘ ${failure}`);
        return 1;
    }
    return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
    process.exit(process.argv.includes('--self-test') ? selfTest() : run());
}
