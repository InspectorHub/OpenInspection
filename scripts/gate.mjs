#!/usr/bin/env node
/**
 * Run one conformance gate by name: `npm run gate -- <name> [args...]`.
 *
 * The table is generated from scripts/lib/gate-registry.mjs — the single
 * source that also decides which rung runs each gate — so package.json
 * carries no per-gate script and a gate cannot exist in one list but not
 * the other. Each check stays its own module file; this dispatcher only
 * resolves the name to that file (plus the arguments its registry row
 * declares), forwards every extra argument, and exits with the check's
 * exit code.
 *
 * `npm run gate -- --list` prints every name with its rung. An unknown
 * name exits 2 and lists the known names: a typo must never read as a
 * clean run.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { SCRIPT_GATES, DUP_GATE, MANUAL_GATES, PRECOMMIT, PUSH } from './lib/gate-registry.mjs';
import { ROOT, run, runBin, runScript, stripSeparator, unknownName } from './lib/dispatch.mjs';

const ALL = [
    ...SCRIPT_GATES.map((g) => ({ ...g, kind: g.rung })),
    { ...DUP_GATE, kind: DUP_GATE.rung },
    ...MANUAL_GATES.map((g) => ({ ...g, kind: 'manual' })),
];
const byName = new Map(ALL.map((g) => [g.name, g]));
// The short registry key is accepted as an alias (`gate -- ds` is the name;
// `gate -- zerotrack` also finds zero-tracking).
for (const g of ALL) if (g.key && !byName.has(g.key)) byName.set(g.key, g);

const [name, ...rest] = process.argv.slice(2);
const forwarded = stripSeparator(rest);

if (name === '--list' || name === 'list') {
    for (const kind of [PRECOMMIT, PUSH, 'manual']) {
        const rows = ALL.filter((g) => g.kind === kind);
        console.log(`${kind} (${rows.length}):`);
        for (const g of rows) console.log(`  ${g.name.padEnd(28)} ${g.label}`);
    }
    console.log(`gate: ${ALL.length} names (${SCRIPT_GATES.length} registered, 1 duplicate-code, ${MANUAL_GATES.length} manual).`);
    process.exit(0);
}
if (!name || name === '--help' || name === '-h') {
    console.error('usage: npm run gate -- <name> [args...]   (npm run gate -- --list)');
    process.exit(name ? 0 : 2);
}

const gate = byName.get(name);
if (!gate) unknownName('gate', name, ALL.map((g) => g.name));

if (gate === ALL.find((g) => g.name === DUP_GATE.name)) {
    // jscpd is a third-party CLI, spawned directly rather than through npm.
    const entry = join(ROOT, 'node_modules', 'jscpd', 'run-jscpd.js');
    if (!existsSync(entry)) {
        console.error('gate dup: node_modules/jscpd is missing — run npm install first.');
        process.exit(1);
    }
    run(process.execPath, [entry, 'server', 'app', 'packages', ...forwarded]);
}
if (gate.bin) runBin(gate.bin, [...(gate.args ?? []), ...forwarded], gate.env);
runScript(gate.script, [...(gate.args ?? []), ...forwarded], gate.env);
