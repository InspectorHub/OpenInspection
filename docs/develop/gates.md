# Quality gates

Beyond `tsc`, `eslint` and the test suites, this repository runs a set of small
conformance checks — the gates. They catch the class of defect that type checking
and unit tests structurally cannot: a rule that spans files, a convention that
only matters at a boundary, a claim in a comment that the code stopped honouring.

This page explains how they are wired and why. For *which* gate runs at which
point in the workflow, see [testing.md](./testing.md).

## The registry is the list

`scripts/lib/gate-registry.mjs` is the single declaration of every gate. An entry
names the gate, the script that implements it, the label a reader sees, and the
rung that pays for it. The command that runs one gate by hand is generated from
its name — `npm run gate -- <name>` — and `package.json` carries only that one
dispatcher script, no per-gate script beside the registry:

```js
{ key: 'ds', name: 'ds', label: 'DS token conformance', script: 'check-ds-tokens.mjs',
  fix: 'npm run gate -- ds', rung: PRECOMMIT }
```

`npm run gate -- --list` prints every name with its rung; extra arguments are
forwarded to the check, and an unknown name exits non-zero listing the known
names, so a typo never reads as a clean run.

Two rungs:

- **`PRECOMMIT`** — every commit. Adding a gate here costs every commit anyone
  makes, so the bar is high: it should be fast, and it should catch something
  that is expensive to discover later.
- **`PUSH`** — everything else. These run in CI's `lint-gates` job
  (`npm run gate -- gates-full`) and by hand before a push; the pre-push hook itself
  runs no gate. A push-rung run includes everything at pre-commit; a pre-commit
  run does not include push.

A row can be a **combined gate**: several checks that read the same kind of input,
run in one process behind one registry row (`scripts/check-tree-hygiene.mjs`,
`check-schema-conventions.mjs`, `check-converters.mjs`, `check-test-isolation.mjs`,
`check-copy-policy.mjs`; shared runner in `scripts/lib/combined-gate.mjs`). Each
check keeps its own messages, counts and exit code, `--only <check>` runs one, and
each check also keeps its own gate name as a manual alias of the combined row
(for example `npm run gate -- raw-nul`). A selection that matches nothing exits
non-zero.

`scripts/run-gates.mjs` executes them. It imports each gate into **one node
process** rather than spawning `npm run` per gate.

One push-rung gate is aimed at release pull requests rather than code:
`npm run gate -- package-peer-ranges` requires `.release-please-manifest.json`
to carry a version for every published package, and every published package's
peer range on a sibling package to include that sibling's manifest version. On
an ordinary PR that is the last released version; on the combined packages
release PR it is the version about to be released, so a missed peer widening
fails there instead of shipping a package that conflicts with its own latest
siblings for strict consumers. Zero internal sibling peer edges (no published
package peers on another one) is a valid, fail-closed-verified end state.

Dependency gates sit across the rungs by cost and moment: `lockreg` (lockfile
registry host and integrity) is pre-commit, because mirror drift is written by
`npm install` and the committing author is who can still answer for it;
`overrides` (every `package.json` override registered, bounded and classified
against the lockfile) is push-rung. Both, plus the network advisory check,
also run in CI's `dependency-policy` job, which deliberately has no skip
condition: it runs on Dependabot and lightweight candidates too, so a
dependency bump never skips the checks written for it. The advisory script
refuses its local skip hatch and any non-official registry in CI.

## Why one process, and what the real argument is

The obvious argument is speed, and it is the weaker one. It is also easy to
overstate, which happened here: an early estimate of "110 seconds of process
startup against 9 seconds of checking" was measured and came back as **43 seconds
for the whole push-rung run** on an idle machine. Worse for the argument, the
per-spawn cost is a *Windows* cost — roughly 2.3 s locally against about 0.15 s
on Linux, so CI pays 14–19 seconds for the same set and never had the problem.

⚠️ **Record free RAM alongside any timing you take here.** Measurements on a
developer machine move by 2–3× under load, so a before/after pair taken at
different times means nothing.

The argument that actually justifies the design is **short-circuiting**. A chain
of gate commands joined with `&&` (one gate, then the next, then a third) stops at the first failure, so each
broken gate hides every gate behind it and costs a whole round trip to reveal the
next one. Measured on one pull request: a run died at gate 12, and the run 17
minutes later died at gate 42. Fixing the twelfth is what exposed the
forty-second.

The runner has no `&&`. It runs every gate regardless of what failed, and reports
every violation in one pass.

## The gate that guards the gates

With one dispatcher resolving every name from the registry, the failure mode
moves: a registry row whose fix hint points at a command that does not exist,
an alias pointing at a gate that no longer runs, or a per-gate script creeping
back into `package.json` beside the registry, where the two lists can drift
apart again.

`scripts/check-gate-registry.mjs` closes that. It proves every gate name is
unique, every fix hint is exactly the dispatcher command for its name, every
alias points at a registered gate whose script still lists the aliased check,
and `package.json` defines the dispatcher and no per-gate script. Gates that
run outside the rungs — aggregates, the checks that must keep their own
process, the per-check aliases of a combined gate, and entry points such as
the commit-msg hook's `gate -- reviewed-trailer` — are manual gates in the
registry, each with its reason, so an exclusion is a decision somebody wrote
down rather than an omission nobody noticed.

The registry check itself no longer runs at the pre-commit rung:
`tests/unit/tooling/gate-registry.spec.ts` asserts the same invariants on every CI
unit run. `npm run gate -- gate-registry` still works by hand.

## Results are cached on their inputs

`scripts/lib/gate-stamp.mjs` stamps a gate's result against a hash of what it
read, so running a gate by hand and then letting the hook run it again costs
almost nothing the second time. A cache hit prints `<gate>: cached (…)`, which
means *inputs unchanged* — not *skipped*.

Failing runs are never cached, and any flag (`--update`) bypasses the cache.
`GATE_CACHE=0` disables it entirely.

## Writing a gate

Two conventions matter more than the checking logic.

**Print both numbers.** A gate must report how much it examined as well as how
much it found. A run that scanned zero files and found zero problems prints the
same reassuring zero as a clean repository, and this project has been misled by
exactly that more than once. Make an empty scan a *failure*, and say so in the
output.

**Self-test the detector.** A gate that cannot demonstrate it still detects
anything is a gate that passes because its scan broke. Several gates here carry
fixtures that must flag and fixtures that must not, run on every invocation, and
refuse to report on the repository if their own fixtures come back wrong. The
must-not-flag half matters as much as the other: a detector tightened until it
catches everything catches noise, and the exemption it grows is never reviewed.

Two smaller rules follow from how the runner works:

- Call `process.exit()` on failure, not `process.exitCode`. The runner traps
  `process.exit` and turns it into a result; a script that only sets
  `process.exitCode` is reported as a pass.
- An entry-point guard (`import.meta.url === process.argv[1]`) is fine. The
  runner sets `process.argv[1]` to the script path for exactly this reason.

## Memory, honestly

`.githooks/pre-commit` exports a `NODE_OPTIONS` heap cap. It bounds the build
behind the bundle-size gate, the duplicate-code check, and eslint when it is not
invoked through its own script.

⚠️ **It does not bound `tsc`.** The type-check scripts pass an explicit
`--max-old-space-size` on the command line, and an explicit flag beats
`NODE_OPTIONS`. That number cannot simply be lowered either: CI runs cold with no
incremental build info present and fails below it.

So the honest statement is that a single pre-commit can reach several gigabytes,
and two running at once can exhaust a developer machine. The cap does not prevent
that — **serialising the commits does.** If you are running more than one working
copy of this repository, commit in one at a time.

## Key files

| file | what it is |
|---|---|
| `scripts/lib/gate-registry.mjs` | every gate, its rung, and its fix command |
| `scripts/run-gates.mjs` | the runner — one process, no short-circuit |
| `scripts/check-gate-registry.mjs` | fails when a gate name, fix hint or alias drifts from the registry |
| `scripts/gate.mjs` | the dispatcher — `npm run gate -- <name>` for one gate by hand |
| `scripts/lib/gate-stamp.mjs` | input-hash caching |
| `.githooks/pre-commit` | the pre-commit rung |

## Documentation gates

`npm run gate -- docs-claims` checks inline-code repository paths and `npm run`
commands in tracked Markdown against tracked files and the scripts declared in
`package.json`. A `--prefix` command is resolved only when its package remains
inside this repository. Its numeric baseline may only fall relative to the
target branch. This checks whether a
reference resolves; it does not prove the referenced code still behaves as the
prose claims. Review product claims against implementation or a behavior test.

`npm run gate -- docs-impact` checks commits in the current CI range against
`docs/impact-map.json`. If a mapped code area changes, include a relevant
documentation path in the same commit and use a `Docs: docs/...` trailer, or
record a specific reason with `Docs: n/a — ...`. The map is deliberately scoped
to user-visible behavior, configuration, API contracts and design tokens; a
zero-match scan or a glob covering more than 30% of tracked source files fails.

Generated references have read-only drift checks: `npm run docs -- schema --check`,
`npm run docs -- modes --check` and `npm run docs -- env --check`. Edit the schema,
deployment profiles, Wrangler variables, Worker environment types, the integration-secret
catalog or tenant-owned secret precedence policy, then run
the matching generator. Each check reports how many generated documents it
examined; zero is a failure.


## Architecture ratchet

`npm run gate -- architecture-ratchet` holds the shrink-only censuses from
the architecture review (boundary edges, import cycles, fan-in, handler DB
access, inline schemas, casts, flat folders, catalogue/config sprawl) and
the exact parity checks between hand-maintained registries (route clients,
service registry vs DI switch, publish workflows, generated worker types).
Counts live in `scripts/architecture-ratchet-baseline.json` and may only
fall; `--update` re-takes them after a reviewed improvement. Census
baselines carry an owner and a review date — deferred entries in the
unwired/unread-fields baselines per entry, the rest per file in the
gate-registry check — and past that date the gate fails until the census is
re-decided.
