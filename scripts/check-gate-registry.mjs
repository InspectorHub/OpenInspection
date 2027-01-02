#!/usr/bin/env node
/**
 * Gate-registry coverage gate.
 *
 * Gates have no per-gate npm script any more: `npm run gate -- <name>`
 * resolves every name from `scripts/lib/gate-registry.mjs`, which is also
 * the list that decides which rung runs each gate. That removes the old
 * failure mode (a lint script registered nowhere, green forever) and
 * introduces its mirror image: a registry row whose name the dispatcher
 * cannot resolve, a fix hint pointing at a command that does not exist, or
 * a per-gate script creeping back into package.json beside the registry,
 * where the two lists can drift apart again.
 *
 * So this check proves, from the registry and package.json together:
 *   - every gate name (registered, duplicate-code, manual) is unique;
 *   - every registered gate's fix hint is exactly the dispatcher command
 *     for its name — the hint is generated from the name, never retyped;
 *   - every manual gate carries a reason, and every alias points at a
 *     registered gate whose script lists the aliased check;
 *   - every gate script file exists;
 *   - package.json defines the `gate` dispatcher and NO per-gate script;
 *   - every UNREGISTERED exclusion still names something real (a manual
 *     gate or a verify:* script that exists).
 *
 * Both numbers print on every run, pass or fail. A gate that speaks only
 * when it is angry cannot be checked on the day it is quiet.
 *
 * Usage: node scripts/check-gate-registry.mjs   (npm run gate -- gate-registry)
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCRIPT_GATES, DUP_GATE, MANUAL_GATES, UNREGISTERED } from './lib/gate-registry.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const scripts = JSON.parse(readFileSync(`${ROOT}/package.json`, 'utf8')).scripts;

const registered = [...SCRIPT_GATES, DUP_GATE];
const all = [...registered, ...MANUAL_GATES];
const errors = [];

// Zero of anything here means the reader is broken, not that the repo is clean.
if (registered.length === 0 || MANUAL_GATES.length === 0) {
    console.error('gate registry: the registry lists ZERO gates in a section — an empty list would pass every check below.');
    process.exit(1);
}

const names = all.map((g) => g.name);
const duplicates = names.filter((n, i) => names.indexOf(n) !== i);
if (duplicates.length) errors.push(`duplicate gate name(s): ${[...new Set(duplicates)].join(', ')}`);

for (const gate of registered) {
    const expected = `npm run gate -- ${gate.name}`;
    if (gate.fix !== expected) {
        errors.push(`${gate.key}: fix hint "${gate.fix}" is not the dispatcher command "${expected}"`);
    }
}

for (const gate of all) {
    if (gate.script && !existsSync(join(ROOT, 'scripts', gate.script))) {
        errors.push(`${gate.name}: script scripts/${gate.script} does not exist`);
    }
}

for (const gate of MANUAL_GATES) {
    if (!gate.reason || gate.reason.trim().length <= 10) {
        errors.push(`${gate.name}: manual gate carries no reason — an exclusion with no reason is indistinguishable from an oversight`);
    }
    if (gate.aliasOf) {
        const target = registered.find((g) => g.name === gate.aliasOf);
        if (!target) {
            errors.push(`${gate.name}: alias of ${gate.aliasOf}, which is not a registered gate`);
        } else if (gate.script !== target.script) {
            errors.push(`${gate.name}: alias runs scripts/${gate.script}, but ${gate.aliasOf} runs scripts/${target.script}`);
        } else {
            const check = gate.args?.[gate.args.indexOf('--only') + 1];
            const source = readFileSync(join(ROOT, 'scripts', gate.script), 'utf8');
            if (!check || !source.includes(`name: '${check}'`)) {
                errors.push(`${gate.name}: scripts/${gate.script} no longer lists the ${check} check`);
            }
        }
    }
}

if (!scripts.gate) errors.push('package.json defines no `gate` dispatcher script');
const perGateScripts = Object.keys(scripts).filter((k) => k.startsWith('lint:'));
if (perGateScripts.length) {
    errors.push(
        `${perGateScripts.length} per-gate script(s) are back in package.json beside the registry:\n` +
        perGateScripts.map((s) => `    ${s} — gates are named in scripts/lib/gate-registry.mjs and run via npm run gate -- <name>`).join('\n'),
    );
}

const manualNames = new Set(MANUAL_GATES.map((g) => g.name));
const stale = [...UNREGISTERED.keys()].filter((k) => !manualNames.has(k) && !(k in scripts));
if (stale.length) {
    errors.push(
        `${stale.length} exclusion(s) name neither a manual gate nor a script package.json defines:\n` +
        stale.map((s) => `    ${s} — drop it from UNREGISTERED`).join('\n'),
    );
}

// Baseline review discipline: census baselines whose entries carry no
// per-entry date are reviewed as a file, by an owner, before a date. Past
// that date this gate fails until somebody re-decides the census — a
// baseline nobody re-reads is how deferred becomes permanent.
const BASELINE_REVIEWS = {
    'submit-guard-baseline.json': { owner: 'maintainers', reviewBy: '2027-07-02' },
    'tenant-email-allowlist.json': { owner: 'maintainers', reviewBy: '2027-07-02' },
    'tenant-scoping-baseline.json': { owner: 'maintainers', reviewBy: '2027-07-02' },
    'mutating-route-guard-allowlist.json': { owner: 'maintainers', reviewBy: '2027-07-02' },
    'middleware-budget-baseline.json': { owner: 'maintainers', reviewBy: '2027-07-02' },
    'content-version-baseline.json': { owner: 'maintainers', reviewBy: '2027-07-02' },
    'architecture-ratchet-baseline.json': { owner: 'maintainers', reviewBy: '2027-07-02' },
    'file-size-baseline.json': { owner: 'maintainers', reviewBy: '2027-07-02' },
    'test-file-size-baseline.json': { owner: 'maintainers', reviewBy: '2027-07-02' },
};
const todayIso = new Date().toISOString().slice(0, 10);
for (const [file, review] of Object.entries(BASELINE_REVIEWS)) {
    const parsed = new Date(`${review.reviewBy}T00:00:00Z`);
    const realDate = /^\d{4}-\d{2}-\d{2}$/.test(review.reviewBy) && !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === review.reviewBy;
    if (typeof review.owner !== 'string' || review.owner.trim().length < 3 || !realDate) {
        errors.push(`scripts/${file}: baseline review metadata is malformed (owner/reviewBy) — fix it, do not let a typo waive the review`);
    } else if (!existsSync(join(ROOT, 'scripts', file))) errors.push(`baseline review names scripts/${file}, which does not exist`);
    else if (review.reviewBy < todayIso) errors.push(`scripts/${file}: baseline review date ${review.reviewBy} (owner ${review.owner}) has passed — re-decide the census and re-date it`);
}

if (errors.length) {
    for (const e of errors) console.error(`  ✘ ${e}`);
    console.error(
        `\ngate registry: ${registered.length} registered · ${MANUAL_GATES.length} manual · ` +
        `${names.length} gate names · ${perGateScripts.length} per-gate scripts in package.json.`,
    );
    process.exit(1);
}

console.log(
    `gate registry: ${registered.length} registered · ${MANUAL_GATES.length} manual · ` +
    `${names.length} gate names · 0 per-gate scripts in package.json.`,
);
console.log('  ✓ every gate is named once in the registry and reachable via npm run gate -- <name>.');
