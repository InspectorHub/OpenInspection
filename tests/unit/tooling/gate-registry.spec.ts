/**
 * Invariants for the conformance-gate registry.
 *
 * The registry is the only place that says which gates exist and which rung
 * runs them, so a typo here is a gate that silently never runs. These tests
 * are the reason a typo cannot be silent.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { pathToFileURL } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

type Gate = { key: string; name: string; label: string; script?: string; fix: string; rung: string; args?: string[] };
type ManualGate = { name: string; label: string; script?: string; bin?: string; args?: string[]; aliasOf?: string; reason: string };

let SCRIPT_GATES: Gate[];
let DUP_GATE: Gate;
let MANUAL_GATES: ManualGate[];
let UNREGISTERED: Map<string, string>;
let PRECOMMIT: string;
let PUSH: string;
let scripts: Record<string, string>;
let ROOT: string;

beforeAll(async () => {
    // Resolved from cwd and then ASSERTED. The relative-from-`import.meta.dirname`
    // form this was drafted with resolved to `D:\` under vitest, and the only
    // symptom was `Cannot find module D:\scripts\lib\gate-registry.mjs` — a
    // wrong root wearing the costume of a missing file. Checking for
    // package.json makes the root itself the thing that fails.
    ROOT = process.cwd();
    expect(
        existsSync(path.join(ROOT, 'package.json')),
        `ROOT resolved to ${ROOT}, which has no package.json — the suite is not running from the repo root`,
    ).toBe(true);
    const url = pathToFileURL(path.join(ROOT, 'scripts/lib/gate-registry.mjs')).href;
    // @vite-ignore — load the .mjs natively; vitest's transform cannot process it.
    ({ SCRIPT_GATES, DUP_GATE, MANUAL_GATES, UNREGISTERED, PRECOMMIT, PUSH } = await import(/* @vite-ignore */ url));
    scripts = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).scripts;
});

describe('gate registry', () => {
    it('gives every gate a known rung', () => {
        for (const g of [...SCRIPT_GATES, DUP_GATE]) {
            expect([PRECOMMIT, PUSH], `${g.key} has rung "${g.rung}"`).toContain(g.rung);
        }
    });

    it('has unique keys', () => {
        const keys = [...SCRIPT_GATES, DUP_GATE].map((g) => g.key);
        expect(keys.length, `duplicate key in ${keys.join(',')}`).toBe(new Set(keys).size);
    });

    it('points every gate at a script file that exists', () => {
        for (const g of SCRIPT_GATES) {
            expect(existsSync(path.join(ROOT, 'scripts', g.script!)), `missing scripts/${g.script}`).toBe(true);
        }
    });

    it('points every gate fix at the dispatcher command for its name', () => {
        // The fix hint is generated from the gate name, never retyped: the
        // registry is the single source and package.json carries only the
        // one `gate` dispatcher, no per-gate script beside it.
        expect(scripts.gate, 'package.json defines no gate dispatcher').toBeDefined();
        expect(Object.keys(scripts).filter((k) => k.startsWith('lint:'))).toEqual([]);
        for (const g of [...SCRIPT_GATES, DUP_GATE]) {
            expect(g.fix, `${g.key}.fix`).toBe(`npm run gate -- ${g.name}`);
        }
        const names = [...SCRIPT_GATES, DUP_GATE, ...MANUAL_GATES].map((g) => g.name);
        expect(names.length, `duplicate gate name in ${names.join(',')}`).toBe(new Set(names).size);
        expect(names.length).toBeGreaterThan(0);
    });

    it('keeps the precommit rung to exactly the gates pre-commit ran before consolidation', () => {
        // Locked deliberately: pre-commit is the fastest rung and the one every
        // commit pays. Adding a gate here is a cost decision, so it has to be
        // made by editing this list, not by forgetting to set a rung.
        const EXPECTED_PRECOMMIT = [
            'ds', 'contrast', 'svg', 'migrefs', 'filesize', 'tz', 'idempotency',
            'price', 'zerotrack', 'aiclass', 'teststsconfig',
            'submitguard',
            // Left this rung, each on a recorded argument (see the registry):
            //  - `dup`: a third-party CLI in a child process, and duplication is a
            //    property of a body of work rather than of a keystroke. PUSH.
            //  - `seedsql`: a seeder-rot check; CI's lint-gates job reads the
            //    seeders on every push. PUSH.
            //  - `gateregistry`: the coverage check over the registry. This spec
            //    asserts the same invariants (every gate name unique, every fix
            //    hint the dispatcher command, no stale exclusion, no gate pointing
            //    at a missing script) on every CI unit run, so the hook paid for
            //    it twice. The gate stays for running by hand as a manual gate.
            // `extcollide`, `rawnul` and `eol` are one row now: `treehygiene`.
            // Added 2026-08-23 with the Chrome-record judge, and this edit is
            // again the decision the lock exists to force. What runs here is
            // ONLY `--self-test`: the judge scored against its own 30 labelled
            // examples. The judging itself is commit-msg, not this rung.
            //
            // It earns pre-commit on the same argument as `gateregistry`
            // above: what it catches is the judge silently disagreeing with
            // its own fixtures, which is invisible by construction — a broken
            // judge reports PASS on everything, so nothing downstream goes red
            // and the gate reads as green on the day it stopped working.
            // Cost is one node start and 30 string matches, no file walk.
            'chromerecord',
            // Added 2026-08-23 with the private-review gate, and this is the
            // third time the lock has done its job in one day.
            //
            // It earns pre-commit on an argument none of the others can make:
            // what it catches goes into a PUBLIC repository's permanent
            // history. Every other gate here protects something a later commit
            // can still fix. This one protects something that, once pushed,
            // cannot be fixed at all — a force-push does not reach a clone, a
            // fork, or anyone who already read it. The window in which the
            // repair is a one-line edit closes when the commit is created.
            // A whole-tree walk of about a second or two warm.
            'privatereview',
            // Added 2026-08-24 with the agent-terms route classification, and
            // the lock caught it: the gate was registered at this rung without
            // this entry, so `npm run test:unit` went red on a tree whose
            // pre-commit hook and pre-push hook were both green. That is the
            // lock working, not failing — this rung is the one place where
            // joining is supposed to cost an argument.
            //
            // It earns pre-commit on the family argument: what it catches is a
            // route added with no classification row, and an unclassified route
            // is simply absent from the exemption reckoning. Nothing goes red;
            // the gate that decides whether an agent must accept the terms just
            // answers nothing for that path. A green run that means less than
            // it looks like — the same shape as `gateregistry` and
            // `chromerecord` above.
            //
            // It is not hypothetical. When this gate was designed the plan
            // named five unclassified routes; the real universe was 25, and the
            // preference routes mount from `server/api/agent.ts` rather than
            // `server/index.ts`, so a parser reading only the index would have
            // reported a clean run over 20 routes and missed five in silence.
            // Cost: parses ~12 source files with the TypeScript parser,
            // single-digit milliseconds in the shared process.
            'agenttermsclass',
            // Added 2026-08-25 with the tenant_configs split, and the lock did
            // its job again: registered at this rung without this entry, so the
            // full run went red on a tree whose pre-commit hook was green.
            //
            // It earns pre-commit on a different argument from the others. This
            // one does not catch a green run that means less than it looks
            // like — it catches a change that CANNOT WORK, and catches it at the
            // only moment the fix is cheap. D1 refuses a CREATE TABLE above 100
            // columns, and what crosses that line is always one person adding
            // one column. At the push rung the schema, the migration and the
            // hand-maintained inline DDL have all already been written against
            // a shape the database will not accept, and if it reaches a
            // deployed table the only way back is an expand-migrate-contract
            // sequence spanning several deploys.
            //
            // Not hypothetical: tenant_configs hit exactly 100 and the next
            // column could not be added at all. Nothing in the tree noticed —
            // `db:schema -- check` compares schema against migrations and is equally happy
            // with 101 in both. Cost: reads the schema directory, ~40ms.
            'columnceiling',
            // Added 2026-08-31, and NOT with the gate it names: `itemkeyparity`
            // joined the rung on 2026-08-29 without this entry, so this spec had
            // been red on the branch ever since while every pre-commit and
            // pre-push hook stayed green. That is the third time the lock has
            // caught exactly this, and the second where the red outlived the
            // commit that caused it — a full `test:unit` is the only thing that
            // runs it, and this branch had not had one.
            //
            // The argument is the one its registry entry already makes, quoted
            // rather than re-invented: what it catches IS a keystroke — a key
            // added to `TemplateItem` and not added to the six mirrors that
            // strip it, never serialize it, or simply do not read it, none of
            // which errors. The damage lands the moment the commit exists, and
            // the author is the only person who will ever know which of the
            // seven they meant to change. Six files, six parsers, milliseconds.
            'itemkeyparity',
            // Added 2026-08-30 with the raw-NUL gate, and the lock did its job
            // a fourth time: registered at this rung without this entry, so the
            // full run went red on a tree whose pre-commit and pre-push hooks
            // were both green.
            //
            // It earns pre-commit on `privatereview`'s argument, which no other
            // gate here can make: THE REPAIR STOPS BEING FREE THE MOMENT THE
            // COMMIT EXISTS. A single NUL byte makes a whole file binary to git
            // grep, ripgrep and every diff, and fixing the file does not fix
            // its history — the commit that introduced it still shows
            // `Bin 6576 -> 6577 bytes` with no line-level diff, forever, and so
            // does every `git log -p` and `git blame` that crosses it. Caught
            // before the commit it is one character; caught after, the fix
            // repairs the working tree and leaves the record unreadable.
            //
            // It is also invisible by construction, which is why nothing else
            // reports it: the file compiles, behaves identically and passes
            // every other gate here. Three arrived independently in unrelated
            // subsystems and the oldest went unnoticed for months.
            // Cost: one `git ls-files` and an indexOf per file — 0.33s over
            // 3,940 files, measured three times.
            'treehygiene',
            // Added 2026-09-03 with the URL-taxonomy gate, and the lock did its
            // job once more: registered at this rung without this entry, so the
            // full run went red on a tree whose pre-commit hook was green.
            //
            // It earns pre-commit on the narrowest argument any entry here
            // makes: what it checks is decided by a single line in a single
            // file. A mount path is written once and is wrong the moment it is
            // typed -- there is no half-finished state for it to blame the
            // wrong commit for, which is the usual reason a gate belongs at
            // push instead. Its sibling `routedispatch` IS such a gate (two
            // files must agree) and is registered at PUSH for exactly that
            // reason; the two arriving together is what makes the distinction
            // legible. Cost: reads three files and matches route registrations
            // in them, no directory walk.
            'urltaxonomy',
            // Added 2026-09-05 with the LF gate, and the lock caught it too:
            // registered at this rung without this entry, so the full run went
            // red on a tree whose pre-commit hook was green. That is twice in
            // three days, which is the argument for the lock rather than
            // against it.
            //
            // It earns pre-commit on `rawnul`'s argument, sharpened. THE REPAIR
            // STOPS BEING FREE THE MOMENT THE COMMIT EXISTS, and here it stops
            // being free for OTHER PEOPLE: a CRLF rewrite turns a three-line
            // edit into a whole-file diff, and a whole-file diff into a
            // whole-file merge conflict on every open branch that touches the
            // same file. Measured on this repository the same week -- one
            // in-place rewrite of `messages/*/settings.json` landed upstream as
            // 293 CRLF lines and left PR #333 conflicting on all of them, for a
            // real content difference of nine lines.
            //
            // A lone CR is the `rawnul` case exactly: git calls the file
            // binary, so `git grep`, ripgrep and every review diff answer
            // "Binary file ... matches" with no line number. Ten files in this
            // repository were already in that state and nothing had reported
            // them. Cost: 310 ms over 4,002 files, measured against `rawnul`'s
            // 272 ms beside it.
            // (`eol` is a check of `treehygiene`, above; this note is its argument.)
            // Added 2026-09-09 with the lockfile-registry gate, and the lock did
            // its job again: registered at this rung without this entry, so the
            // full run went red on a tree whose pre-commit hook and every one of
            // the 78 gates were green. Worth stating plainly, because it is the
            // reason this spec exists: `run-gates` selects by RUNG, not by
            // changed paths, so a green ladder proves nothing about this list.
            //
            // It earns pre-commit on `gateregistry`'s argument — INVISIBLE BY
            // CONSTRUCTION — in its purest form so far. A lockfile carrying a
            // regional mirror's host installs correctly, passes every test, and
            // produces a diff that reads as noise in a file nobody reviews line
            // by line. Nothing downstream ever goes red. That is exactly how 843
            // of 1024 entries accumulated across an unknown number of ordinary
            // commits and surfaced only because someone opened the file for an
            // unrelated reason.
            //
            // The rung is pre-commit rather than push because of WHO can still
            // answer the question. The drift is written by `npm install`, and
            // the author is the only person who knows whether the lockfile
            // change they are committing was the point of the commit or a side
            // effect of it. After the push it is not a stale line in a file — it
            // is the install source every contributor and the CI runner resolve
            // from, on a PUBLIC repository, pointing at an origin they did not
            // choose and may not be able to reach.
            //
            // Cost: 115-132 ms over three runs, one file read and a loop over
            // ~1030 entries. Measured beside `eol` on the same machine at the
            // same time, which came in at 511 ms.
            'lockreg',
            // Added 2026-09-11 with the agent-terms compliance gate and its
            // self-test, and the lock did its job an eighth time: both were
            // registered at this rung without this entry, so the full run went
            // red on a tree whose pre-commit hook and all 27 selected gates were
            // green. The pattern is now so consistent it is worth stating as the
            // rule rather than the exception — registering a gate and justifying
            // its rung are two separate edits, and only the second one is
            // remembered when they are not forced together.
            //
            // `agentterms` earns pre-commit on `gateregistry`'s argument,
            // INVISIBLE BY CONSTRUCTION, across three of its four checks:
            //   - delete a refusal from `publish-agent-terms.mjs` and nothing
            //     goes red. The publisher simply publishes, which is the one
            //     outcome the refusals exist to prevent
            //   - add a second `insert(agentTermsAcceptances)` anywhere and the
            //     row it writes is indistinguishable from a real acceptance,
            //     with no evidence behind it
            //   - broaden the middleware's exemptions from exact matching to a
            //     prefix and every future path beneath one becomes exempt
            // None of those three fails a test, a type-check or a build. What
            // makes the rung pre-commit rather than push is not repair cost —
            // it is that all three are one-line edits whose author is the only
            // person who knows whether they were the point of the change.
            //
            // `agenttermsselftest` earns it on `chromerecord`'s argument
            // exactly: a gate whose own fixtures no longer agree with it reports
            // PASS on everything, so nothing downstream goes red and it reads as
            // green on the day it stopped working. It asserts both directions of
            // all four checks, which is the half that separates "correctly
            // refused" from "found nothing to look at".
            //
            // Cost, measured three times each on this machine: 267-283 ms and
            // 120-127 ms standalone. Both figures are dominated by node startup,
            // which `run-gates` pays once for the whole rung — the marginal cost
            // is the ~150 ms walk of 1,099 `server/**/*.ts` files for the
            // single-writer check, and effectively nothing for the self-test.
            // That puts it beside `rawnul` (272 ms over 3,940 files) and `eol`
            // (310 ms over 4,002), both of which are on this rung.
            'agentterms',
            'agenttermsselftest',
            // A write route registered with no role or capability guard is open to every
            // signed-in user and is invisible to the capability-declaration check (which
            // only sees routes that declare one) and to the default-deny spec (which only
            // covers anonymous callers). The author typing the route is the one person who
            // knows whether the missing guard was deliberate, so the question is asked at
            // the commit. `mutatingrouteguardsselftest` is its positive control, on
            // `agenttermsselftest`'s argument. ~0.3 s and ~60 ms, mostly node startup.
            'mutatingrouteguards',
            'mutatingrouteguardsselftest',
            // A send resolved for the wrong tenant fails no test, type-check or
            // build: the mail simply goes out in the platform's voice. Only the
            // author of the new send site knows whether its route resolves the
            // tenant in the handler, so the question is asked at the keystroke.
            // One regex walk of server/**/*.ts, beside `rawnul` in cost.
            'tenantemail',
            // A hand-drawn `fixed inset-0` dialog has none of the shared Escape, Tab trap,
            // scroll lock or focus return. One tokenising walk of app/ and packages/*/src,
            // beside `filesize` in cost; it carries a counted baseline for the files that
            // predate it.
            'overlays',
            // A submit button with no busy protection, or a native disable that drops focus, and a
            // control hidden until hover or parked off-screen yet still focusable, are each typed in
            // one sitting and the author is present to fix them. Both walk app/**/*.tsx once with a
            // tokeniser, beside the overlays gate in cost, and neither carries a baseline.
            'busycontrols',
            'hiddenfocusable',
            // An import from the host app compiles in the web app and only breaks the field editor
            // package in another host, so the commit that types it is the cheap moment. One walk of
            // packages/field-ui/src; it fails on zero files scanned.
            'fielduiboundary',
        ].sort();
        const actual = [...SCRIPT_GATES, DUP_GATE].filter((g) => g.rung === PRECOMMIT).map((g) => g.key).sort();
        expect(actual).toEqual(EXPECTED_PRECOMMIT);
    });

    it('registers every node-script gate the lint chain used to invoke', () => {
        // Before consolidation `npm run lint` chained these by hand. The chain is
        // the historical source of truth for what the full run covered, so it is
        // what the registry is checked against — not a list retyped from memory.
        // Verified 2026-08-19 against package.json: this is exactly `lint` and
        // exactly the gates-full run, same members, same order. The docs-markers gate
        // left the list when the user-guide prose left this repository — the
        // marker gate went with the files it reads.
        const CHAINED_NODE_GATES = [
            'ds', 'contrast', 'svg', 'erasure', 'retention',
            'retention-policy', 'processing-stores', 'platform-defaults',
            'non-translatable', 'migrefs', 'migchain', 'english',
            'filesize', 'dup', 'tenant-scope', 'status-literals',
            'capability-decl', 'capability-readers', 'mode-disguises',
            'price-capability', 'zero-tracking', 'ai-classification',
            'provider-helpers', 'notification-dispatch', 'tests',
            'tests-tsconfig', 'test-imports', 'deadcode', 'timestamps',
            'tz', 'idempotency', 'ext-collisions', 'i18n',
            'i18n-catalog', 'i18n-glossary', 'naming', 'agent-routes',
            'submit-guard', 'doclinks', 'seed-sql',
            'schema-doc', 'verification-copy', 'fabricated-names',
            'sigcompare', 'signature-dynamics', 'sms-gate-args',
            'messaging-rules',
        ];
        // A script that was a gate of its own and is now one check of a combined gate
        // stays covered through its alias, which is registered by way of its target.
        const registered = new Set([...SCRIPT_GATES, DUP_GATE].map((g) => g.name));
        for (const gate of MANUAL_GATES) {
            if (gate.aliasOf && registered.has(gate.aliasOf)) registered.add(gate.name);
        }
        const missing = CHAINED_NODE_GATES.filter((n) => !registered.has(n));
        expect(
            missing,
            `${missing.length} of ${CHAINED_NODE_GATES.length} chained gates are unregistered: ${missing.join(', ')}`,
        ).toEqual([]);
        expect(CHAINED_NODE_GATES.length).toBe(47);
    });

    it('passes --check to the schema-doc gate, which is a generator by default', () => {
        const schemaDoc = SCRIPT_GATES.find((g) => g.script === 'gen-schema-doc.mjs');
        expect(schemaDoc, 'gen-schema-doc.mjs is not registered').toBeDefined();
        // Without --check this script WRITES docs/reference/database-schema.md.
        // A gate that rewrites the file it is checking always passes.
        expect(schemaDoc!.args).toEqual(['--check']);
    });

    it('runs the copy-policy gates against the repository, not against their own fixtures', () => {
        // Both copy gates accept `--self-test`: they score their patterns against
        // a labelled must-flag / must-not-flag list, print "self-test OK" and
        // exit 0 WITHOUT reading a single catalogue. That is a useful mode and a
        // dangerous registration — registered with those args, the gate passes
        // forever while looking at nothing, which is this repository's oldest
        // failure shape.
        //
        // The shape is not hypothetical here: `chromerecord` a few rows above is
        // registered exactly that way, deliberately, so the pattern is sitting
        // in the same file waiting to be copied onto a gate whose whole value is
        // the scan. This locks the two that must never take it.
        for (const key of ['copypolicy']) {
            const gate = SCRIPT_GATES.find((g) => g.key === key);
            expect(gate, `${key} is not registered`).toBeDefined();
            expect(
                gate!.args,
                `${key} is registered with args ${JSON.stringify(gate!.args)} — a copy gate that runs `
                + 'its self-test instead of its scan reports a clean catalogue it never opened',
            ).toBeUndefined();
            expect(gate!.rung, `${key} should stay on the push rung`).toBe(PUSH);
        }
    });

    it('keeps every combined gate reachable: aliases point at registered rows, and the script takes --only', () => {
        const aliases = MANUAL_GATES.filter((g) => g.aliasOf);
        expect(aliases.length, 'no aliases recorded — the combined gates were meant to keep their per-check names').toBeGreaterThan(0);
        for (const alias of aliases) {
            const gate = [...SCRIPT_GATES, DUP_GATE].find((g) => g.name === alias.aliasOf);
            expect(gate, `${alias.name} aliases ${alias.aliasOf}, which is not a registered gate`).toBeDefined();
            expect(gate!.args, `${gate!.key} must run all its checks, not a subset`).toBeUndefined();
            expect(alias.script, `${alias.name} must run the combined script`).toBe(gate!.script);
            expect(readFileSync(path.join(ROOT, 'scripts', gate!.script!), 'utf8'), `${gate!.script} must accept --only`).toMatch(/runCombined/);
            // The alias must name a check the combined script still lists.
            // Otherwise deleting a member leaves every assertion above green
            // while the check quietly stops running.
            const check = alias.args?.[alias.args.indexOf('--only') + 1];
            expect(check, `${alias.name} carries no --only check`).toBeDefined();
            expect(readFileSync(path.join(ROOT, 'scripts', alias.script!), 'utf8'), `${alias.script} no longer lists the ${check} check`)
                .toContain(`name: '${check}'`);
        }
    });

    it('summarises a run with both numbers, not just the failures', async () => {
        // A runner that prints only failures reads as "all clear" on the day it
        // silently ran nothing. The summary has to state how many gates ran.
        const { execFileSync } = await import('node:child_process');
        const out = execFileSync(process.execPath, ['scripts/run-gates.mjs', '--only', 'ds'], {
            cwd: ROOT, encoding: 'utf8',
        });
        expect(out).toMatch(/gates: 1 selected of \d+/);
        expect(out).toMatch(/1 passed · 0 failed · \d+ not selected/);
    });

    it('REFUSES a selection that matches no gate, instead of reporting a clean run', async () => {
        // Measured before this existed: `--only nonexistent-gate` exited 0 with
        // NO output at all. A typo in the hook would have read as "gates
        // passed" — the emptiest possible false green, and the one this repo
        // has met most often. Zero selected is a failure, never a pass.
        const { execFileSync } = await import('node:child_process');
        let code = 0;
        let out = '';
        try {
            out = execFileSync(process.execPath, ['scripts/run-gates.mjs', '--only', 'nonexistent-gate'], {
                cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
            });
        } catch (err) {
            const e = err as { status?: number; stdout?: string; stderr?: string };
            code = e.status ?? 0;
            out = `${e.stdout ?? ''}${e.stderr ?? ''}`;
        }
        expect(code, 'selecting zero gates must not exit 0').not.toBe(0);
        expect(out).toMatch(/0 selected/);
    });

    it('dispatcher lists every gate name and refuses an unknown one', async () => {
        const { execFileSync } = await import('node:child_process');
        const out = execFileSync(process.execPath, ['scripts/gate.mjs', '--list'], {
            cwd: ROOT, encoding: 'utf8',
        });
        const total = SCRIPT_GATES.length + 1 + MANUAL_GATES.length;
        expect(out).toContain(`gate: ${total} names`);
        for (const g of [...SCRIPT_GATES, DUP_GATE, ...MANUAL_GATES]) {
            expect(out, `--list omits ${g.name}`).toContain(g.name);
        }
        let code = 0;
        try {
            execFileSync(process.execPath, ['scripts/gate.mjs', 'nonexistent-gate'], {
                cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
            });
        } catch (err) {
            code = (err as { status?: number }).status ?? 0;
        }
        expect(code, 'an unknown gate name must not exit 0').toBe(2);
    });

    it('accounts for every gate name through the dispatcher, with no per-gate script', () => {
        const perGateScripts = Object.keys(scripts).filter((k) => k.startsWith('lint:'));
        expect(perGateScripts, 'per-gate scripts beside the registry can drift from it').toEqual([]);
        expect(scripts.gate).toBeDefined();
        // Both numbers, always — an assertion that only fires on drift is one
        // nobody can check on the day it is green.
        const registered = [...SCRIPT_GATES, DUP_GATE].length;
        expect(registered + MANUAL_GATES.length).toBeGreaterThan(registered);
        expect(MANUAL_GATES.length).toBeGreaterThan(0);
    });

    it('does not carry exclusion reasons for gates or scripts that no longer exist', () => {
        const manualNames = new Set(MANUAL_GATES.map((g) => g.name));
        const stale = [...UNREGISTERED.keys()].filter((k) => !manualNames.has(k) && !(k in scripts));
        expect(stale, `UNREGISTERED names ${stale.join(', ')}, neither a manual gate nor a script`).toEqual([]);
    });

    it('carries a reason for every gate it deliberately does NOT register', () => {
        // An exclusion with no reason is indistinguishable from an oversight,
        // and this map is the only thing standing between "we chose not to run
        // it" and "nobody noticed it stopped running".
        expect(UNREGISTERED.size, 'no exclusions recorded — the map exists to be non-empty').toBeGreaterThan(0);
        for (const [name, reason] of UNREGISTERED) {
            expect(String(reason).trim().length, `${name} is excluded with an empty reason`).toBeGreaterThan(10);
        }
        for (const gate of MANUAL_GATES) {
            expect(UNREGISTERED.get(gate.name), `${gate.name} is manual but carries no exclusion reason`).toBe(gate.reason);
            if (gate.script) {
                expect(existsSync(path.join(ROOT, 'scripts', gate.script)), `missing scripts/${gate.script}`).toBe(true);
            }
        }
    });
});
