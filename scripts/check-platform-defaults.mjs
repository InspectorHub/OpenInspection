#!/usr/bin/env node
/**
 * gate -- platform-defaults — the defaults we ship, and the ones we admit we cannot see.
 *
 * `compliance/platform-defaults.jsonc` records, for every default this engine
 * ships to a fresh workspace: who owns the value, what kind of decision it is,
 * and whether the controller must be able to override it.
 *
 * ── Why this is a SEPARATE, WEAKER gate than gate -- processing-stores ──────────
 * The store registry has a complete input: both wrangler configs declare every
 * store the worker can reach, so "declared" is a real denominator and a missing
 * entry is a provable omission. There is no such table for "every default we
 * ship". Defaults live in Drizzle `.default()` declarations, in module constants,
 * and in `??` / `if` branches inside services. This gate can enumerate exactly
 * one of those three: the `tenant_configs` `.default()` set. It cannot see a
 * hard-coded branch, and nothing about a green run says otherwise.
 *
 * So the numbers below are printed as a PARTIAL denominator, out loud, on every
 * run: the anchored set, plus a count of the `.default()` declarations in the
 * rest of the schema that are deliberately out of scope. Merging this register
 * into the store registry and gating them alike would make it look as complete
 * as that one — which is the exact failure this program exists to fix.
 *
 * ── What it does check, hard ────────────────────────────────────────────────
 *  1. Every `tenant_configs` `.default()` has an entry (and no entry names a
 *     column that no longer exists).
 *  2. The entry's recorded `default_value` still matches the literal in the
 *     schema. A default changing from 7 years to 10 without a re-review is the
 *     failure mode a register of static prose cannot catch.
 *  3. The entry's `property` still matches the Drizzle property for that column,
 *     so a rename on either side is visible.
 *  4. `decision_type` is on the taxonomy below, and anything not yet classified
 *     is `unreviewed` with a null basis — COUNTED and printed every run, never
 *     silently absent. An unreviewed default that reads as reviewed is worse
 *     than one openly marked open.
 *  5. A retention-shaped column is `controller_choice` with
 *     `controller_override: required`. How long client data is kept is not ours
 *     to decide quietly, so that rule is executable
 *     here rather than prose in a header nobody re-reads.
 *  6. Where an override is claimed, `override_surface` names a file that exists
 *     and mentions the column or property. A claimed override pointing at a
 *     moved file is a claim the register can no longer support.
 *
 * Zero parsed declarations, zero entries, or a table body it cannot find are all
 * HARD FAILURES: a gate that scanned nothing must not be mistakable for a gate
 * that found nothing.
 *
 * Usage: node scripts/check-platform-defaults.mjs [--self-test]
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    ANCHORS, anchorLabel, DECISION_TYPES, DEFAULT_OWNERS, OVERRIDE_STATES,
    stripJsonc, tableBody, parseDefaults, outOfScopeDefaults,
    findMissing, findStale, findValueDrift, findDuplicates,
    parseIsImplausible, fieldProblems, overrideSurfaceProblems,
} from './lib/platform-defaults-core.mjs';
import { selfTest } from './lib/platform-defaults-selftest.mjs';

// Re-exported so existing `import {...} from './check-platform-defaults.mjs'` sites keep working.
export {
    stripJsonc, blankTsComments, tableBody, balancedParen, parseDefaults, walk,
    outOfScopeDefaults, findMissing, findStale, findDuplicates,
    parseIsImplausible, findValueDrift, fieldProblems, overrideSurfaceProblems,
} from './lib/platform-defaults-core.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const REGISTER = join(ROOT, 'compliance', 'platform-defaults.jsonc');

// ── Driver ──────────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
if (args.includes('--self-test')) process.exit(selfTest() ? 0 : 1);
if (!selfTest()) {
    console.error('\n✘ platform-defaults gate: its own self-test failed. Fix the gate before trusting it.');
    process.exit(1);
}

let failed = false;
const die = (msg) => { console.error(`\n✘ ${msg}`); failed = true; };

let declared = [];
let bodyFound = ANCHORS.length > 0;
for (const a of ANCHORS) {
    const anchorPath = join(ROOT, a.file);
    if (!existsSync(anchorPath)) {
        die(`${anchorLabel(a)} is not there — the schema moved and this gate did not notice.`);
        bodyFound = false;
        continue;
    }
    const body = tableBody(readFileSync(anchorPath, 'utf8'), a.table, a.spreadObject);
    if (body === null) {
        die(`Could not find the '${a.table}' table in ${anchorLabel(a)} — that is a parse failure, not a table with no defaults.`);
        bodyFound = false;
        continue;
    }
    declared.push(...parseDefaults(body));
}

// The register is keyed by COLUMN alone, so two anchors sharing a column name
// would let one table's entry satisfy the other's requirement while every count
// still added up. Refuse rather than produce a green run that means less than it
// says. (Checked, not assumed: today the two anchored sets are disjoint.)
{
    const seen = new Map();
    for (const d of declared) seen.set(d.column, (seen.get(d.column) ?? 0) + 1);
    const collided = [...seen].filter(([, n]) => n > 1).map(([c]) => c);
    if (collided.length) {
        die(`Column name(s) declared in more than one anchored table: ${collided.join(', ')}. `
            + 'The register is keyed by column, so these cannot be told apart. Key it by '
            + 'table+column before anchoring a table that reuses a name.');
    }
}

const register = existsSync(REGISTER)
    ? JSON.parse(stripJsonc(readFileSync(REGISTER, 'utf8')))
    : null;
if (!register) die('compliance/platform-defaults.jsonc is not there.');
const entries = register?.defaults ?? [];

const missing = findMissing(declared, entries);
const stale = findStale(declared, entries);
const drift = findValueDrift(declared, entries);
const duplicates = findDuplicates(entries);
const problems = entries.flatMap((e) => fieldProblems(e));
const surfaceProblems = entries.flatMap((e) => overrideSurfaceProblems(
    e,
    (p) => existsSync(join(ROOT, p)),
    (p) => readFileSync(join(ROOT, p), 'utf8'),
));

const unreviewed = entries.filter((e) => e.decision_type === 'unreviewed');
const byType = Object.fromEntries(DECISION_TYPES.map((k) => [k, 0]));
const byOwner = Object.fromEntries(DEFAULT_OWNERS.map((k) => [k, 0]));
const byOverride = Object.fromEntries(OVERRIDE_STATES.map((k) => [k, 0]));
for (const e of entries) {
    if (e.decision_type in byType) byType[e.decision_type]++;
    if (e.default_owner in byOwner) byOwner[e.default_owner]++;
    if (e.controller_override in byOverride) byOverride[e.controller_override]++;
}
const outOfScope = outOfScopeDefaults();

// Both numbers, side by side, every run. "0 problems" alone cannot be told from
// a gate that scanned nothing.
console.log(`\nplatform defaults — anchored on ${ANCHORS.map((a) => `${a.table} in ${anchorLabel(a)}`).join(', ')}`);
console.log(`  .default() declarations : ${declared.length} declared / ${declared.length - missing.length} registered`);
console.log(`  register entries        : ${entries.length} total / ${unreviewed.length} unreviewed`);
console.log(`  value agreement        : ${declared.length - missing.length} compared / ${drift.length} drifted`);
console.log(`  decision_type          : ${DECISION_TYPES.map((k) => `${k} ${byType[k]}`).join(' · ')}`);
console.log(`  default_owner          : ${DEFAULT_OWNERS.map((k) => `${k} ${byOwner[k]}`).join(' · ')}`);
console.log(`  controller_override    : ${OVERRIDE_STATES.map((k) => `${k} ${byOverride[k]}`).join(' · ')}`);
const surfacesNamed = entries.filter((e) => e.override_surface).length;
console.log(`  override surfaces      : ${surfacesNamed} named / ${surfaceProblems.length} unsupported`);
console.log('  OUT OF SCOPE, uncounted by design:');
console.log(`      · ${outOfScope.count} further .default() declarations across ${outOfScope.files} schema file(s) outside ${ANCHORS.map((a) => a.table).join(' / ')}`);
console.log('      · every default that lives in a module constant or a code branch — this gate cannot enumerate those at all,');
console.log('        so the denominator above is PARTIAL and a green run is not a claim of completeness.');
for (const u of unreviewed) console.log(`  still unreviewed: ${u.column}`);

if (bodyFound && parseIsImplausible(declared)) {
    die(`Parsed zero .default() declarations from ${ANCHORS.map((a) => a.table).join(' / ')} — that is a parse failure, not tables with no defaults.`);
}
if (register && entries.length === 0) {
    die('The register has zero entries — an empty register cannot pass; it has not been written yet.');
}

const report = (label, list, hint) => {
    if (list.length === 0) return;
    failed = true;
    console.error(`\n✘ ${label}:`);
    for (const x of list) console.error(`    ${x}`);
    if (hint) console.error(`  ${hint}`);
};

report('Shipped defaults with no register entry', missing,
    'A default nobody classified is one we cannot say who decided.');
report('Register entries naming a column that no longer ships a default', stale);
report('More than one entry for the same column', duplicates,
    'Two answers for one default is no answer. Delete the copy.');
report('Recorded value no longer matches the schema', drift,
    'Re-review the default, then update the register. A silently changed default is an unreviewed one.');
report('Entry field problems', problems);
report('Unsupported override claims', surfaceProblems);

if (failed) {
    console.error('\n  compliance/platform-defaults.jsonc is the file to fix.\n');
    process.exit(1);
}

console.log(`\n✓ Every anchored default is classified — and the limit above is stated, not hidden.\n`);
