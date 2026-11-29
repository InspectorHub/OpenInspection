#!/usr/bin/env node
/**
 * Chrome-record gate (commit-msg rung).
 *
 * Fails (exit 1) when a commit changes a user-visible file under `app/` and its
 * message carries no Chrome record.
 *
 * ---------------------------------------------------------------------------
 * WHAT THIS GATE CANNOT DO
 * ---------------------------------------------------------------------------
 * It cannot verify that anyone looked at anything. A line of text satisfies it.
 * Somebody who never opened a browser can type `Chrome: /settings — looks fine`
 * and this gate will go green. There is no check here on truth, and there is no
 * check available: nothing a commit-msg hook can read distinguishes a screen
 * that was rendered from one that was imagined.
 *
 * So do not cite a green run of this gate as evidence that a screen was
 * verified. It is not that, and it will never become that.
 *
 * ---------------------------------------------------------------------------
 * WHAT IT CAN DO, AND WHY IT IS WORTH HAVING ANYWAY
 * ---------------------------------------------------------------------------
 * The house rule "look at a UI change in a browser before you commit it" has
 * been in CLAUDE.md for months and the repository holds almost no trace of it
 * being followed. Measured 2026-08-22: the execution ledger says "Chrome" 22
 * times and exactly ONE of those carries a verification word; of 23 unpushed
 * engine commits one mentions Chrome, and that one says the check is OWED; of
 * 13 unpushed portal commits, one, the same. Three screens genuinely were
 * checked that day and nothing recorded it — not because anyone hid it, but
 * because there was nowhere to write it down.
 *
 * That is the gap this closes. It gives the record a place to live, fixes its
 * shape so the records are comparable to each other, and makes a MISSING one
 * loud at the one moment when going back and looking is still cheap.
 *
 * The size of the change being asked for, measured with this script's own
 * --report-only mode on the day it was written (2026-08-23):
 *     engine  24 unpushed commits — 10 changed a user-visible file, 11 would fail
 *     portal  14 unpushed commits —  8 changed a user-visible file,  8 would fail
 * Nineteen of nineteen commits that touched a screen carry no usable record.
 * That is not a backlog to pay down — a commit-msg hook only ever sees new
 * commits, so none of this is baselined and none of it is enforced
 * retroactively. It is the measurement of a practice that has never had a
 * place to be written down.
 *
 * This is the same deal every ledger gate in this repo makes. `lint:migrefs`
 * does not verify that a comment is true; it makes an unstable citation
 * impossible to leave lying around silently. `check-gate-registry` does not
 * verify that a gate works; it makes an unregistered one impossible to forget.
 * None of them verify work. They make records consistent, and they make a
 * missing record loud. Read this gate as a member of that family and it is
 * doing its job. Read it as proof and it will mislead you.
 *
 * ---------------------------------------------------------------------------
 * THE GRAMMAR
 * ---------------------------------------------------------------------------
 *     Chrome: <route> — <what you observed>
 *
 * e.g.  Chrome: /settings/imports?intent=contacts.import — link renders, both
 *       themes, CSV byte-exact
 *
 * Both halves are load-bearing and both are checked as far as they can be:
 *   - <route> must start with `/`. A record that does not say WHICH screen
 *     cannot be re-checked by the next person, which makes it a mood, not a
 *     record.
 *   - <what you observed> must be at least MIN_OBSERVATION_CHARS characters and
 *     at least two words. "ok" is not an observation. This is the only lever
 *     available against a record that is technically present and says nothing,
 *     and it is a weak one — see WHAT THIS GATE CANNOT DO.
 * One line per screen; several lines are fine and all of them are counted.
 * The separator may be an em dash, an en dash, ` -- `, or ` - `.
 *
 * ---------------------------------------------------------------------------
 * THE ESCAPE HATCH
 * ---------------------------------------------------------------------------
 *     chrome-allow: <reason>
 *
 * There must be one. Some `app/` changes genuinely are not visual (a prop
 * rename, a `data-testid`, deleting dead markup) and some screens cannot be
 * reached locally at all — a state a standalone deployment cannot produce, a
 * screen behind a provider key this machine does not hold. A gate with no
 * hatch for those gets bypassed wholesale with `--no-verify`, and then it
 * protects nothing.
 *
 * It follows the house pattern from `lint:migrefs`: an EXPLICIT marker carrying
 * a REASON, never a bare skip. The reason is prose because a skip with no
 * reason is indistinguishable from an oversight. Escapes are COUNTED and
 * printed on every run, pass or fail, so that "we use the hatch constantly" is
 * a visible fact rather than a thing nobody happens to mention.
 *
 * The hatch is per-COMMIT, not per-file: one marker excuses the whole commit.
 * That is a deliberate looseness — a per-file hatch would need the file list in
 * the message, and a commit message is not a manifest. It does mean a commit
 * that mixes one unreachable screen with three reachable ones can be waved
 * through in one line. Nothing here can stop that.
 *
 * ---------------------------------------------------------------------------
 * WHAT COUNTS AS USER-VISIBLE
 * ---------------------------------------------------------------------------
 * Two stages, because either one alone is wrong. Flagging every `app/` touch
 * makes the gate noise, and a noisy gate gets bypassed — which is the failure
 * mode that matters most here, since the gate's whole value is that people
 * comply with it.
 *
 * Stage 1, PATH. A staged file is a candidate if it is under one of
 * CANDIDATE_DIRS, minus EXCLUDED_PATHS: tests (they do not ship), `.d.ts`
 * (types have no pixels), and generated output like `app/paraglide/` (nobody
 * hand-writes it, and it changes on every message extraction).
 *
 * Stage 2, CONTENT. The candidate's changed lines (added and removed, from the
 * staged diff at -U0) are read. Lines that are purely a comment, an import, or
 * a type declaration are dropped first — a comment mentioning `<Button>` must
 * not make a file visual, and the negation case is the dangerous one, because
 * explaining why you did NOT use a component means writing its name. What
 * remains must carry at least one RENDER_SIGNAL: a JSX tag, a `className` /
 * `style` prop, or a paraglide message call. Three file classes short-circuit
 * to visual on any real changed line, because for them every line is render:
 * stylesheets, the route table (`app/routes.ts` — a changed route is a changed
 * URL), and `app/content/` (copy that is rendered verbatim to a user).
 *
 * WHAT IT MISSES, in both directions. Stated because a gate whose blind spots
 * are undocumented gets trusted past its evidence.
 *
 * FALSE NEGATIVES — real UI changes this will wave through:
 *   1. Loaders and actions. The biggest one, and deliberate: a loader change
 *      that alters the data on screen is indistinguishable, at this altitude,
 *      from one that does not. The brief for this gate says a loader with no
 *      render change is not UI; the cost of honouring that is that a loader
 *      WITH a render change is not caught either.
 *   2. Visible text held in a bare constant — `const TITLE = "Imports";` — on a
 *      line with no JSX and no message call. CONFIRMED on real history: commit
 *      1e79c8d7 changed `app/lib/import-run-labels.ts`, the lookup table that
 *      decides the words on the imports screen, and this gate judged it not
 *      visual. That commit was fixing a bug where a declined run rendered as
 *      "Ready to review" — the most user-visible defect in the batch — and the
 *      only reason the gate stopped it at all was a malformed Chrome line.
 *   3. Render-gating logic with no markup on the changed line: `if (!x) return
 *      null;`, a changed ternary condition, a changed array `.filter()` feeding
 *      a list.
 *   4. Formatting helpers under `app/lib/` whose output is displayed — a date
 *      formatter, a currency helper. The pixels change; the diff has no tags.
 *   5. Everything outside CANDIDATE_DIRS. For the engine that includes
 *      `packages/shared-ui/src/` — the shared component library, whose changes
 *      are as visual as anything under `app/` and land on every screen at once.
 *      It is left out because the rule this gate was asked to enforce is scoped
 *      to `app/`; it is the first thing to add if the gate proves useful, and
 *      adding it means one entry in CANDIDATE_DIRS. field-ui/src IS one: it receives code moved out of `app/`.
 *   6. Tailwind config, design tokens, and any CSS living outside `app/`.
 *
 * FALSE POSITIVES — non-visual changes this will flag:
 *   1. Prop-only edits on a JSX line: adding `data-testid`, `aria-*` (though an
 *      aria change arguably IS user-visible, to a screen reader), a key, a ref.
 *   2. Mechanical renames — `<Foo>` to `<Bar>` across many files.
 *   3. Deleting a component: every line is a removed line and several carry
 *      tags. Arguably correct — a deleted screen deserves a look — but it is a
 *      flag on a change with no new pixels to inspect.
 *   4. Reordering or reformatting JSX with no visual delta.
 * All four are what the escape hatch is for.
 *
 * ---------------------------------------------------------------------------
 * USAGE
 * ---------------------------------------------------------------------------
 *   node scripts/check-chrome-record.mjs <path-to-COMMIT_EDITMSG>
 *       The commit-msg rung. Judges the STAGED diff against that message.
 *
 *   node scripts/check-chrome-record.mjs --self-test
 *       Runs the built-in cases, positive control first.
 *
 *   node scripts/check-chrome-record.mjs --report-only --range <rev-range>
 *       Measurement mode. Judges each commit in the range against its own
 *       message and prints how many WOULD fail. Always exits 0 — this mode
 *       reports, it does not enforce. A commit-msg hook only ever sees new
 *       commits, so history is never baselined, only counted.
 *
 * Env: CHROME_RECORD_REPORT_ONLY=1 downgrades the commit-msg rung to a warning.
 */
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluate, parseMessage, judgeFiles, MIN_OBSERVATION_CHARS } from './lib/chrome-record-judge.mjs';
import { readStagedEntries } from './lib/chrome-record-git.mjs';
import { reportRange } from './lib/chrome-record-git.mjs';
import { selfTest } from './lib/chrome-record-self-test.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Re-exported so the judge stays importable from this module.
export { evaluate, parseMessage, judgeFiles } from './lib/chrome-record-judge.mjs';

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------

function printCounts(c, verdict) {
    // Every number, every run. A gate that speaks only when it is angry cannot
    // be checked on the day it is quiet.
    console.log(
        `chrome-record: staged ${c.staged} | under app/ ${c.underApp} | skipped ${c.skipped} ` +
            `| judged visual ${c.visual} | Chrome records ${c.records} (malformed ${c.malformed}) ` +
            `| chrome-allow ${c.allows} (malformed ${c.badAllows}) -> ${verdict}`,
    );
}

function printFailure(result) {
    console.error('\nChrome-record check FAILED.\n');
    console.error('This commit changes what a person sees, and the message does not say anyone looked.\n');

    if (result.judged.visual.length > 0) {
        console.error('  Files judged user-visible, and the changed line that made them so:');
        for (const v of result.judged.visual) {
            console.error(`    ${v.path}  [${v.signal}]`);
            console.error(`        ${v.line.slice(0, 120)}`);
        }
        console.error('');
    }
    if (result.judged.skipped.length > 0) {
        console.error(`  Skipped under app/ (${result.judged.skipped.length}):`);
        for (const s of result.judged.skipped) console.error(`    ${s.path} — ${s.why}`);
        console.error('');
    }
    for (const p of result.problems) console.error(`  ✗ ${p}`);

    console.error('\n  Add one line per screen you opened:\n');
    console.error('      Chrome: /settings/imports?intent=contacts.import — link renders, both themes, CSV byte-exact');
    console.error('\n  Route must start with `/`. The observation must say what you SAW —');
    console.error(`  at least ${MIN_OBSERVATION_CHARS} characters and two words; "ok" is not an observation.`);
    console.error('  Separator may be — , – , -- , or - .');
    console.error('\n  If the change is genuinely not visual, or the screen cannot be reached');
    console.error('  on this machine, say so explicitly — never a bare skip:\n');
    console.error('      chrome-allow: prop rename only, no rendered output changes');
    console.error('      chrome-allow: seat-limit banner needs a SaaS tenant, unreachable standalone');
    console.error('\n  This gate cannot tell whether you looked. It only records that you say you did.');
}

function main() {
    const argv = process.argv.slice(2);
    if (argv.includes('--self-test')) return selfTest();

    const rangeIdx = argv.indexOf('--range');
    if (rangeIdx !== -1) {
        const range = argv[rangeIdx + 1];
        if (!range) {
            console.error('chrome-record: --range needs a rev-range.');
            process.exit(1);
        }
        return reportRange(range);
    }

    const msgPath = argv.find((a) => !a.startsWith('--'));
    if (!msgPath) {
        console.error('chrome-record: no commit-message file given. Usage: check-chrome-record.mjs <COMMIT_EDITMSG> | --self-test | --range <range>');
        process.exit(1);
    }

    let message;
    try {
        message = readFileSync(msgPath, 'utf8');
    } catch (e) {
        // Unreadable input fails closed. A gate that cannot read the thing it
        // judges has no business saying OK.
        console.error(`chrome-record: could not read the commit message at ${msgPath} — ${e.message}. Failing closed.`);
        process.exit(1);
    }
    if (message.trim() === '') {
        console.error('chrome-record: the commit message is EMPTY. Failing closed — git would abort this commit anyway.');
        process.exit(1);
    }

    // Merges do not author UI; their message is generated and there is nothing
    // for a person to have looked at. Skipped, and the skip is printed.
    const mergeHead = spawnSync('git', ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], { cwd: ROOT, encoding: 'utf8' });
    if (mergeHead.status === 0) {
        console.log('chrome-record: skipped 1 (merge commit — generated message, no authored UI change)');
        process.exit(0);
    }

    const read = readStagedEntries();
    if (read.error) {
        console.error(`chrome-record: ${read.error}. Failing closed.`);
        process.exit(1);
    }
    if (read.entries.length === 0) {
        // Zero examined is a hard failure, never a pass. A commit-msg hook with
        // an empty staged list is either a `--allow-empty` commit or a reader
        // that has stopped seeing the index, and from in here those look
        // identical. The gate refuses to certify a list it may not be reading.
        console.error(
            'chrome-record: ZERO staged files. Either this is `git commit --allow-empty`, or the staged-file\n' +
                'reader has broken and is reporting an empty repository. Those are indistinguishable from here,\n' +
                'so this fails closed rather than reporting OK on a list it may not be reading.\n' +
                'If the empty commit is intentional, say so:  chrome-allow: intentional empty commit, no files staged',
        );
        const { allows } = parseMessage(message);
        if (allows.length > 0) {
            console.error(`  excused by: ${allows[0].raw}`);
            printCounts(
                { staged: 0, underApp: 0, skipped: 0, visual: 0, records: 0, malformed: 0, allows: allows.length, badAllows: 0 },
                'PASS (escaped)',
            );
            process.exit(0);
        }
        process.exit(1);
    }

    const result = evaluate({ entries: read.entries, message });
    const reportOnly = process.env.CHROME_RECORD_REPORT_ONLY === '1' || argv.includes('--report-only');

    if (result.ok) {
        printCounts(result.counts, result.counts.allows > 0 ? 'PASS (escaped)' : 'PASS');
        process.exit(0);
    }

    printCounts(result.counts, reportOnly ? 'WOULD FAIL (report-only)' : 'FAIL');
    printFailure(result);
    if (reportOnly) {
        console.error('\nchrome-record: CHROME_RECORD_REPORT_ONLY=1 — reporting only, not blocking this commit.');
        process.exit(0);
    }
    process.exit(1);
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) main();
