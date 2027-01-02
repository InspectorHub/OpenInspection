#!/usr/bin/env node
/**
 * Architecture ratchet — the censuses behind the 2027-01 architecture review,
 * as shrink-only counts plus exact parity checks.
 *
 * The review found debt that is real but too large to retire in one change:
 * domain logic with no single home (app importing server/lib, server
 * importing the editor package's shared folder), a cyclic server layering at
 * type level, handler DB access, inline schemas, cast erosion, flat folders,
 * barrel fan-in, duplicated helpers, gate-script duplication, size-split
 * i18n files, skipped e2e suites and config sprawl. Each is counted here
 * against `scripts/architecture-ratchet-baseline.json`; a count may fall
 * freely and may never rise. Lowering a count is the fix; raising the
 * baseline is a reviewed decision, never a reflex.
 *
 * Beside the counts sit parity checks that must hold exactly, because the
 * registries they compare are hand-maintained mirrors of each other:
 * route-client registries, the service registry vs the DI switch, the four
 * publish workflows (identical modulo package name — the filename is bound
 * to each package's trusted-publisher entry, so they cannot be merged into
 * one reusable workflow without changing what npm sees), and the generated
 * worker types (hand edits counted, additions live in env-extras.d.ts).
 *
 *   node scripts/check-architecture-ratchet.mjs            # gate
 *   node scripts/check-architecture-ratchet.mjs --update   # re-take counts
 *   node scripts/check-architecture-ratchet.mjs --self-test
 */
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import {
    aliasParityProblems, buildImportGraph, countEdges, fanIn, parseImports, stronglyConnectedComponents,
} from './lib/import-graph.mjs';
import { stripComments } from './lib/route-source.mjs';
import { countE2eSkips } from './lib/e2e-skip-census.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE = join(ROOT, 'scripts', 'architecture-ratchet-baseline.json');
// Read once, reuse: metrics() runs a dozen regexes over overlapping file
// sets (prodTs alone is scanned by five censuses), and parityProblems
// re-reads several of the same files. The cache is per-process and the
// tree does not change under a gate run, so a cached text cannot go stale
// within the run that read it.
const readCache = new Map();
const read = (f) => {
    if (!readCache.has(f)) readCache.set(f, readFileSync(join(ROOT, f), 'utf8'));
    return readCache.get(f);
};
// Index, not HEAD: a staged config deletion/addition must move the census
// before it is committed, while untracked local configs stay excluded.
const indexed = execSync('git ls-files --cached -z', { cwd: ROOT, encoding: 'utf8' }).split('\0')
    .filter((f) => f && existsSync(join(ROOT, f)));
const tracked = execSync('git ls-files --cached --others --exclude-standard -z', {
    cwd: ROOT, encoding: 'buffer', maxBuffer: 64 * 1024 * 1024,
}).toString('utf8').split('\0').filter((f) => f && existsSync(join(ROOT, f)));
const prodTs = tracked.filter((f) => /\.(ts|tsx)$/.test(f)
    && /^(app|server|packages|workers)\//.test(f)
    && !/\.(test|spec)\.tsx?$/.test(f) && !f.endsWith('tsup.config.ts') && !f.includes('/paraglide/') && !f.includes('/i18n/generated/'));
const countIn = (files, re) => files.reduce((n, f) => { re.lastIndex = 0; return n + (read(f).match(re) ?? []).length; }, 0);
const filesMatching = (files, re) => files.filter((f) => { re.lastIndex = 0; return re.test(read(f)); }).length;

/**
 * Declared env names nobody reads. Word-boundary matching, not substring:
 * `includes(name)` counts a short name as read whenever a LONGER identifier
 * containing it appears (`DB` inside `DB_NAME`), which is a false negative
 * in exactly the direction a shrink-only census must not have — the count
 * reads low and the improvement looks real.
 */
function envDeclaredUnreadCount(names, readersText) {
    return names.filter((name) => !new RegExp(`\\b${name}\\b`).test(readersText)).length;
}

function selfTest({ quiet = false } = {}) {
    const problems = [];
    const parsed = parseImports("import type { A } from './a';\nimport { b } from './b';\nexport { c } from './c';\n");
    if (parsed.length !== 3 || !parsed[0].typeOnly || parsed[1].typeOnly) problems.push('import parser misclassifies type-only edges');
    const mixed = parseImports("import List, { type Row } from './list';\nimport { type Only } from './only';\n");
    if (mixed.length !== 2 || mixed[0].typeOnly || !mixed[1].typeOnly) problems.push('import parser drops a mixed default import from the value graph');
    const wildcard = parseImports("// worker 404s /api/platform/* unless saas\nimport { a } from './a';\n/** doc */\nimport { b } from './b';\n");
    if (wildcard.length !== 2) problems.push('a /* inside a line comment swallows the imports after it');
    const inString = parseImports("const s = '/*';\nimport { c } from './c';\nconst t = '*/';\n");
    if (inString.length !== 1) problems.push('a comment opener inside a string literal eats real code');
    const inRegex = parseImports("const r = /\\/*/;\nimport { d } from './d';\n");
    if (inRegex.length !== 1) problems.push('a regex literal is read as a comment opener');
    const sameLine = parseImports("import { e } from './e'; import { f } from './f';\n");
    if (sameLine.length !== 2) problems.push('a second static import on one line is missing from the graph');
    const lazyComment = parseImports("import/* lazy */('./lazy');\n");
    if (lazyComment.length !== 1 || lazyComment[0].spec !== './lazy') problems.push('a dynamic import with a comment before the parenthesis is missing');
    const inStringText = parseImports('const s = "; import \'./fake\'"; const t = "import (\'./also-fake\')";\n');
    if (inStringText.length !== 0) problems.push('specifiers quoted in string literals become graph edges');
    const importType = parseImports("type T = import('./only-type').Foo;\nconst load = () => import('./runtime');\n");
    if (importType.length !== 2 || !importType[0].typeOnly || importType[1].typeOnly) {
        problems.push('import-type positions count as value edges, or runtime dynamic imports as type edges');
    }
    const computed = parseImports('const load = (name) => import(`./${name}`);\n');
    if (computed.length !== 0) problems.push('computed dynamic import gained an edge — update the documented blind spot in import-graph.mjs');
    // Alias parity negative controls: a planted tsconfig alias the graph
    // does not resolve, and a planted target outside the graph prefix,
    // must both be flagged; the matching declaration must pass.
    const plantedAlias = aliasParityProblems([{ file: 'tsconfig.json', paths: { '@core/planted/*': ['./packages/planted/src/*'] } }]);
    if (!plantedAlias.some((p) => p.includes('@core/planted'))) problems.push('alias parity misses a tsconfig alias with no import-graph entry');
    const plantedTarget = aliasParityProblems([{ file: 'tsconfig.json', paths: { '@core/field-ui/*': ['./packages/elsewhere/*'] } }]);
    if (!plantedTarget.some((p) => p.includes('outside the import-graph prefix'))) problems.push('alias parity misses a tsconfig target outside the graph prefix');
    const matchingAlias = aliasParityProblems([{ file: 'packages/field-ui/tsconfig.json', paths: { '@core/shared-ui': ['../shared-ui/src/index.ts'] } }]);
    if (matchingAlias.some((p) => p.includes('@core/shared-ui'))) problems.push('alias parity flags a matching tsconfig declaration');
    // Env word-boundary negative control: DB appears only inside DB_NAME,
    // so it is unread; DB_NAME itself is read.
    if (envDeclaredUnreadCount(['DB', 'DB_NAME'], 'const x = env.DB_NAME;') !== 1) {
        problems.push('env census counts a short name as read via a longer identifier containing it');
    }
    if (envDeclaredUnreadCount(['DB'], 'const x = env.DB;') !== 0) problems.push('env census misses a genuine read');
    // E2E skip census: a skip named in a comment is not skipped surface.
    const census = countE2eSkips(["test.skip('a', () => {});\n// describe.skip mentioned in prose\n"]);
    if (census.skipHits !== 1 || census.describeSkips !== 0) problems.push('e2e skip census counts comment prose as skipped surface');
    const cyclic = new Map([['a', new Set(['b'])], ['b', new Set(['a'])], ['c', new Set(['a'])]]);
    const sccs = stronglyConnectedComponents(cyclic);
    if (sccs.length !== 1 || sccs[0].length !== 2) problems.push('SCC detector misses a two-file cycle');
    const acyclic = new Map([['a', new Set(['b'])], ['b', new Set()]]);
    if (stronglyConnectedComponents(acyclic).length !== 0) problems.push('SCC detector flags an acyclic graph');
    if (problems.length) {
        for (const p of problems) console.error(`  ✘ self-test: ${p}`);
        process.exit(1);
    }
    if (!quiet) console.log('architecture-ratchet self-test: import parser and cycle detector flag what they must and pass what they must not.');
}

function metrics() {
    const graph = buildImportGraph(ROOT);
    const valueSccs = stronglyConnectedComponents(graph.valueEdges);
    const allSccs = stronglyConnectedComponents(graph.allEdges);
    const serverFiles = prodTs.filter((f) => f.startsWith('server/'));
    const apiFiles = prodTs.filter((f) => f.startsWith('server/api/'));
    const gateScripts = tracked.filter((f) => /^scripts\/check-.*\.mjs$/.test(f));
    const flat = (dir) => tracked.filter((f) => f.startsWith(dir) && !f.slice(dir.length).includes('/')).length;
    const envNames = [...read('server/types/hono.ts').matchAll(/^\s{4}([A-Z][A-Z0-9_]+)\??:/gm)].map((m) => m[1]);
    const envReaders = prodTs.filter((f) => f !== 'server/types/hono.ts').map((f) => read(f)).join('\n');
    return {
        // Domain-kernel boundary debt: pure logic reached across a package seam.
        appToServerLibValueEdges: countEdges(graph.valueEdges, 'app/', 'server/lib/'),
        appToServerValueEdges: countEdges(graph.valueEdges, 'app/', 'server/'),
        serverToFieldUiSharedImporters: new Set(
            [...graph.allEdges].filter(([from, to]) => from.startsWith('server/')
                && [...to].some((t) => t.startsWith('packages/field-ui/src/shared/'))).map(([from]) => from),
        ).size,
        // Server layering: lib must not import services; cycles shrink only.
        libToServicesValueEdges: countEdges(graph.valueEdges, 'server/lib/', 'server/services/'),
        valueCycleCount: valueSccs.length,
        valueCycleMaxSize: valueSccs[0]?.length ?? 0,
        typeCycleMaxSize: allSccs[0]?.length ?? 0,
        // Barrel fan-in ceiling.
        maxFanIn: fanIn(graph.allEdges)[0]?.[1] ?? 0,
        // Handler and schema discipline.
        directDbApiFiles: filesMatching(apiFiles, /\bdb\.(select|insert|update|delete)\(/),
        inlineZodObjectApiFiles: filesMatching(apiFiles, /\bz\.object\(/),
        rawPrepareRunFiles: filesMatching(serverFiles, /\b(rawDb|db)\.(prepare|run)\(/),
        // Type-safety erosion at the seams.
        asUnknownAsProd: countIn(prodTs, /\bas unknown as\b/g),
        asAnyProd: countIn(prodTs, /\bas any\b/g),
        // Dead/deprecated surface and duplicated primitives.
        deprecatedProd: countIn(prodTs, /@deprecated/g),
        duplicateHelperDefs: countIn(prodTs, /function (sha256Hex|isUniqueViolation|toBase64Url|fromBase64Url)\b/g),
        nodeApiProd: countIn(prodTs, /(?:\bfrom|\bimport\s*(?:\(\s*)?)\s*['"]node:|process\.env/g),
        // Gate apparatus duplication.
        gateWalkDefs: countIn(gateScripts, /function walk(Files)?\b/g),
        gateStripCommentsDefs: countIn(gateScripts, /function stripComments\b/g),
        // Flat god folders.
        flatAppRoutes: flat('app/routes/'),
        flatServerLib: flat('server/lib/'),
        flatServerServices: flat('server/services/'),
        flatServerApi: flat('server/api/'),
        // Catalogue/config/asset sprawl.
        i18nSplitFiles: tracked.filter((f) => /^messages\/[^/]+\/.*-\d+\.json$/.test(f)).length,
        configFiles: indexed.filter((f) => /(^|\/)(tsconfig[^/]*|vitest[^/]*|playwright[^/]*|knip[^/]*|drizzle\.config[^/]*|wrangler[^/]*|eslint\.config[^/]*|vite\.config[^/]*|release-please[^/]*)\.(json|jsonc|ts|js|mjs)$/.test(f) || f.includes('project.inlang/')).length,
        publicIconFiles: tracked.filter((f) => f.startsWith('public/icons/')).length,
        envDeclaredUnread: envDeclaredUnreadCount(envNames, envReaders),
        // Skipped e2e surface, counted by the shared census the e2e
        // coverage gate also uses (comment-stripped; caps are this
        // baseline's e2eSkipHits/e2eDescribeSkip for both gates).
        ...(() => {
            const { skipHits, describeSkips } = countE2eSkips(
                tracked.filter((f) => f.startsWith('tests/e2e/') && /\.spec\.tsx?$/.test(f)).map((f) => read(f)),
            );
            return { e2eSkipHits: skipHits, e2eDescribeSkip: describeSkips };
        })(),
        // hub-ui published surface width (test floor is checked as parity below).
        hubUiExportStatements: (read('packages/hub-ui/src/index.ts').match(/^export /gm) ?? []).length,
        // Hand edits inside the generated worker types (one documented marker remains).
        generatedHandMarkers: (read('worker-configuration.d.ts').match(/Hand-(added|maintained)/g) ?? []).length,
    };
}

function parityProblems() {
    const problems = [];
    const setEq = (label, a, b) => {
        const only = (x, y) => [...x].filter((v) => !y.has(v));
        if (only(a, b).length || only(b, a).length) {
            problems.push(`${label}: registries disagree (only in first: ${only(a, b).join(', ') || 'none'}; only in second: ${only(b, a).join(', ') || 'none'})`);
        }
    };
    // Import-graph aliases vs every tracked tsconfig's paths: the graph
    // and the compiler must resolve the same specifier set, or the census
    // silently drops (or invents) edges. Parsed with the TypeScript
    // config reader, not JSON.parse — the configs are JSONC.
    const tsconfigs = tracked.filter((f) => /(^|\/)tsconfig[^/]*\.json$/.test(f)).map((file) => {
        const parsed = ts.parseConfigFileTextToJson(file, read(file));
        if (parsed.error) problems.push(`${file}: tsconfig does not parse (${ts.flattenDiagnosticMessageText(parsed.error.messageText, ' ')})`);
        return { file, paths: parsed.config?.compilerOptions?.paths ?? {} };
    });
    problems.push(...aliasParityProblems(tsconfigs));
    // Route registries: barrel types, client constructions, mounts, interface.
    const barrel = new Set([...read('packages/api-types/index.ts').matchAll(/export type \{ ([^}]+) \}/g)]
        .flatMap((m) => m[1].split(',').map((s) => s.trim())));
    const client = read('app/lib/api-client.server.ts');
    setEq('api-types barrel vs api-client constructions', barrel,
        new Set([...client.matchAll(/mk<(\w+)>/g)].map((m) => m[1])));
    const iface = client.match(/export interface Api \{([\s\S]*?)\n\}/)?.[1] ?? '';
    setEq('api-client interface vs api-mounts',
        new Set([...iface.matchAll(/^\s+(\w+):/gm)].map((m) => m[1])),
        new Set([...read('app/lib/api-mounts.ts').matchAll(/^\s+(\w+):\s*['"]/gm)].map((m) => m[1])));
    // Mount association: every client mount path must have its own route()
    // registration. A descendant of a registered prefix does not count:
    // '/api' itself is registered (events, notification preferences), so
    // prefix acceptance would wave through any '/api/...' typo. Nested
    // mounts are registered explicitly today (e.g. /api/calendar/events),
    // so exact match is the whole rule. Both quote styles count on both
    // sides — a representation change must not skip validation.
    const serverMounts = new Set(tracked.filter((f) => /^server\/(index|routes-[^/]+)\.ts$/.test(f)).flatMap((f) => [...stripComments(read(f)).matchAll(/\.route\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1])));
    for (const m of stripComments(read('app/lib/api-mounts.ts')).matchAll(/^\s+(\w+):\s*['"]([^'"]+)['"]/gm)) {
        if (!serverMounts.has(m[2])) problems.push(`api-mounts ${m[1]} -> ${m[2]} has no matching route() registration in server/index.ts or server/routes-*.ts`);
    }
    // Service registry vs DI switch.
    const services = read('server/types/app-services.ts').match(/export interface AppServices \{([\s\S]*?)\n\}/)?.[1] ?? '';
    setEq('AppServices vs DI switch',
        new Set([...services.matchAll(/^\s+(\w+)[?:]/gm)].map((m) => m[1])),
        new Set([...read('server/lib/middleware/di.ts').matchAll(/case '(\w+)':/g)].map((m) => m[1])));
    // Publish workflows identical modulo package name.
    const workflows = ['field-ui', 'hub-ui', 'data-package', 'offline-package'].map((pkg) => ({
        pkg,
        text: read(`.github/workflows/publish-${pkg}.yml`).split(pkg).join('<pkg>').split('release-check-field-ui').join('release-check-<pkg>'),
    }));
    for (const wf of workflows.slice(1)) {
        if (wf.text !== workflows[0].text) problems.push(`publish-${wf.pkg}.yml has drifted from publish-${workflows[0].pkg}.yml beyond the package name`);
    }
    // Package/root publish surface and prepare honesty.
    const rootPkg = JSON.parse(read('package.json'));
    if (rootPkg.private !== true) problems.push('root package.json is not private');
    if (/catch\(e\)\{\};try\{execSync\('node scripts\/gen-version/.test(rootPkg.scripts.prepare ?? '')) {
        problems.push('prepare script swallows gen-version/i18n failures again');
    }
    const sharedUi = JSON.parse(read('packages/shared-ui/package.json'));
    if (sharedUi.private !== true) problems.push('shared-ui is not private — its npm exit is unfinished');
    if (existsSync(join(ROOT, 'packages/shared-ui/tsup.config.ts'))) problems.push('shared-ui tsup config is back');
    // Test hooks keep both guards and schema validation.
    // Exact shapes on comment-stripped text: a substring anywhere in the
    // file would still match a comment, an unused helper, or an || weakening.
    const hooks = stripComments(read('server/api/test-hooks.ts'));
    if (!hooks.includes("return env.E2E_EMAIL_SINK === '1' && env.ENVIRONMENT === 'test';")
        || hooks.includes("ENVIRONMENT === 'development'")
        || !/testHooks\.use\('\*',[\s\S]{0,200}?testHooksOpen\(c\.env\)/.test(hooks)
        || !hooks.includes('TestHookCalendarConnectionSchema.safeParse(')) {
        problems.push('test hooks lost their second guard, router gate, or schema validation');
    }
    // Generated-type drift: hand-declared extras must not duplicate names
    // the generated file now emits (regeneration retires the extra).
    const generated = read('worker-configuration.d.ts');
    for (const m of read('server/types/env-extras.d.ts').matchAll(/^\s+(\w+)[?:]/gm)) {
        if (new RegExp(`^\\s+${m[1]}[?:]`, 'm').test(generated)) {
            problems.push(`env-extras ${m[1]} is now emitted by worker-configuration.d.ts — delete the hand-declared extra`);
        }
    }
    // hub-ui interface test floor: the published surface keeps direct tests.
    const hubTests = tracked.filter((f) => f.startsWith('packages/hub-ui/src/') && /\.test\.tsx?$/.test(f)).length;
    if (hubTests < 4) problems.push(`hub-ui has ${hubTests} test file(s); the interface floor is 4`);
    return problems;
}

if (process.argv.includes('--self-test')) {
    selfTest();
    process.exit(0);
}
// The parser/cycle controls run on every gate invocation, not only under
// --self-test: a scanner regression otherwise just shifts the census, and
// a shrink-only count reads a drop as an improvement.
selfTest({ quiet: true });

const current = metrics();
if (Object.values(current).every((v) => v === 0)) {
    console.error('architecture-ratchet: every census read zero — the scan is broken, not the tree clean.');
    process.exit(1);
}
if (process.argv.includes('--update')) {
    writeFileSync(BASELINE, `${JSON.stringify(current, null, 2)}\n`);
    console.log(`architecture-ratchet: baseline re-taken (${Object.keys(current).length} counts).`);
    process.exit(0);
}
const baseline = JSON.parse(readFileSync(BASELINE, 'utf8'));
const problems = parityProblems();
const improved = [];
for (const [key, value] of Object.entries(current)) {
    if (!(key in baseline)) problems.push(`${key}: no baseline entry — run --update and review the number`);
    else if (value > baseline[key]) problems.push(`${key}: ${value} > baseline ${baseline[key]} — this census may only shrink`);
    else if (value < baseline[key]) improved.push(`${key} ${baseline[key]} -> ${value}`);
}
console.log(`architecture-ratchet: examined ${prodTs.length} production source file(s) · ${Object.keys(current).length} shrink-only count(s) · ${improved.length} improved · ${problems.length} problem(s)`);
if (improved.length) console.log(`  improved (run --update to lock in): ${improved.join('; ')}`);
if (problems.length) {
    for (const p of problems) console.error(`  ✘ ${p}`);
    process.exit(1);
}
console.log('  ✓ no census grew and every hand-maintained registry agrees with its mirror.');
