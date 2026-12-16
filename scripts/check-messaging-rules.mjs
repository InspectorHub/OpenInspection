#!/usr/bin/env node
/**
 * gate -- messaging-rules — the jurisdiction rules are data, and the data has to
 * be citable, resolvable, and actually consulted.
 *
 * `compliance/messaging-rules.jsonc` records what a message class owes in a
 * jurisdiction. Three things can go wrong with a file like that, and only one of
 * them is visible by reading it:
 *
 *   1. A RULE NOBODY CAN CITE. This is the one that has already cost this
 *      repository twice — a TCPA quiet-hours range written wider than the
 *      regulation's own scope, and Washington recorded as carrying a signature
 *      exemption it does not have. Both came from second-hand summaries. So
 *      every requirement must name a citation, every citation must say what was
 *      read (`verified_against`) and when (`checked_on`), and a claim that a
 *      STATUTE exempts or does not reach us may not rest on a summary at all.
 *   2. A RULE THE SEND PATH CANNOT RESOLVE. The register is a document; the
 *      Worker enforces a table in `server/lib/sms/send-gate.ts`, because a
 *      Worker has no filesystem. A rule in one and not the other is a rule that
 *      reads as live and is not, so all four values of every rule are compared
 *      in both directions.
 *   3. A RULE THE SEND PATH IGNORES. A requirement may claim
 *      `enforced_by: "send-gate"` only if the gate's own
 *      `GATE_ENFORCED_REQUIREMENTS` names it, and the gate must actually call
 *      `rulesFor` — a table nothing consults is decoration with a legal
 *      vocabulary.
 *
 * ── UNVERIFIED IS COUNTED, NOT HIDDEN ───────────────────────────────────────
 * An unverified statutory claim that reads as verified is worse than an absent
 * one, so the count is printed on EVERY run, verified and unverified side by
 * side, and each unverified citation is named rather than totalled. A
 * requirement resting on no primary text at all is named too, and must state the
 * question that would settle it. None of this is a failure: recording "nobody
 * has read this" is the correct move. Recording it invisibly is not.
 *
 * ── "A STATUTE EXEMPTS US" IS NOT "OUR ARCHITECTURE DOES NOT TRIGGER IT" ─────
 * The register keeps those in two different fields and this gate keeps them
 * apart: `basis_kind: "architecture"` must carry the engineering fact, and
 * `statutory_exception` / `statute_scope` must carry primary text. An
 * `architecture_note` is allowed alongside any basis — being stricter than the
 * law is normal — but it can never BE the basis.
 *
 * ── ZERO IS A FAILURE ───────────────────────────────────────────────────────
 * Zero rules, zero citations, zero entries in the send path's table, or zero
 * `rulesFor` consult sites all mean this gate is looking at the wrong thing.
 * Each prints what it scanned beside what it found and stops the build.
 *
 * Usage: node scripts/check-messaging-rules.mjs [--self-test]
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    looseJson, codeTable, enforcedRequirements, consultSites,
    expand, compareWithCode, codeRulesNotInRegister, ignoredBySendPath,
    unusedCitations, registerIsImplausible,
    citationProblems, requirementProblems, ruleProblems,
    REQUIREMENT_KEYS, VERIFIED_AGAINST, PRIMARY, ENFORCERS,
} from './lib/messaging-rules-core.mjs';
import { selfTest } from './lib/messaging-rules-selftest.mjs';

// Re-exported so existing `import {...} from './check-messaging-rules.mjs'` sites keep working.
export {
    looseJson, extractObject, codeTable, enforcedRequirements, consultSites,
    expand, compareWithCode, codeRulesNotInRegister, citationProblems,
    requirementProblems, ruleProblems, ignoredBySendPath, unusedCitations,
    registerIsImplausible,
} from './lib/messaging-rules-core.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const REGISTER = join(ROOT, 'compliance', 'messaging-rules.jsonc');
// The TABLE and the GATE are two files. `send-gate.ts` crossed the 400-line
// ceiling and the rules moved to their own module along the seam the code
// already had — the table answers "what does the law require here", the gate
// answers "may THIS message go to THIS person now". So this script reads BOTH:
// the table from where it lives, and the consult from where it happens. Reading
// only one was how this gate briefly reported that the register enforced
// nothing, immediately after the split — which was true of the file it was
// looking at and false of the code.
const RULES_TABLE = join('server', 'lib', 'sms', 'messaging-rules.ts');
const SEND_GATE = join('server', 'lib', 'sms', 'send-gate.ts');

// ── Driver ──────────────────────────────────────────────────────────────────

const argv = process.argv.slice(2);
if (argv.includes('--self-test')) process.exit(selfTest() ? 0 : 1);
if (!selfTest()) {
    console.error('\n✘ messaging-rules gate: its own self-test failed. Fix the gate before trusting it.');
    process.exit(1);
}

let register;
try {
    register = JSON.parse(looseJson(readFileSync(REGISTER, 'utf8')));
} catch (err) {
    console.error(`\n✘ Could not read compliance/messaging-rules.jsonc: ${err.message}`);
    console.error('  Unreadable is a failure, not a pass.');
    process.exit(1);
}
const rules = register.rules ?? [];
const citations = register.citations ?? [];
const citationsById = new Map(citations.map((c) => [c.id, c]));

// The table and the consult live in two files since the split. Reading only one
// of them is how this gate briefly reported that the register enforced nothing.
const tableSource = readFileSync(join(ROOT, RULES_TABLE), 'utf8');
const gateSource = readFileSync(join(ROOT, SEND_GATE), 'utf8');
const table = codeTable(tableSource);
const enforced = enforcedRequirements(tableSource);
// The CONSULT is the one thing that must be in the gate itself: a table nothing
// calls is decoration, and calling it from its own module would prove nothing.
const consults = consultSites(gateSource);

const expanded = expand(rules);
const { unresolvable, mismatched } = compareWithCode(expanded, table);
const extraInCode = codeRulesNotInRegister(expanded, table);
const ignored = ignoredBySendPath(expanded, enforced);
const unused = unusedCitations(expanded, citations);

const problems = [
    ...rules.flatMap((r, i) => ruleProblems(r, i)),
    ...citations.flatMap((c, i) => citationProblems(c, i)),
    ...expanded.flatMap((e) => REQUIREMENT_KEYS.flatMap((k) =>
        requirementProblems(`${e.key} ${e.category}`, k, e.requirements[k], citationsById))),
];

// Enforcers must still exist where the register says they do.
const enforcerProblems = [];
const enforcersClaimed = new Set(expanded.flatMap((e) =>
    REQUIREMENT_KEYS.map((k) => e.requirements[k]?.enforced_by).filter(Boolean)));
for (const name of enforcersClaimed) {
    const spec = ENFORCERS[name];
    if (spec === null || spec === undefined) continue; // 'unenforced', or already reported above.
    const p = join(ROOT, spec.path);
    if (!existsSync(p)) enforcerProblems.push(`${name}: ${spec.path.split('\\').join('/')} does not exist`);
    else if (!spec.marker.test(readFileSync(p, 'utf8'))) {
        enforcerProblems.push(`${name}: ${spec.path.split('\\').join('/')} no longer contains ${spec.marker}`);
    }
}

// ── Census. Both numbers, every run. ────────────────────────────────────────
const allRequirements = expanded.flatMap((e) => REQUIREMENT_KEYS.map((k) => ({ id: `${e.key} ${e.category}.${k}`, r: e.requirements[k] })));
const withPrimary = allRequirements.filter(({ r }) =>
    PRIMARY.includes(citationsById.get(r?.basis_citation)?.verified_against));
const noPrimary = allRequirements.filter((x) => !withPrimary.includes(x));
const unknownValues = allRequirements.filter(({ r }) => r?.value === 'unknown');
const byRung = Object.fromEntries(VERIFIED_AGAINST.map((v) => [v, citations.filter((c) => c.verified_against === v)]));
const unenforcedReqs = allRequirements.filter(({ r }) => r?.enforced_by === 'unenforced');
const codeRuleCount = Object.values(table ?? {}).reduce((n, cats) => n + Object.keys(cats ?? {}).length, 0);
const architectureBased = allRequirements.filter(({ r }) => r?.basis_kind === 'architecture');

console.log('\nmessaging rules — compliance/messaging-rules.jsonc + ' + SEND_GATE.split('\\').join('/'));
console.log(`  jurisdictions       : ${new Set(expanded.map((e) => e.key)).size} register / ${Object.keys(table ?? {}).length} in the send path`);
console.log(`  rules (jurisdiction x category) : ${expanded.length} register / ${expanded.length - unresolvable.length} resolvable by the send path / ${codeRuleCount} in the send path`);
console.log(`  value comparisons   : ${expanded.length * REQUIREMENT_KEYS.length} compared / ${mismatched.length} disagree`);
console.log(`  requirements        : ${allRequirements.length} total / ${withPrimary.length} whose basis_citation is primary text / ${noPrimary.length} whose basis is weaker`);
for (const x of noPrimary) console.log(`      · basis not primary text: ${x.id} (${x.r?.basis_kind}, basis ${x.r?.basis_citation} = ${citationsById.get(x.r?.basis_citation)?.verified_against ?? 'unresolved'})`);
console.log(`  citations           : ${citations.length} total / ${byRung.primary_text.length} primary_text / ${byRung.primary_text_mirror.length} mirror / ${byRung.secondary_source.length} secondary / ${byRung.unverified.length} UNVERIFIED`);
for (const c of byRung.unverified) console.log(`      · unverified: ${c.id} — ${c.authority}`);
console.log(`  values 'unknown'    : ${unknownValues.length} of ${allRequirements.length} (each refuses at the gate)`);
for (const x of unknownValues) console.log(`      · ${x.id}`);
console.log(`  bases              : ${architectureBased.length} of ${allRequirements.length} rest on architecture rather than on a statute`);
console.log(`  enforcement        : ${enforced?.length ?? 0} requirement(s) named by GATE_ENFORCED_REQUIREMENTS / ${ignored.length} claimed-but-unnamed / ${unenforcedReqs.length} recorded as unenforced`);
for (const x of unenforcedReqs) console.log(`      · unenforced: ${x.id}`);
console.log(`  rulesFor consults in the send path : ${consults}`);

let failed = false;
const report = (label, list, hint) => {
    if (list.length === 0) return;
    failed = true;
    console.error(`\n✘ ${label}:`);
    for (const x of list) console.error(`    ${x}`);
    if (hint) console.error(`  ${hint}`);
};

if (registerIsImplausible(rules)) {
    console.error('\n✘ Read zero rules — that is a parse failure or the wrong file, not a register with no rules.');
    failed = true;
}
if (citations.length === 0) {
    console.error('\n✘ Read zero citations — every rule here is supposed to name one, so zero means nothing was checked.');
    failed = true;
}
if (table === null || codeRuleCount === 0) {
    console.error('\n✘ Found no MESSAGING_RULES table in the send path — the register enforces nothing.');
    failed = true;
}
if (enforced === null) {
    console.error('\n✘ Found no GATE_ENFORCED_REQUIREMENTS in the send path — cannot tell which rules it claims to enforce.');
    failed = true;
}
if (consults === 0) {
    console.error('\n✘ The send path never calls rulesFor. A table nothing consults is decoration:');
    console.error('  every value in the register could be wrong and no send would behave differently.');
    failed = true;
}
report('Register rules the send path cannot resolve', unresolvable,
    'A rule that reads as live and is not is worse than a rule nobody wrote.');
report('Send path rules the register never declared', extraInCode,
    'The enforceable table is a projection of the register, not a second opinion.');
report('Values the register and the send path disagree on', mismatched);
report('Requirements the send path ignores', ignored,
    "Either the gate must refuse on it, or the register must name the enforcer that does.");
report('Citations nothing cites', unused,
    'Remove it, or cite it. A quote in support of nothing is a claim nobody is making.');
report('Enforcers that moved', enforcerProblems);
report('Register problems', problems);

if (failed) {
    console.error('\n  compliance/messaging-rules.jsonc and the MESSAGING_RULES table are the two files to fix.\n');
    process.exit(1);
}

console.log('\n✓ Every rule is cited, resolvable by the send path, and enforced by something named.\n');
