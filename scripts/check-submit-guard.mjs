#!/usr/bin/env node
/**
 * scripts/check-submit-guard.mjs — client submit-guard gate (#106).
 *
 * Every user-initiated mutation must leave the browser through
 * `useGuardedSubmit`, which contains the double click AND carries the
 * idempotency key the server-side guard reads. A raw `fetcher.submit()` does
 * neither: it disables nothing, does not flip `fetcher.state` before the handler
 * returns, and sends no key — so both halves of a double click reach the action
 * inside a single render and the server sees two genuinely distinct requests.
 *
 * ⚠️ THIS GATE BANS A CALL SHAPE, NEVER A LITERAL NAME. The obvious rule —
 * search for `fetcher.submit(` — sees 74 of the 157 call sites in `app/` and
 * reports green. The other 83 wear 53 distinct identifiers (`coverFetcher`,
 * `deleteFetcher`, `credFetcher`, `mappingFetcher`, …). The regex is therefore
 * `\w*[Ff]etcher\.submit\s*\(`, and the five-fetcher positive control in
 * tests/unit/platform/check-submit-guard.spec.ts asserts a COUNT so that a
 * literal-name implementation reads red rather than covering half the tree.
 *
 * ⚠️ THAT PARAGRAPH WAS HALF TRUE, AND THE HALF THAT WAS NOT COST FIVE SITES.
 * `\w*[Ff]etcher\.submit` covers 53 identifiers, and every one of them ENDS IN
 * "fetcher" — so it is still a name rule, just a generous one. A fetcher called
 * `write`, `send` or `resend` was invisible: not reported, not baselined, not
 * counted in the awaiting ceiling, and therefore not even visible as debt.
 * `findSubmitCallSites` now runs a SECOND pass over the names each file
 * DECLARES with `useFetcher` (see FETCHER_DECL), which is what the source
 * actually says a fetcher is. Five real call sites arrived that way the day it
 * landed, across StaffNoticeBell, CommunicationSection and messages.tsx.
 *
 * KNOWN, WRITTEN-DOWN HOLE: a call split across lines (`fetcher\n  .submit(`)
 * does not match. No site in the tree is written that way today, and widening
 * the regex across newlines makes it match unrelated member chains.
 *
 * SECOND KNOWN HOLE: a fetcher obtained without a `const x = useFetcher()`
 * declaration — destructured, returned from a helper hook, or handed in as a
 * prop under a name that does not say fetcher — is still invisible to both
 * passes. No site in the tree is written that way today.
 *
 * RULE B — `busy` (see findBusyViolations). The guard contains the double
 * click, but a button with no pending affordance still LOOKS live. Both
 * destructurings type-check identically, so this is the one half of the
 * conversion the compiler cannot see. Rule B is HARD: no baseline, because the
 * population is small and everything written after this gate lands is written
 * converted.
 *
 * ⚠️ FAILS CLOSED WHEN IT CANNOT SEE. Scanning too few files, or finding zero
 * call sites, is a FAILURE — "found nothing" and "looked at nothing" produce the
 * same empty result, and this repo has shipped that mistake before.
 *
 * RULE C — the AWAITING ratchet (see evaluateAwaitingRatchet). The baseline's
 * two populations are not equal: an EXEMPT entry is a decision, an AWAITING one
 * is a debt. The key ratchet above stops a raw submit arriving SILENTLY, and
 * nothing else — "new" means "not in the baseline", and the baseline is written
 * by a flag, so the honest way to add debt was always `--update` plus an
 * AWAITING reason — and the awaiting count went UP over the gate's first months
 * while every run reported `0 new`. Rule C freezes the awaiting TOTAL in
 * `submit-guard-awaiting-ceiling.json` and fails when it moves in either
 * direction: upward is new debt, downward is a ceiling that has gone slack and
 * is holding free slots open for it. `--update` may only ever LOWER the
 * ceiling, so a new AWAITING entry cannot be laundered by re-running the flag —
 * raising it takes a hand edit of a committed file, which is a diff that says
 * "I am adding debt" out loud.
 *
 * The ceiling is stored PER FILE, and the per-file numbers are diagnosis, not
 * enforcement: the verdict is on the total (so moving a component between files
 * is not a false alarm), while the message NAMES the files that went over or
 * under (so a failure points somewhere rather than reporting an integer).
 *
 * Usage:
 *   node scripts/check-submit-guard.mjs            # verify (exit 1 on a new hit)
 *   node scripts/check-submit-guard.mjs --update   # rewrite the baseline and
 *                                                  # TIGHTEN the awaiting ceiling,
 *                                                  # then exit 1 until every new
 *                                                  # entry carries a written reason
 */
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative, sep, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { enclosingSymbol, makeKey } from './lib/symbol-baseline.mjs';
import { findSubmitCallSites, callSignature } from './lib/submit-guard-scan.mjs';
import { isBusyRuleConsumer, findBusyViolations } from './lib/submit-guard-busy.mjs';
import {
    SCAN_ROOTS,
    awaitingByFile,
    evaluateAwaitingRatchet,
    evaluate,
} from './lib/submit-guard-verdict.mjs';

// Re-exported so existing importers (tests/unit/platform/check-submit-guard.spec.ts)
// keep importing the pure functions from this module.
export { findSubmitCallSites } from './lib/submit-guard-scan.mjs';
export { isBusyRuleConsumer, findBusyViolations } from './lib/submit-guard-busy.mjs';
export { awaitingByFile, evaluateAwaitingRatchet, evaluate } from './lib/submit-guard-verdict.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const BASELINE_PATH = join(__dirname, 'submit-guard-baseline.json');
/**
 * The frozen awaiting count, per file. Committed, and seeded BY HAND — there is
 * deliberately no `--seed` flag, because every automatic path that can create
 * this file is also a path that can reset it, and a ratchet you can reset by
 * running a command is not a ratchet.
 */
const AWAITING_CEILING_PATH = join(__dirname, 'submit-guard-awaiting-ceiling.json');

/**
 * ⚠️ THE CEILING IS NOW `{}` — ZERO, AND THAT WAS A HAND EDIT. The burn-down
 * finished: all 94 AWAITING entries were converted, and the 51 that remain are
 * exemptions with written reasons. `--update` REFUSED to write the zero (see
 * updateCeiling: a zero written from a marker that may simply have stopped
 * matching would retire the ratchet by accident), which is the correct refusal
 * and the reason this is a hand edit rather than a flag.
 *
 * What that costs, said out loud: the `awaitingTotal === 0 && ceilingTotal > 0`
 * detector-broke branch below can no longer fire, because both numbers are now
 * zero. The marker's own liveness is instead pinned in
 * tests/unit/platform/check-submit-guard.spec.ts, where `awaitingByFile` is
 * handed a genuine `AWAITING #106 CONVERSION` reason and must count it — a
 * positive control that does not depend on any debt still existing in the tree.
 *
 * What it buys: the ratchet is now at its strictest. Any new AWAITING entry is
 * `1 > 0` and fails on the spot, so debt can only be added by hand-raising this
 * file again — a diff that says "I am adding debt" out loud.
 */

const EXT = /\.(ts|tsx)$/;
const SKIP_DIR = new Set(['node_modules', 'build', 'dist', '.types', '.types-tsgo', 'paraglide', '__tests__']);
const SKIP_FILE = /\.(test|spec)\.(ts|tsx)$/;

/**
 * Files excluded by path. Each needs a SENTENCE, not a name — a bare entry is
 * indistinguishable from a forgotten one.
 */
const ALLOW = new Map([
    [
        'app/hooks/useGuardedSubmit.ts',
        'the hook itself — this is the one legitimate raw fetcher.submit in the tree, ' +
        'at line 71, and it is the call every other site is being routed through.',
    ],
]);

/** Every `.ts`/`.tsx` under `dir`, recursively, skipping tests and generated trees. */
function walk(dir, acc) {
    let entries;
    try {
        entries = readdirSync(dir, { withFileTypes: true });
    } catch {
        return acc;
    }
    for (const entry of entries) {
        if (SKIP_DIR.has(entry.name)) continue;
        const p = join(dir, entry.name);
        if (entry.isDirectory()) walk(p, acc);
        else if (EXT.test(entry.name) && !SKIP_FILE.test(entry.name)) acc.push(p);
    }
    return acc;
}

/** The frozen ceiling, or null when it cannot be read or parsed. */
function readCeiling() {
    try {
        const parsed = JSON.parse(readFileSync(AWAITING_CEILING_PATH, 'utf8'));
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
        return null;
    }
}

function main() {
    const update = process.argv.includes('--update');
    const files = [];
    for (const r of SCAN_ROOTS) walk(join(ROOT, r), files);

    let excluded = 0;
    let busyConsumers = 0;
    let rawSites = 0;
    /** baseline key -> "rel:line  context" */
    const hits = new Map();
    const busyViolations = [];
    for (const abs of files) {
        const rel = relative(ROOT, abs).split(sep).join('/');
        if (ALLOW.has(rel)) {
            excluded++;
            continue;
        }
        let src;
        try {
            src = readFileSync(abs, 'utf8');
        } catch {
            continue;
        }
        for (const hit of findSubmitCallSites(src)) {
            rawSites++;
            const base = makeKey(rel, enclosingSymbol(src, hit.index), callSignature(src, hit.index));
            // Two sites CAN be byte-identical inside one function — RequestDetail
            // fires the same `load-signers` submit from two effects, and
            // inspection-edit uploads through the same multipart call twice. An
            // ordinal keeps them distinct without reintroducing line numbers:
            // it moves only when one of the duplicates is added or removed,
            // which is precisely when the key SHOULD move.
            let key = base;
            for (let n = 2; hits.has(key); n++) key = `${base} #${n}`;
            hits.set(key, `${rel}:${hit.line}  ${hit.context}`);
        }
        if (!isBusyRuleConsumer(src)) continue;
        busyConsumers++;
        for (const v of findBusyViolations(src)) {
            busyViolations.push(`${rel}:${v.line}  { ${v.binding} }\n      ${v.reason}`);
        }
    }

    const baseline = existsSync(BASELINE_PATH) ? JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) : {};
    const scannedCount = files.length - excluded;
    const result = evaluate({ hits, baseline, scannedCount, busyConsumers, busyViolations, rawSites });

    const awaitingFiles = awaitingByFile(baseline);
    const ceiling = readCeiling();
    const ratchet = evaluateAwaitingRatchet({ awaiting: awaitingFiles, ceiling });

    // Printed on EVERY run, pass or fail. A gate that only reports its verdict
    // cannot be checked on the day it is green.
    const baselineKeys = Object.keys(baseline);
    const awaiting = ratchet.awaitingTotal;
    console.log(
        `[submit-guard] scanned ${scannedCount} files (${excluded} excluded), ` +
        `${rawSites} call sites (${hits.size} baseline keys), ${baselineKeys.length} baselined ` +
        `(${baselineKeys.length - awaiting} exempt, ${awaiting} awaiting conversion), ` +
        `${result.violations.length} new`
    );
    console.log(`[submit-guard] busy rule: ${busyConsumers} consumer files checked, ${busyViolations.length} violations`);
    console.log(
        `[submit-guard] awaiting ratchet: ${awaiting} awaiting across ${awaitingFiles.size} file(s), ` +
        `ceiling ${ratchet.ceilingTotal} across ${ceiling === null ? 'UNREADABLE' : Object.keys(ceiling).length} file(s) ` +
        `(${ratchet.over.length} over, ${ratchet.under.length} under)`
    );

    if (update) return runUpdate(hits, baseline, ceiling);

    for (const failure of [...result.failures, ...ratchet.failures]) {
        console.error(`[submit-guard] FAIL — ${failure}`);
    }

    if (busyViolations.length > 0) {
        console.error(`[submit-guard] FAIL — ${busyViolations.length} useGuardedSubmit consumer(s) drop \`busy\`:`);
        for (const v of busyViolations) console.error(`  x ${v}`);
        console.error('');
        console.error('WizardLayout (app/components/new-inspection/WizardLayout.tsx:111,112,120) is the');
        console.error('reference implementation: disabled={busy}, aria-busy={busy || undefined}, and the');
        console.error('spinner branch. Rule B has NO baseline — if a control genuinely needs no pending');
        console.error('affordance, write `// submit-guard-allow-no-busy: <reason>` above the destructuring.');
    }

    if (result.stale.length > 0) {
        console.warn(`[submit-guard] ${result.stale.length} stale baseline entr(ies) — no longer hit (not a failure):`);
        for (const key of result.stale) console.warn(`  - ${key}`);
    }

    if (result.reasonless.length > 0) {
        console.error('[submit-guard] FAIL — baseline entries with no written reason:');
        for (const key of result.reasonless) console.error(`  x ${key}`);
        console.error('  A bare entry is indistinguishable from a forgotten one. Say WHY this call');
        console.error('  is not a user mutation: the intent it carries, or the effect that drives it.');
    }

    if (result.violations.length > 0) {
        console.error(`[submit-guard] FAIL — ${result.violations.length} raw fetcher.submit call site(s) outside the hook:`);
        for (const key of result.violations) {
            console.error(`  x ${hits.get(key)}`);
            console.error(`      ${key}`);
        }
        console.error('');
        console.error('Route the call through useGuardedSubmit (app/hooks/useGuardedSubmit.ts) and');
        console.error('thread its `busy` into the control it fires. If this call is genuinely not a');
        console.error('user mutation, run --update and write the reason into');
        console.error(`${BASELINE_PATH}.`);
    }

    process.exit(result.ok && ratchet.ok ? 0 : 1);
}

/**
 * Rewrite the baseline: keep every reason already written, drop keys no longer
 * hit, seed new keys with an EMPTY reason — and then exit 1, printing them, so
 * a bare entry can never be landed by running --update and committing.
 *
 * Then TIGHTEN the awaiting ceiling, and only tighten it. `--update` is the one
 * automatic writer of that file, so if it could also raise the number, the
 * whole ratchet would be one command away from being undone: add a raw submit,
 * run `--update`, write `AWAITING #106 CONVERSION` into the fresh entry, run
 * `--update` again, and the debt is frozen at its new, larger size with nothing
 * in the diff that reads as a decision. It refuses instead, and names the files.
 */

function runUpdate(hits, baseline, ceiling) {
    const next = {};
    const fresh = [];
    for (const key of [...hits.keys()].sort()) {
        const reason = baseline[key];
        if (typeof reason === 'string' && reason.trim()) next[key] = reason;
        else {
            next[key] = '';
            fresh.push(key);
        }
    }
    writeFileSync(BASELINE_PATH, JSON.stringify(next, null, 4) + '\n', 'utf8');
    console.log(`[submit-guard] wrote ${Object.keys(next).length} entries to ${BASELINE_PATH}`);

    const tightened = updateCeiling(next, ceiling);
    if (!tightened) {
        process.exit(1);
    }
    if (fresh.length === 0) {
        console.log('[submit-guard] every entry carries a reason.');
        process.exit(0);
    }
    console.error(`[submit-guard] ${fresh.length} entr(ies) need a written reason before this gate can pass:`);
    for (const key of fresh) console.error(`  ? ${key}\n      ${hits.get(key)}`);
    console.error('');
    console.error('Open each site, decide whether it is a user-initiated mutation (convert it) or');
    console.error('not (keep it here), and write the reason AS YOU DECIDE. A reason written later');
    console.error('is a reconstruction.');
    process.exit(1);
}

/**
 * Rewrite the awaiting ceiling from the freshly written baseline — downward
 * only. Returns false (having printed why) when the write is refused.
 *
 * @param {Record<string,string>} nextBaseline the baseline just written
 * @param {Record<string,number> | null} ceiling the frozen copy as read
 */

function updateCeiling(nextBaseline, ceiling) {
    const awaiting = awaitingByFile(nextBaseline);
    const verdict = evaluateAwaitingRatchet({ awaiting, ceiling });

    if (ceiling === null) {
        console.error(`[submit-guard] FAIL — ${verdict.failures[0]}`);
        return false;
    }
    if (verdict.awaitingTotal > verdict.ceilingTotal) {
        console.error(
            `[submit-guard] FAIL — refusing to RAISE the awaiting ceiling from ${verdict.ceilingTotal} ` +
            `to ${verdict.awaitingTotal}. This flag tightens the ratchet; it does not loosen it. ` +
            `Over their frozen count: ${verdict.over.map((f) => `${f} (${awaiting.get(f) ?? 0} > ${ceiling[f] ?? 0})`).join(', ')}.`
        );
        console.error('  Convert the site instead, or mark it exempt with a reason that says why it is');
        console.error(`  not a user mutation. If the debt genuinely must grow, edit ${AWAITING_CEILING_PATH}`);
        console.error('  by hand — that diff is the decision, and it should be argued for in review.');
        return false;
    }
    if (verdict.awaitingTotal === 0 && verdict.ceilingTotal > 0) {
        console.error(`[submit-guard] FAIL — ${verdict.failures[0]}`);
        console.error('  Not written: a ceiling of 0 written from a marker that may simply have stopped');
        console.error('  matching would freeze "no debt" as the truth and retire the ratchet by accident.');
        return false;
    }

    const nextCeiling = {};
    for (const file of [...awaiting.keys()].sort()) nextCeiling[file] = awaiting.get(file);
    writeFileSync(AWAITING_CEILING_PATH, JSON.stringify(nextCeiling, null, 4) + '\n', 'utf8');
    console.log(
        `[submit-guard] awaiting ceiling ${verdict.ceilingTotal} -> ${verdict.awaitingTotal} ` +
        `across ${Object.keys(nextCeiling).length} file(s) in ${AWAITING_CEILING_PATH}`
    );
    return true;
}

// Run only when invoked directly (the gate is also imported by run-gates.mjs and
// by its spec). The Windows drive letter is normalized, as check-tenant-scoping
// does.
const invokedDirectly =
    process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === process.argv[1].toLowerCase();
if (invokedDirectly) main();
