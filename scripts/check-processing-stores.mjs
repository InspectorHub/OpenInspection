#!/usr/bin/env node
/**
 * lint:processing-stores — every store this worker can reach has a registry entry.
 *
 * `compliance/processing-stores.jsonc` only means something if something reads
 * it. Left unread it is a document, and a document goes stale the first time
 * somebody adds a binding — which is precisely the failure it was written to
 * end, since the existing compliance gates read one filesystem input (the
 * Drizzle table directory) and so could only ever see database columns.
 *
 * ── Why this parses JSONC instead of grepping it ────────────────────────────
 * The first draft of this gate matched bindings with two regexes:
 *
 *     "binding"\s*:\s*"([A-Z_][A-Z0-9_]*)"
 *     "name"\s*:\s*"([a-z0-9-]+)"[^}]*"class_name"
 *
 * Run against the real configs they returned 14 names. Seventeen exist. The
 * four Durable Objects were missed because their binding is declared under
 * `name` in UPPER_SNAKE, which the second pattern's character class excludes;
 * RATE_LIMITER was missed because it lives in `unsafe.bindings` and has no
 * `class_name`; and two of the fourteen were not bindings at all but the
 * `name` field of the workflow whose binding had already been counted.
 *
 * A gate that undercounts its own input is the exact shape this repository
 * keeps rediscovering: it prints a confident number, the number is wrong, and
 * nothing about a green run says which. INSPECTION_DOC — the store with no
 * deletion path, the reason this program exists — was one of the five it
 * silently dropped. So the configs are parsed as JSON with comments stripped
 * and the whole tree is walked, which cannot miss a binding table nobody
 * remembered to enumerate. `stream` was such a table.
 *
 * ── Four inputs, four pairs of numbers, never merged ────────────────────────
 * Bindings, consumed queues and external processors are counted separately
 * because they fail differently: a platform binding count reading "complete"
 * while the email and AI sub-processors stayed invisible is a full-looking
 * registry that omits everyone data actually leaves the estate to. Env vars
 * are the fourth and are checked by ATTRIBUTION rather than by their own
 * entries — STREAM_CUSTOMER_SUBDOMAIN configures the STREAM store and does not
 * deserve a second row of its own.
 *
 * Usage: node scripts/check-processing-stores.mjs [--self-test]
 */
import { readFileSync } from 'node:fs';
import {
    stripJsonc, bindingsFromConfig, consumedQueues, adapterModules,
    findMissing, findStale, surfacesAreImplausible, findUnattributedVars,
    fieldProblems, selfTest, COORDINATES, DELETION_GAPS,
} from './lib/check-processing-stores-lib.mjs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const REGISTRY = join(ROOT, 'compliance', 'processing-stores.jsonc');
const CONFIGS = ['wrangler.jsonc', 'wrangler.saas.jsonc'];
const ADAPTER_DIRS = [
    join('server', 'lib', 'email', 'providers'),
    join('server', 'lib', 'ai', 'providers'),
];
/** Not a processor: the shared call-recording helper both provider families import. */
const ADAPTER_SKIP = /recording\.ts$/;
/** Vars naming an external endpoint or model. Each must be attributed to an entry. */
const TRACKED_VARS = ['AI_MODEL', 'SENDER_EMAIL', 'STREAM_CUSTOMER_SUBDOMAIN'];


// ── Driver ──────────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
if (args.includes('--self-test')) process.exit(selfTest() ? 0 : 1);
if (!selfTest()) {
    console.error('\n✘ processing-stores gate: its own self-test failed. Fix the gate before trusting it.');
    process.exit(1);
}

/** Which deploy mode each config describes, so an absent one names what it cost. */
const CONFIG_MODES = { 'wrangler.jsonc': 'standalone', 'wrangler.saas.jsonc': 'saas' };

const bindings = new Set();
const queues = new Set();
let configsRead = 0;
const configsMissing = [];
const unreadModes = new Set();
for (const name of CONFIGS) {
    let raw;
    try {
        raw = readFileSync(join(ROOT, name), 'utf8');
    } catch {
        // NOT a silent continue. `wrangler.saas.jsonc` is gitignored, so this is
        // the normal state on CI and on a fresh clone — and the gate used to
        // treat everything it declares as deleted.
        configsMissing.push(name);
        unreadModes.add(CONFIG_MODES[name]);
        continue;
    }
    const cfg = JSON.parse(stripJsonc(raw));
    bindingsFromConfig(cfg, bindings);
    consumedQueues(cfg, queues);
    configsRead++;
}

const adapters = adapterModules();
const registry = JSON.parse(stripJsonc(readFileSync(REGISTRY, 'utf8')));
const entries = registry.stores ?? [];

const manifestExports = new Set(
    [...readFileSync(join(ROOT, 'server', 'lib', 'compliance', 'retention-manifest.ts'), 'utf8')
        .matchAll(/export const ([A-Z_]+)/g)].map((m) => m[1]),
);

const missingBindings = findMissing(bindings, entries);
const staleBindings = findStale(bindings, entries, 'binding', unreadModes);
const missingQueues = findMissing(queues, entries, 'queues');
const staleQueues = findStale(queues, entries, 'queues', unreadModes);
const missingAdapters = findMissing(adapters, entries, 'external_processor');
const staleAdapters = findStale(adapters, entries, 'external_processor');
const unattributed = findUnattributedVars(TRACKED_VARS, entries);
const problems = entries.flatMap((e) => fieldProblems(e, manifestExports));

let coordsTotal = 0;
let coordsUnclassified = 0;
for (const e of entries) {
    for (const c of COORDINATES) {
        coordsTotal++;
        if ((e.role?.[c]?.legal_role ?? 'unclassified') === 'unclassified') coordsUnclassified++;
    }
}
const gaps = entries.filter((e) => DELETION_GAPS.includes(e.deletion_mechanism));

// Every pair side by side. A single total would let a complete binding sweep
// read as a complete registry while every sub-processor stayed invisible.
console.log(`\nprocessing stores — ${configsRead} of ${CONFIGS.length} config(s) read`);
// Printed EVERY run, not only when something is skipped. A gate that mentions
// its blind spot only while it happens to be blind is a gate nobody can audit
// on the day it goes green.
console.log(`  configs unreadable  : ${configsMissing.length}${configsMissing.length ? ` — ${configsMissing.join(', ')} (gitignored; the modes they declare cannot be checked for deletion)` : ''}`);
const unverifiable = [...(staleBindings.unverifiable ?? []), ...(staleQueues.unverifiable ?? [])];
console.log(`  names unverifiable  : ${unverifiable.length}${unverifiable.length ? ` — ${unverifiable.join(', ')}` : ''}`);
console.log(`  bindings            : ${bindings.size} declared / ${bindings.size - missingBindings.length} registered`);
console.log(`  consumed queues     : ${queues.size} declared / ${queues.size - missingQueues.length} registered`);
console.log(`  external processors : ${adapters.length} declared / ${adapters.length - missingAdapters.length} registered`);
console.log(`  tracked env vars    : ${TRACKED_VARS.length} declared / ${TRACKED_VARS.length - unattributed.length} attributed`);
console.log(`  entries             : ${entries.length}`);
console.log(`  role coordinates    : ${coordsTotal} total / ${coordsUnclassified} unclassified`);
console.log(`  deletion gaps       : ${gaps.length} of ${entries.length} entries have no deletion mechanism`);
for (const g of gaps) console.log(`      · ${g.binding ?? g.external_processor ?? (g.queues ?? []).join(',')} — ${g.deletion_mechanism}`);

let failed = false;
const report = (label, list, hint) => {
    if (list.length === 0) return;
    failed = true;
    console.error(`\n✘ ${label}:`);
    for (const x of list) console.error(`    ${x}`);
    if (hint) console.error(`  ${hint}`);
};

if (configsRead === 0) {
    console.error('\n✘ Read zero wrangler configs — the gate is looking in the wrong place, not passing.');
    failed = true;
}
if (surfacesAreImplausible(bindings)) {
    console.error('\n✘ Parsed zero bindings — that is a parse failure, not a worker with no stores.');
    failed = true;
}
if (adapters.length === 0) {
    console.error('\n✘ Found zero provider adapters — the directories moved, and this gate did not notice.');
    failed = true;
}
report('Declared bindings with no registry entry', missingBindings,
    'A store nobody registered is a store compliance cannot see.');
report('Registry entries naming a binding that no longer exists', staleBindings);
report('Consumed queues with no registry entry', missingQueues);
report('Registry entries naming a queue that no longer exists', staleQueues);
report('Provider adapters with no registry entry', missingAdapters,
    'Sub-processors are not bindings; they are where data leaves the estate.');
report('Registry entries naming an adapter that no longer exists', staleAdapters);
report('Tracked env vars attributed to no entry', unattributed,
    'Name the var in the env_vars of the store it configures.');
report('Entry field problems', problems);

if (failed) {
    console.error('\n  compliance/processing-stores.jsonc is the file to fix.\n');
    process.exit(1);
}

console.log('\n✓ Every reachable store has an entry.\n');
