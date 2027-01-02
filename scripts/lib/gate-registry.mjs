/**
 * The conformance-gate registry.
 *
 * One list, no side effects: the runner imports it to run gates, the
 * dispatcher (scripts/gate.mjs) imports it to resolve a gate name, the
 * gate-registry gate imports it to prove nothing fell out of the chain, and
 * the spec imports it to check its invariants. Keeping it separate from
 * `run-gates.mjs` is what lets those other two consumers read it without
 * running every gate as an import side effect.
 *
 * `rung` says which ladder rung pays for the gate:
 *   PRECOMMIT — every commit. `.githooks/pre-commit` runs these over the whole
 *               working tree (not just the staged files), so adding one here
 *               costs every commit in the repo; each entry below carries the
 *               argument for why it earns that.
 *   PUSH      — the rest. These run in CI's `lint-gates` job
 *               (`npm run gate -- gates-full`) and by hand before pushing. The
 *               pre-push hook runs NO gate: it holds the bundle-size build and
 *               the dependency advisory check, which are not registry entries.
 * A run at PUSH includes everything at PRECOMMIT; a run at PRECOMMIT does not
 * include PUSH.
 */
export const PRECOMMIT = 'precommit';
export const PUSH = 'push';

/** Gates that are plain node scripts in this repo. */
export const SCRIPT_GATES = [
    { key: 'ds', name: 'ds', label: 'DS token conformance', script: 'check-ds-tokens.mjs', fix: 'npm run gate -- ds', rung: PRECOMMIT },
    { key: 'contrast', name: 'contrast', label: 'Small-text WCAG AA contrast', script: 'check-contrast.mjs', fix: 'npm run gate -- contrast', rung: PRECOMMIT },
    { key: 'svg', name: 'svg', label: 'SVG dimensions', script: 'check-svg-dimensions.mjs', fix: 'npm run gate -- svg', rung: PRECOMMIT },
    { key: 'migrefs', name: 'migrefs', label: 'Migration-reference hygiene', script: 'check-migration-refs.mjs', fix: 'npm run gate -- migrefs', rung: PRECOMMIT },
    // PRECOMMIT rather than PUSH: the drift is written by `npm install`, so the
    // commit that carries a lockfile change is the last moment it is still one
    // person's local edit rather than everyone's install source.
    { key: 'lockreg', name: 'lockreg', label: 'Lockfile registry host + integrity', script: 'check-lockfile-registry.mjs', fix: 'npm run gate -- lockreg', rung: PRECOMMIT },
    // Not the chrome-record gate itself -- that one runs at the commit-msg rung,
    // which this ladder does not model, because the thing it reads (the commit
    // message) does not exist until after pre-commit has finished. What runs
    // here is that gate's SELF-TEST, and it is registered for one reason: if the
    // judge inside check-chrome-record.mjs breaks, the commit-msg hook goes
    // green on every commit and nothing anywhere says so. That is this repo's
    // oldest failure shape -- an empty result reading as a pass -- and the only
    // defence against it is a positive control that runs on a rung somebody
    // watches. Pure functions over literal fixtures, no fs walk, no git: single
    // -digit milliseconds, the cheapest entry in this list.
    { key: 'chromerecord', name: 'chrome-record', label: 'Chrome-record judge self-test', script: 'check-chrome-record.mjs', fix: 'npm run gate -- chrome-record', rung: PRECOMMIT, args: ['--self-test'] },
    { key: 'filesize', name: 'filesize', label: 'Large-file ratchet', script: 'check-file-size.mjs', fix: 'npm run gate -- filesize', rung: PRECOMMIT },
    // PRECOMMIT: a hand-drawn `fixed inset-0` dialog is typed in one sitting, and the
    // author is present to reach for Modal / Drawer instead. The scan is a git ls-files
    // plus a tokenising pass over ~840 files; cost is well under a second. Files that
    // predate it are grandfathered in overlay-primitives-baseline.json (counts only shrink).
    { key: 'overlays', name: 'overlays', label: 'Shared overlay primitives', script: 'check-overlay-primitives.mjs', fix: 'npm run gate -- overlays', rung: PRECOMMIT },
    // PRECOMMIT: both gates catch a thing typed in one sitting -- a submit button with no busy
    // protection or a native disable that drops focus, and a control that is invisible until
    // hovered or parked off-screen but still focusable. One git ls-files and a tokenising pass
    // over ~570 .tsx files, well under a second. Neither carries a baseline (both are {}).
    { key: 'busycontrols', name: 'busy-controls', label: 'Busy-control focus and double-submit', script: 'check-busy-controls.mjs', fix: 'npm run gate -- busy-controls', rung: PRECOMMIT },
    { key: 'hiddenfocusable', name: 'hidden-focusable', label: 'Hidden-but-focusable controls', script: 'check-hidden-focusable.mjs', fix: 'npm run gate -- hidden-focusable', rung: PRECOMMIT },
    // PRECOMMIT, not PUSH. What this catches IS a keystroke: someone adds a key
    // to TemplateItem and does not add it to the five silent mirrors -- the ones
    // that strip it, never serialize it, or simply do not read it, all without
    // an error. The damage lands the moment that commit exists, and the author
    // is the only person who will ever know which of the seven they meant to
    // change. It reads six files with six parsers; cost is milliseconds.
    //
    // It was written already red: `number` was being dropped by two mirrors
    // before this gate existed. It is registered here, not when it was written,
    // because a gate that arrives red forces every commit in between to choose
    // between a failing hook and --no-verify.
    { key: 'itemkeyparity', name: 'item-key-parity', label: 'Template item-key parity', script: 'check-item-key-parity.mjs', fix: 'npm run gate -- item-key-parity', rung: PRECOMMIT },
    { key: 'tz', name: 'tz', label: 'Calendar timezone-safety', script: 'check-tz-safety.mjs', fix: 'npm run gate -- tz', rung: PRECOMMIT },
    { key: 'idempotency', name: 'idempotency', label: 'Mutating-route retry safety', script: 'check-idempotency-coverage.mjs', fix: 'npm run gate -- idempotency', rung: PRECOMMIT },
    // PRECOMMIT, and the rung is the point. D1 stops at 100 columns per table,
    // and the only thing that ever crosses that line is somebody adding one
    // column to a table that was already wide. Catching it at PUSH would still
    // be after the schema, the migration and the inline DDL had been written
    // against a shape the database will not accept.
    { key: 'columnceiling', name: 'columns', label: "D1 column ceiling", script: 'check-column-ceiling.mjs', fix: 'npm run gate -- columns', rung: PRECOMMIT },
    // Pre-commit for the same reason as the price, tracking and AI gates: what
    // it catches is a route ARRIVING with nobody having said whether reaching it
    // requires the agent to be bound by the Agent Terms. That question is cheap
    // at the moment the route is typed and the author is present, and expensive
    // later -- by the time anyone asks, the route is written, shipped, and the
    // person who could answer has moved on. It is also the rung that sees the
    // moment: a route is added exactly once.
    // ⚠️ NOT `agentroutes`. That gate is about UI route prefixes under
    // agent-layout and which sign-in door a session lands on; this one reads the
    // API routers. Distinct keys on purpose so the two are never read as one.
    // Parses ~12 source files with the TypeScript parser: single-digit
    // milliseconds, among the cheapest entries here.
    { key: 'agenttermsclass', name: 'agent-terms-classification', label: 'Agent-terms route classification', script: 'check-agent-terms-classification.mjs', fix: 'npm run gate -- agent-terms-classification', rung: PRECOMMIT },
    // The document side of the same subject: the gate above asks whether a ROUTE
    // has been classified, this one whether the TEXT still carries every clause
    // it must, whether the publisher still refuses a draft, and whether an
    // acceptance can be written anywhere but the one function.
    //
    // PRECOMMIT because three of its four checks read files edited by hand and
    // rarely -- the terms document, the publisher, the gate middleware -- where
    // a well-meant edit (reword a heading, simplify a condition, "clean up" an
    // exemption) removes a control nothing else asserts, and only the author
    // will ever know whether it was deliberate. The fourth walks server/ for a
    // bypassing insert, which is a keystroke too. ~200 ms after node startup,
    // most of it that walk; the runner pays the startup once for all gates.
    //
    // ⚠️ Armed on the day it first read green, which is the only day it should
    // have been: registering it while a check was red would fail every commit
    // in the repo until somebody finished the document.
    { key: 'agentterms', name: 'agent-terms', label: 'Agent-terms compliance', script: 'check-agent-terms.mjs', fix: 'npm run gate -- agent-terms', rung: PRECOMMIT },
    // Its positive control, for the reason the chrome-record self-test is one:
    // every check above reports by SEARCHING, and a search that has quietly
    // stopped matching reports the same "nothing wrong" as a clean tree. Fifteen
    // assertions in both directions over literal fixtures, ~30 ms, and the only
    // thing here that can tell a green agent-terms run from a blind one.
    { key: 'agenttermsselftest', name: 'agent-terms:self-test', label: 'Agent-terms gate self-test', script: 'check-agent-terms.mjs', fix: 'npm run gate -- agent-terms:self-test', rung: PRECOMMIT, args: ['--self-test'] },
    // Three whole-tree walks for a file that is invisible to some tool, run as one
    // row over one listing of the tracked files (scripts/check-tree-hygiene.mjs):
    //   raw-nul         a raw NUL byte makes a text file BINARY to git grep, ripgrep and
    //                   every review diff -- "Binary file ... matches", no line number --
    //                   while compiling and behaving exactly as intended. Three files
    //                   carried one, in unrelated subsystems, and nothing reported it.
    //   eol             a CRLF or lone-CR rewrite turns a three-line edit into a whole-file
    //                   diff, and a lone CR makes the file binary to git just as a NUL does.
    //                   Not redundant with `.gitattributes`: `text=auto` calls a lone-CR
    //                   file binary and so declines to normalise the worst case.
    //   ext-collisions  `foo.ts` beside `foo.tsx`: tsc keeps one per base path and drops the
    //                   other from every program, with no diagnostic anywhere.
    // PRECOMMIT for all three, and for the same reason: each is created at exactly one
    // moment -- a file is added, renamed or rewritten by one tool -- and that commit is the
    // cheap place to undo it (renaming a file nobody has pulled yet costs nothing; after it
    // lands it costs everyone a merge). raw-nul and eol read the bytes of every tracked text
    // file, so the file is read once for both; the extension check is a name-only walk.
    // Each check keeps its own messages, counts and exit codes, and `npm run gate -- raw-nul`,
    // `gate -- eol` and `gate -- ext-collisions` still run one of them (`--only`).
    { key: 'treehygiene', name: 'tree-hygiene', label: 'Tree hygiene (NUL bytes, line endings, extension collisions)', script: 'check-tree-hygiene.mjs', fix: 'npm run gate -- tree-hygiene', rung: PRECOMMIT },
    // A send in the wrong tenant's voice fails nothing and reads fine — only its
    // author knows the route resolves its tenant in the handler. One regex walk.
    { key: 'tenantemail', name: 'tenant-email', label: 'Tenant email resolution', script: 'check-tenant-email-resolution.mjs', fix: 'npm run gate -- tenant-email', rung: PRECOMMIT },
    // Belongs at pre-commit rather than CI: what it catches is a CAPABILITY
    // being added -- a money column, a money field on the inspection record, a
    // money input on a new screen. By the time CI sees one it is written and
    // argued for. ~0.1s inside this shared process.
    { key: 'price', name: 'price-capability', label: 'Price capability inventory', script: 'check-price-capability.mjs', fix: 'npm run gate -- price-capability', rung: PRECOMMIT },
    // Here for the same reason as the price gate: what it catches is a
    // CAPABILITY arriving -- a beacon, an analytics global, a pixel. By the time
    // CI sees one it is written and argued for, and "we already ship no
    // tracking" is much easier to hold than "please remove the tracking you
    // added". Costs ~0.8s (it reads ~976 client files), against ~0.1s for the
    // price gate -- the most expensive entry in this set, and still small next
    // to the eslint and tsc steps around it.
    { key: 'zerotrack', name: 'zero-tracking', label: 'Zero client-side tracking', script: 'check-zero-tracking.mjs', fix: 'npm run gate -- zero-tracking', rung: PRECOMMIT },
    // Third entry with the same justification, and the clearest case of it: what
    // it catches is an AI capability arriving with nobody having said what kind
    // of statement it produces, or reaching a model without going through the
    // one method that asks. The compiler already refuses an unclassified prompt;
    // this covers the second route to a provider, which no type can see. 0.4s,
    // between the price gate and the tracking gate.
    { key: 'aiclass', name: 'ai-classification', label: 'AI output classification', script: 'check-ai-classification.mjs', fix: 'npm run gate -- ai-classification', rung: PRECOMMIT },
    // Two file reads and a set comparison -- the cheapest gate in this list by an
    // order of magnitude, and the one whose failure is most easily argued away
    // later. It belongs at pre-commit for the same reason the price and tracking
    // gates do: what it catches is a spec being written OFF the type-check, and
    // the moment to question that is while the line is being typed.
    { key: 'teststsconfig', name: 'tests-tsconfig', label: 'tests tsconfig exclude ratchet', script: 'check-tests-tsconfig.mjs', fix: 'npm run gate -- tests-tsconfig', rung: PRECOMMIT },
    // Pre-commit for the same reason as the price, tracking and AI gates: what it
    // catches is a raw `fetcher.submit` ARRIVING -- an unguarded mutation with no
    // idempotency key and no pending affordance. That is cheapest to argue about
    // while the line is being typed, and by the time CI sees one it is written.
    // An fs walk of ~680 client files with two regexes; comparable to the
    // tracking gate. It also holds the AWAITING ratchet, which is why it stays
    // here rather than moving to PUSH: the moment debt is DECLARED is the same
    // moment the line is typed, and `0 new` stayed true on every run while the
    // backlog grew.
    { key: 'submitguard', name: 'submit-guard', label: 'Client submit-guard coverage', script: 'check-submit-guard.mjs', fix: 'npm run gate -- submit-guard', rung: PRECOMMIT },
    // PRECOMMIT rather than PUSH, and the rung is the whole point. What this
    // catches ends up in a PUBLIC repository's permanent history, so the only
    // moment the fix is cheap is before the commit exists — after that it is a
    // rebase, and after a push it is not fixable at all. A whole-tree walk, about a
    // second or two warm.
    { key: 'privatereview', name: 'private-review', label: 'No private-review references', script: 'check-no-private-review-refs.mjs', fix: 'npm run gate -- private-review', rung: PRECOMMIT },
    // PRECOMMIT: an import from the host app (react-router, `~/`, a .server module) compiles in
    // the web app and only breaks the package in some other host, so the one moment it is cheap
    // to catch is the commit that typed it. Walks packages/field-ui/src only; milliseconds. It
    // fails on ZERO files scanned, because an empty walk would read as a clean package.
    { key: 'fielduiboundary', name: 'field-ui-boundary', label: 'field-ui import boundary', script: 'check-field-ui-boundary.mjs', fix: 'npm run gate -- field-ui-boundary', rung: PRECOMMIT },
    // ---- PUSH rung -------------------------------------------------------
    // The 33 gates `npm run lint` used to chain with `&&`. Generated from
    // package.json rather than retyped, and pinned by the spec against that
    // same chain — the chain is the historical record of what the full run
    // covered, and a list typed from memory is how one quietly falls out.
    //
    // They sit at PUSH, not PRECOMMIT: each was in the full CI run before
    // this change and none of them was in the hook. Moving one down a rung is
    // a cost decision for every commit in the repo and belongs in its own
    // change, with the argument written beside it like the entries above.
    // PUSH and deliberately not PRECOMMIT. What it catches is not a keystroke:
    // a module becomes unreachable-from-production the moment a body of work
    // ENDS without its last wire, so the earliest honest place to ask is the
    // batch boundary. Asked per commit it would go red in the middle of every
    // plan that builds a primitive before its caller, and a gate that is red
    // for a legitimate reason all week is a gate people learn to pass with
    // --no-verify. ~10s: one knip pass over the production entry graph.
    // PUSH, not PRECOMMIT. It parses the TypeScript of every route file (~150 files, a few
    // hundred milliseconds of AST work), which is more than every commit should pay, and what
    // it catches is the sum over a branch -- a loader that has grown wide or started calling
    // the API once per item -- rather than one keystroke. Existing violations are frozen in
    // scripts/loader-budget-baseline.json and may only shrink.
    { key: 'loaderbudget', name: 'loader-budget', label: 'loader-budget gate', script: 'check-loader-budget.mjs', fix: 'npm run gate -- loader-budget', rung: PUSH },
    // A route reachable without signing in answers with a response built from a field list, not a row or a service result.
    // PUSH for the same reason as `loaderbudget`: it parses a few dozen route modules, and the findings that matter are the sum over a
    // branch. Existing findings are frozen in scripts/public-projection-baseline.json and may only shrink.
    { key: 'publicprojection', name: 'public-projection', label: 'public-projection gate', script: 'check-public-projection.mjs', fix: 'npm run gate -- public-projection', rung: PUSH },
    { key: 'unwired', name: 'unwired', label: 'unwired gate', script: 'check-unwired.mjs', fix: 'npm run gate -- unwired', rung: PUSH },
    // `unwired` one level down: a field, not a module. See that script's header.
    { key: 'unreadfields', name: 'unread-fields', label: 'unread-fields gate', script: 'check-unread-fields.mjs', fix: 'npm run gate -- unread-fields', rung: PUSH },
    { key: 'noplaceholderdesc', name: 'no-placeholder-descriptions', label: 'no-placeholder-descriptions gate', script: 'check-no-placeholder-descriptions.mjs', fix: 'npm run gate -- no-placeholder-descriptions', rung: PUSH },
    { key: 'erasure', name: 'erasure', label: 'erasure gate', script: 'check-erasure-manifest.mjs', fix: 'npm run gate -- erasure', rung: PUSH },
    { key: 'retention', name: 'retention', label: 'retention gate', script: 'check-retention-manifest.mjs', fix: 'npm run gate -- retention', rung: PUSH },
    { key: 'retentionpolicy', name: 'retention-policy', label: 'retention-policy gate', script: 'check-retention-policy.mjs', fix: 'npm run gate -- retention-policy', rung: PUSH },
    { key: 'processingstores', name: 'processing-stores', label: 'processing-stores gate', script: 'check-processing-stores.mjs', fix: 'npm run gate -- processing-stores', rung: PUSH },
    { key: 'platformdefaults', name: 'platform-defaults', label: 'platform-defaults gate', script: 'check-platform-defaults.mjs', fix: 'npm run gate -- platform-defaults', rung: PUSH },
    { key: 'nontranslatable', name: 'non-translatable', label: 'non-translatable gate', script: 'check-non-translatable.mjs', fix: 'npm run gate -- non-translatable', rung: PUSH },
    { key: 'migchain', name: 'migchain', label: 'migchain gate', script: 'check-migration-chain.mjs', fix: 'npm run gate -- migchain', rung: PUSH },
    { key: 'english', name: 'english', label: 'english gate', script: 'check-english-only.mjs', fix: 'npm run gate -- english', rung: PUSH },
    // PUSH: every package.json override must be registered with a reason,
    // owner and review date, bounded (no open >= ranges), and classified
    // against the lockfile (root-pin / dormant / crosses a holder's declared
    // range / within). It reads three JSON files, so the cost is the parse;
    // PUSH rather than PRECOMMIT because an override edit is a reviewed
    // dependency decision, and CI's dependency-policy job also runs it on
    // Dependabot pull requests, where the heavy jobs skip.
    { key: 'overrides', name: 'overrides', label: 'Dependency override registry', script: 'check-dependency-overrides.mjs', fix: 'npm run gate -- overrides', rung: PUSH },
    { key: 'tenantscope', name: 'tenant-scope', label: 'tenant-scope gate', script: 'check-tenant-scoping.mjs', fix: 'npm run gate -- tenant-scope', rung: PUSH },
    { key: 'statusliterals', name: 'status-literals', label: 'status-literals gate', script: 'check-status-literals.mjs', fix: 'npm run gate -- status-literals', rung: PUSH },
    { key: 'capabilitydecl', name: 'capability-decl', label: 'capability-decl gate', script: 'check-capability-declarations.mjs', fix: 'npm run gate -- capability-decl', rung: PUSH },
    // PRECOMMIT, unlike its neighbour above, because of WHEN the mistake is made: a write
    // route is typed once, and the author is the only person who knows whether the missing
    // role gate was deliberate (a public form, a token link, a webhook) or forgotten. Every
    // other authorization check compares routes that ALREADY declare a capability, or covers
    // anonymous access; a new write route with no guard at all is open to every signed-in
    // user and appears in none of them. One walk of ~210 route files, ~0.3 s standalone, most
    // of it node startup, which the runner pays once. The allow-list only shrinks.
    { key: 'mutatingrouteguards', name: 'mutating-route-guards', label: 'Mutating-route guards', script: 'check-mutating-route-guards.mjs', fix: 'npm run gate -- mutating-route-guards', rung: PRECOMMIT },
    // Its positive and negative controls, for the reason `agenttermsselftest` exists: the
    // scan reports by SEARCHING, and a search that has quietly stopped matching reports the
    // same "nothing wrong" as a clean tree. ~60 ms, synthetic source only.
    { key: 'mutatingrouteguardsselftest', name: 'mutating-route-guards:self-test', label: 'Mutating-route guards self-test', script: 'check-mutating-route-guards.mjs', fix: 'npm run gate -- mutating-route-guards:self-test', rung: PRECOMMIT, args: ['--self-test'] },
    { key: 'capabilityreaders', name: 'capability-readers', label: 'capability-readers gate', script: 'check-capability-readers.mjs', fix: 'npm run gate -- capability-readers', rung: PUSH },
    { key: 'modedisguises', name: 'mode-disguises', label: 'mode-disguises gate', script: 'check-mode-disguises.mjs', fix: 'npm run gate -- mode-disguises', rung: PUSH },
    { key: 'providerhelpers', name: 'provider-helpers', label: 'provider-helpers gate', script: 'check-provider-helpers.mjs', fix: 'npm run gate -- provider-helpers', rung: PUSH },
    { key: 'notificationdispatch', name: 'notification-dispatch', label: 'notification-dispatch gate', script: 'check-notification-dispatch.mjs', fix: 'npm run gate -- notification-dispatch', rung: PUSH },
    { key: 'tests', name: 'tests', label: 'tests gate', script: 'check-test-layout.mjs', fix: 'npm run gate -- tests', rung: PUSH },
    // Every spec listed as shareable in tests/unit/isolation.json and tests/web-isolation.json
    // still obeys the rules that made it shareable (no module mock, no global or env write, no
    // timers, no module that keeps state, and in the web manifest the project of the environment
    // it declares), as one row over two manifests (scripts/check-test-isolation.mjs;
    // `gate -- unit-isolation` and `gate -- web-isolation` still run one half).
    // PUSH, not PRECOMMIT: the walk reads ~1,500 api specs and ~900 web specs and their import
    // closures (about 2 s each), and the failure appears in a different spec from the one that
    // caused it, so the answer matters at the point a branch is shared, not on every commit.
    // The CI shuffled run of the shared projects is the dynamic half of the same check.
    { key: 'testisolation', name: 'test-isolation', label: 'test-isolation gate', script: 'check-test-isolation.mjs', fix: 'npm run gate -- test-isolation', rung: PUSH },
    // The other direction of `tests` above, and the most expensive entry in
    // this list by an order of magnitude: it spawns `playwright test --list`
    // once per playwright config (5 today, ~10-15s in total) because Playwright
    // is the only authority on what `testMatch` collects.
    //
    // PUSH and emphatically not PRECOMMIT. The registry's rule for the rungs
    // above is that a pre-commit row is a cost decision paid by every commit in
    // the repo, and the cheapest row up there is two file reads; this one is
    // three orders of magnitude dearer and would be paid on doc-only commits
    // too. Nor is it a keystroke gate: what it catches is a spec file EXISTING
    // with no project pointing at it, which is a state a branch is in for as
    // long as it takes to write the spec — a commit mid-way through writing one
    // is normal, and failing it there would train people to `--no-verify`. PUSH
    // is the first rung where the answer is complete, and it is a rung before
    // CI actually runs the suite, so the spec still gets wired up before anyone
    // could mistake "never collected" for "passing".
    { key: 'e2ecoverage', name: 'e2e-coverage', label: 'e2e-coverage gate', script: 'check-e2e-spec-coverage.mjs', fix: 'npm run gate -- e2e-coverage', rung: PUSH },
    { key: 'testimports', name: 'test-imports', label: 'test-imports gate', script: 'check-test-imports.mjs', fix: 'npm run gate -- test-imports', rung: PUSH },
    { key: 'deadcode', name: 'deadcode', label: 'deadcode gate', script: 'check-deadcode.mjs', fix: 'npm run gate -- deadcode', rung: PUSH },
    // PUSH, not PRECOMMIT: it walks 778 files under app/, too much to charge
    // every commit for drift that only matters once work leaves the machine.
    // It protects a measurement -- a render fans out into 15 in-process API
    // calls that each re-enter the whole global chain, so a new app.use('*')
    // costs 15x, not 1x. Its third check is not a ratchet but the security
    // invariant: the request scope must never reach toApi.
    { key: 'middlewarebudget', name: 'middleware-budget', label: 'middleware-budget gate', script: 'check-middleware-budget.mjs', fix: 'npm run gate -- middleware-budget', rung: PUSH },
    // PUSH, same reasoning. Separate from the middleware budget above because it
    // measures a different thing: not how much work one call does, but how many
    // calls a loader waits for IN SEQUENCE. Round-trip depth, not count -- the
    // inspection loader once awaited fifteen calls one at a time and spent 86ms
    // of a 156ms render waiting on them. Nothing else can see that: it is not a
    // type error, not a test failure, and eslint has no rule for it.
    { key: 'loaderawaits', name: 'loader-awaits', label: 'loader-awaits gate', script: 'check-loader-awaits.mjs', fix: 'npm run gate -- loader-awaits', rung: PUSH },
    { key: 'i18n', name: 'i18n', label: 'i18n gate', script: 'check-i18n.mjs', fix: 'npm run gate -- i18n', rung: PUSH },
    { key: 'i18ncatalog', name: 'i18n-catalog', label: 'i18n-catalog gate', script: 'check-i18n-catalog.mjs', fix: 'npm run gate -- i18n-catalog', rung: PUSH },
    { key: 'i18nglossary', name: 'i18n-glossary', label: 'i18n-glossary gate', script: 'check-i18n-glossary.mjs', fix: 'npm run gate -- i18n-glossary', rung: PUSH },
    // The rollout-3 sweep's own definition of done ('no user-facing JSX string is
    // a raw literal') had no enforcement for months. The three gates above guard
    // the CATALOGUE; none of them reads JSX. This one does.
    { key: 'i18nliterals', name: 'i18n-literals', label: 'i18n-literals gate', script: 'check-i18n-literals.mjs', fix: 'npm run gate -- i18n-literals', rung: PUSH },
    // The two line-by-line readers of server/lib/db/schema, as one row over one listing of the
    // directory (scripts/check-schema-conventions.mjs): timestamps (`*_at` columns are integer
    // timestamp_ms, never seconds or text) and naming (booleans start is_/has_). PUSH: a column
    // is typed in a schema change that also carries its migration, and CI reads all of it.
    // `gate -- timestamps` and `gate -- naming` still run one half.
    { key: 'schemaconventions', name: 'schema-conventions', label: 'schema-conventions gate', script: 'check-schema-conventions.mjs', fix: 'npm run gate -- schema-conventions', rung: PUSH },
    { key: 'agentroutes', name: 'agent-routes', label: 'agent-routes gate', script: 'check-agent-routes.mjs', fix: 'npm run gate -- agent-routes', rung: PUSH },
    { key: 'doclinks', name: 'doclinks', label: 'doclinks gate', script: 'check-doc-links.mjs', fix: 'npm run gate -- doclinks', rung: PUSH },
    // The Workers Free CPU ceiling is 10 ms PER INVOCATION and this repo
    // promises the free tier in README.md, but only the free tier's SCRIPT-SIZE
    // limit was ever gated -- the CPU limit was gated nowhere, which is how a
    // thirteen-job scheduled() handler measured at 13.8x the ceiling shipped and
    // stayed. This gate cannot measure CPU from source; it gates the SHAPE that
    // made the overrun possible (every job bounded, no job body on the cron
    // invocation, no unbounded table read in a cron path).
    //
    // PUSH and not PRECOMMIT: the files it reads are five, and they change
    // rarely -- a new cron job is not a thing anyone adds by accident between
    // commits, and the note above is explicit that a new pre-commit row is a
    // cost decision for every commit in the repo and belongs in its own change.
    { key: 'cronbudget', name: 'cron-budget', label: 'cron-budget gate', script: 'check-cron-budget.mjs', fix: 'npm run gate -- cron-budget', rung: PUSH },
    // Same rung and the same reasoning as the row above: the bundled fixtures
    // are not something anyone edits between two ordinary commits, and a new
    // PRECOMMIT row is a cost every commit in the repo pays. What it catches --
    // a fixture changed without bumping STARTER_CONTENT_VERSION, so existing
    // workspaces never receive it -- is silent and has no other detector.
    // `fix` is the bare dispatcher command, not the `--update` form: the hint
    // is generated from the gate name and check-gate-registry.mjs proves it
    // matches exactly, so a hint carrying arguments would fail that check.
    // How to record a new baseline is in the gate's own failure output, which
    // is where someone reading a red run is already looking.
    { key: 'contentversion', name: 'content-version', label: 'content-version gate', script: 'check-content-version.mjs', fix: 'npm run gate -- content-version', rung: PUSH },
    // NOTE: there is no `docsmarkers` row any more. The user-guide prose is
    // published from the hosted docs site and its marker gate went with it.
    // `tests/docs-shots/` here still PRODUCES the captures, but no markdown in
    // this repository carries a shot marker, so a gate registered here would
    // scan a directory that no longer exists and go green on it.
    // The docs gate that replaced `docsmarkers`. PUSH rather than PRECOMMIT for
    // the same reason as the doc-link gate beside it: it reads every markdown
    // file in the repo, and a bare hosted path is introduced by prose that is
    // usually written across several commits before anyone pushes it.
    { key: 'nativecontract', name: 'native-contract', label: 'native-contract gate', script: 'check-native-contract.mjs', fix: 'npm run gate -- native-contract', rung: PUSH },
    { key: 'noportalroutes', name: 'no-portal-routes', label: 'no-portal-routes gate', script: 'check-no-portal-routes.mjs', fix: 'npm run gate -- no-portal-routes', rung: PUSH },
    { key: 'schemadoc', name: 'schema-doc', label: 'schema-doc gate', script: 'gen-schema-doc.mjs', fix: 'npm run gate -- schema-doc', rung: PUSH, args: ['--check'] },
    { key: 'docclaims', name: 'docs-claims', label: 'docs-claims gate', script: 'check-doc-claims.mjs', fix: 'npm run gate -- docs-claims', rung: PUSH, args: ['--baseline'] },
    { key: 'docsimpact', name: 'docs-impact', label: 'docs-impact gate', script: 'check-docs-impact.mjs', fix: 'npm run gate -- docs-impact', rung: PUSH, args: ['--ci'] },
    { key: 'envdoc', name: 'env-doc', label: 'env-doc gate', script: 'gen-env-doc.mjs', fix: 'npm run gate -- env-doc', rung: PUSH, args: ['--check'] },
    { key: 'modesdoc', name: 'modes-doc', label: 'modes-doc gate', script: 'check-deployment-modes-doc.mjs', fix: 'npm run gate -- modes-doc', rung: PUSH },
    // The two copy-policy gates, as one row (scripts/check-copy-policy.mjs), run UNMODIFIED and
    // in sequence: verification-copy (no surface converts an integrity result into a conclusion)
    // and endorsement-copy (no copy attributes an approval of our output to an authority --
    // "OIR-approved", "approved by the Office of Insurance Regulation" -- a statement about a
    // third party that nobody at that agency ever made). PUSH rather than PRECOMMIT, on two
    // arguments. First, the subject is authored in batches, not keystrokes: statutory-form copy
    // arrives when a form is published, by hand, weeks apart. Second, and this settles it, both
    // read every LOCALE: a claim and its translation routinely land in different commits, so a
    // per-commit rung would go green on the English commit and red on the translation, blaming
    // the wrong change; PUSH is the first rung where the answer is complete.
    // ⚠️ Registered with NO args, and the spec pins it: both scripts accept `--self-test`, which
    // scores their patterns against fixtures and exits 0 without reading a catalogue.
    { key: 'copypolicy', name: 'copy-policy', label: 'copy-policy gate', script: 'check-copy-policy.mjs', fix: 'npm run gate -- copy-policy', rung: PUSH },
    // PUSH rather than PRECOMMIT, unlike the tracking gate above it, and for a
    // reason that is about WHERE the breakage comes from rather than how much
    // it costs: this one fails when an anchor comment is deleted or a guarded
    // site is refactored away, which is usually a commit somewhere else in the
    // tree. The rung that sees the whole change is the rung where the answer is
    // complete. It reads the same ~1.9k server/app sources with one regex.
    { key: 'viewinvariants', name: 'view-invariants', label: 'view-invariants gate', script: 'check-view-tracking-invariants.mjs', fix: 'npm run gate -- view-invariants', rung: PUSH },
    { key: 'fabricatednames', name: 'fabricated-names', label: 'fabricated-names gate', script: 'check-fabricated-names.mjs', fix: 'npm run gate -- fabricated-names', rung: PUSH },
    { key: 'sigcompare', name: 'sigcompare', label: 'sigcompare gate', script: 'check-signature-compare.mjs', fix: 'npm run gate -- sigcompare', rung: PUSH },
    { key: 'signaturedynamics', name: 'signature-dynamics', label: 'signature-dynamics gate', script: 'check-signature-dynamics.mjs', fix: 'npm run gate -- signature-dynamics', rung: PUSH },
    { key: 'smsgateargs', name: 'sms-gate-args', label: 'sms-gate-args gate', script: 'check-sms-gate-args.mjs', fix: 'npm run gate -- sms-gate-args', rung: PUSH },
    { key: 'messagingrules', name: 'messaging-rules', label: 'messaging-rules gate', script: 'check-messaging-rules.mjs', fix: 'npm run gate -- messaging-rules', rung: PUSH },
    // PUSH rather than PRECOMMIT, and the argument is the opposite of the price
    // and tracking gates above: what this one catches is not a capability
    // ARRIVING, it is a resolution step that reads one of two id spaces. That
    // shape is created by a query being written and then, usually, by a second
    // query elsewhere in the tree failing to be written at all — so the commit
    // that creates the defect is often not the commit that would fail. PUSH is
    // the first rung that sees the whole change. It walks ~987 server sources,
    // strips comments and matches four regexes, which is the same order of cost
    // as the tracking gate that does sit at pre-commit; the rung choice here is
    // about WHEN the answer is complete, not about the price.
    { key: 'consentsubjects', name: 'consent-subjects', label: 'consent-subjects gate', script: 'check-consent-subject-kinds.mjs', fix: 'npm run gate -- consent-subjects', rung: PUSH },
    // PUSH, not PRECOMMIT, and the argument cuts the other way from the price /
    // tracking / AI gates above. Those catch a CAPABILITY arriving, where the
    // moment to argue is while the line is typed. This one catches a vocabulary
    // WORD drifting from its call sites, and the drift is usually created by a
    // commit elsewhere in the tree -- a route deleted, a metadata key renamed --
    // so the commit that breaks it is often not the commit that touches the
    // registry. It also reads every .ts/.tsx under server/ and app/ and matches
    // three call forms with a brace walker, the most expensive scan in this
    // list. PUSH sees the whole change; that is the rung where the answer is
    // complete.
    { key: 'auditregistry', name: 'audit-registry', label: 'audit-registry gate', script: 'check-audit-registry.mjs', fix: 'npm run gate -- audit-registry', rung: PUSH },
    // PUSH rather than pre-commit, and the two converter gates are one row because they answer
    // halves of one question (scripts/check-converters.mjs). `converter-capability` asks
    // whether a converter is registered, tested and has a declared format; `converter-literals`
    // asks whether every string it embeds is classified. Both read a handful of files and cost
    // almost nothing, but neither catches a keystroke -- they catch a converter ARRIVING, and a
    // converter arrives in one change rather than one line. `gate -- converter-capability` and
    // `gate -- converter-literals` still run one half. ⚠️ Neither says anything about whether a
    // reader has ever seen a real file: that is `verify:real-corpus`, which is a release-time
    // manual rung and is in UNREGISTERED below with its reason.
    { key: 'converters', name: 'converters', label: 'converters gate', script: 'check-converters.mjs', fix: 'npm run gate -- converters', rung: PUSH },
    // PUSH rather than PRECOMMIT: a statutory form revision is published by
    // hand, weeks or months apart, so there is no stream of commits for a
    // pre-commit rung to watch. It reads one directory and a handful of files
    // and costs milliseconds; what it protects is a document somebody files
    // with a government agency, and its own output states the one thing it
    // cannot check (that a person read the form).
    // PUSH, beside the fidelity gate and for the same reason: a form revision is
    // published by hand, weeks apart, so there is no stream of commits for a
    // pre-commit rung to watch. What it protects is narrow and specific -- an
    // answer this software accepts that the authority's page has nowhere to
    // record. Measured on the Citizens four-point: `electrical.wiring_types`
    // offers `other`, the page prints a bare "Other", and an inspector who
    // picks it sends an insurer a lone X.
    // ⚠️ A form with no `other` option at all contributes nothing to examine
    // (TX TREC REI 7-6 is one), and the gate PRINTS that count rather than a
    // tick, so an empty examination is visible instead of reading as a pass.
    { key: 'statutoryanswerable', name: 'statutory-answerable', label: 'statutory-answerable gate', script: 'check-statutory-answerable.mjs', fix: 'npm run gate -- statutory-answerable', rung: PUSH },
    { key: 'statutoryfidelity', name: 'statutory-fidelity', label: 'statutory-fidelity gate', script: 'check-statutory-fidelity.mjs', fix: 'npm run gate -- statutory-fidelity', rung: PUSH },
    // Same rung as `statutoryfidelity` beside it and for the same reason: its
    // subject is published by hand, weeks or months apart, so there is no stream
    // of commits for a pre-commit rung to watch. It reads one directory and one
    // baseline file.
    //
    // What it protects is narrower than the fidelity gate and harder to see: a
    // revision REMOVED from the catalogue takes with it the ability to re-issue
    // every report already produced from it, and those reports are official
    // documents already in other people's hands. Withdrawing a revision is
    // allowed and keeps this gate green — the forbidden move is disappearing.
    { key: 'statutoryadditive', name: 'statutory-additive', label: 'statutory-additive gate', script: 'check-statutory-versions-additive.mjs', fix: 'npm run gate -- statutory-additive', rung: PUSH },
    // PUSH rather than PRECOMMIT, and the argument runs the same way as
    // `consentsubjects` above rather than the price/tracking family. What this
    // catches is not a keystroke: it is a WRITE PATH to the marketplace
    // catalogue appearing somewhere other than the seeder, and the commit that
    // creates the danger is usually not the commit that creates the write — a
    // perfectly ordinary "let an admin edit a catalogue entry" endpoint is what
    // disarms the relaxed statutory import validator, and neither commit
    // mentions the other. PUSH is the first rung that sees the whole change.
    // It reads ~1,039 server sources with one regex and parses the payload of
    // the handful that name the table.
    { key: 'cataloguewrites', name: 'catalogue-writes', label: 'catalogue-writes gate', script: 'check-catalogue-write-points.mjs', fix: 'npm run gate -- catalogue-writes', rung: PUSH },
    // Green since the un-import path landed: 6/6 halves across three kinds. It
    // arrived RED on purpose — neither existing kind had a second half, which
    // was a gap already in the tree that nothing could see — and this note used
    // to say so. Left as history rather than deleted, because the next kind
    // added will turn it red again and that is the gate working.
    //
    // ⚠️ It used to check only that the BRANCHES existed, and so reported 6/6
    // green over an `uninstall()` with no route, no action and no button — the
    // whole of the commit that turned it green. It now also requires each half
    // to be called from server/api or server/portal. That is its honest limit: a
    // request can reach the half, not a person — a route with no button still
    // passes.
    //
    // PUSH rather than PRECOMMIT for the ordinary reason and one extra. The
    // ordinary one: a catalogue kind is added in a change, not a keystroke, and
    // the two halves are routinely written in different commits — a per-commit
    // rung would go red on the first of the pair and blame the wrong change.
    // The extra one: while it is legitimately red, PUSH is the rung where that
    // is visible without standing between every commit and the person making
    // it, which is how a red gate turns into a habit of --no-verify.
    { key: 'marketplacekindhalves', name: 'marketplace-kind-halves', label: 'marketplace-kind-halves gate', script: 'check-marketplace-kind-halves.mjs', fix: 'npm run gate -- marketplace-kind-halves', rung: PUSH },
    // The URL taxonomy: webhooks at the top level, the M2M seam at
    // /api/platform/, no /company/ here. PRECOMMIT because it reads three files
    // and a mount path is wrong the moment it is typed -- there is no
    // half-finished state for it to blame the wrong commit for.
    { key: 'urltaxonomy', name: 'url-taxonomy', label: 'url-taxonomy gate', script: 'check-url-taxonomy.mjs', fix: 'npm run gate -- url-taxonomy', rung: PRECOMMIT },
    // Entry-dispatch parity, at PUSH for `marketplacekindhalves`'s reason: it
    // checks that TWO files agree, and the Hono mount and the entry's forward
    // are routinely written in different commits. Worth having because the
    // failure is silent -- an unforwarded prefix reaches React Router and 404s,
    // and unit tests call the handler directly, so nothing else can see it.
    // Registering it found a forward dead since the single-worker migration.
    { key: 'routedispatch', name: 'route-dispatch', label: 'route-dispatch gate', script: 'check-route-dispatch-parity.mjs', fix: 'npm run gate -- route-dispatch', rung: PUSH },
    // PUSH, not PRECOMMIT. This is a seeder-rot check: the CLI self-host setup script and
    // the e2e fixtures talk to D1 in raw SQL that nothing type-checks, and a renamed or
    // dropped column leaves them compiling, linting and passing both unit suites until a
    // real database rejects the statement. Removing `tenants.name` once left four raw-SQL
    // seeders still writing it. What it guards is not a keystroke: the seeders are touched
    // rarely, and CI's lint-gates job reads them on every push, which is soon enough --
    // the e2e globalSetup that runs the fixtures is minutes later still. Reads about 80
    // files with two regexes. The UPDATE reading takes only the SET list as written
    // columns (see scripts/lib/seed-sql-detect.mjs).
    { key: 'seedsql', name: 'seed-sql', label: 'Seed SQL vs schema', script: 'check-seed-sql.mjs', fix: 'npm run gate -- seed-sql', rung: PUSH },
    // PUSH, not PRECOMMIT. Peer widening is manual, and the run that matters is
    // the release PR's: there the manifest holds the versions about to be
    // released, so this fails before a combined packages PR can merge with a
    // range excluding a sibling version from the same round. A missed widening
    // is silent for legacy-peer-deps consumers, so no consumer install can
    // substitute for this check. Reads six JSON files; the rung is about when
    // the answer can change (a manifest or package.json edit), not cost.
    { key: 'peer-ranges', name: 'package-peer-ranges', label: 'Sibling peer ranges vs release manifest', script: 'check-package-peer-ranges.mjs', fix: 'npm run gate -- package-peer-ranges', rung: PUSH },
    // PUSH: the architecture-review censuses (boundary edges, import cycles,
    // fan-in, handler DB access, casts, flat folders, sprawl) are properties
    // of a body of work, and the import graph walk is seconds, not a
    // keystroke check. Counts may only shrink; the registry-parity halves
    // (route clients, service registry vs DI, publish workflows, generated
    // types) must agree exactly.
    { key: 'archratchet', name: 'architecture-ratchet', label: 'Architecture census ratchet and registry parity', script: 'check-architecture-ratchet.mjs', fix: 'npm run gate -- architecture-ratchet', rung: PUSH },
];

/**
 * The jscpd duplicate-code ceiling. PUSH, not PRECOMMIT: it is a third-party CLI
 * that scans server/, app/ and packages/ in a child process, so it is the one
 * entry here that cannot share the runner's single node process, and duplication
 * is a property of a body of work rather than of a keystroke. CI's lint-gates
 * job runs it on every push.
 */
export const DUP_GATE = { key: 'dup', name: 'dup', label: 'Duplicate-code ceiling', fix: 'npm run gate -- dup', rung: PUSH };

/**
 * Gates that run outside the rungs, each with the reason.
 *
 * These are reachable through the same dispatcher as the registered gates
 * (`npm run gate -- <name>`); they are listed here, rather than as rung rows,
 * because running them on a rung would be wrong: aggregates, mutations,
 * network checks, checks that need a built artifact, and per-check aliases of
 * a combined gate (the combined row is the registered one; the alias runs one
 * check of it). The registry is the single source for every gate name: the
 * dispatcher builds its table from SCRIPT_GATES, DUP_GATE and this list, and
 * package.json carries no per-gate script at all.
 *
 * `aliasOf` names the registered gate a per-check alias belongs to, so the
 * coverage check can prove the alias still points at a gate that runs.
 */
export const MANUAL_GATES = [
    { name: 'gates', label: 'Pre-commit rung gates', script: 'run-gates.mjs', args: ['--rung', 'precommit'], reason: 'the pre-commit rung entry point, not a gate' },
    { name: 'gates-full', label: 'All rung gates', script: 'run-gates.mjs', reason: 'the push rung entry point, not a gate' },
    { name: 'gate-registry', label: 'Gate registry coverage', script: 'check-gate-registry.mjs', reason: 'the coverage check over this very list (every gate name is unique, every fix hint names the dispatcher, no manual gate is stale). It left the pre-commit rung because tests/unit/tooling/gate-registry.spec.ts asserts the same invariants on every CI unit run; the gate stays for running by hand, and it is manual rather than registered so it is not run twice in the gates job' },
    { name: 'raw-nul', label: 'Raw NUL check only', script: 'check-tree-hygiene.mjs', args: ['--only', 'raw-nul'], aliasOf: 'tree-hygiene', reason: 'alias of gate tree-hygiene (runs only the raw-nul check, `--only raw-nul`); the combined row is the registered one' },
    { name: 'eol', label: 'Line-ending check only', script: 'check-tree-hygiene.mjs', args: ['--only', 'eol'], aliasOf: 'tree-hygiene', reason: 'alias of gate tree-hygiene (runs only the eol check, `--only eol`); the combined row is the registered one' },
    { name: 'ext-collisions', label: 'Extension-collision check only', script: 'check-tree-hygiene.mjs', args: ['--only', 'ext-collisions'], aliasOf: 'tree-hygiene', reason: 'alias of gate tree-hygiene (runs only the ext-collisions check, `--only ext-collisions`); the combined row is the registered one' },
    { name: 'timestamps', label: 'Timestamps check only', script: 'check-schema-conventions.mjs', args: ['--only', 'timestamps'], aliasOf: 'schema-conventions', reason: 'alias of gate schema-conventions (runs only the timestamps check, `--only timestamps`); the combined row is the registered one' },
    { name: 'naming', label: 'Naming check only', script: 'check-schema-conventions.mjs', args: ['--only', 'naming'], aliasOf: 'schema-conventions', reason: 'alias of gate schema-conventions (runs only the naming check, `--only naming`); the combined row is the registered one' },
    { name: 'global-tables', label: 'Global-table exceptions check only', script: 'check-schema-conventions.mjs', args: ['--only', 'global-tables'], aliasOf: 'schema-conventions', reason: 'alias of gate schema-conventions (runs only the global-tables check, `--only global-tables`); the combined row is the registered one' },
    { name: 'converter-capability', label: 'Converter-capability check only', script: 'check-converters.mjs', args: ['--only', 'converter-capability'], aliasOf: 'converters', reason: 'alias of gate converters (runs only the converter-capability check, `--only converter-capability`); the combined row is the registered one' },
    { name: 'converter-literals', label: 'Converter-literals check only', script: 'check-converters.mjs', args: ['--only', 'converter-literals'], aliasOf: 'converters', reason: 'alias of gate converters (runs only the converter-literals check, `--only converter-literals`); the combined row is the registered one' },
    { name: 'unit-isolation', label: 'Unit-isolation check only', script: 'check-test-isolation.mjs', args: ['--only', 'unit-isolation'], aliasOf: 'test-isolation', reason: 'alias of gate test-isolation (runs only the unit-isolation check, `--only unit-isolation`); the combined row is the registered one' },
    { name: 'web-isolation', label: 'Web-isolation check only', script: 'check-test-isolation.mjs', args: ['--only', 'web-isolation'], aliasOf: 'test-isolation', reason: 'alias of gate test-isolation (runs only the web-isolation check, `--only web-isolation`); the combined row is the registered one' },
    { name: 'verification-copy', label: 'Verification-copy check only', script: 'check-copy-policy.mjs', args: ['--only', 'verification-copy'], aliasOf: 'copy-policy', reason: 'alias of gate copy-policy (runs only the verification-copy check, `--only verification-copy`); the combined row is the registered one' },
    { name: 'endorsement-copy', label: 'Endorsement-copy check only', script: 'check-copy-policy.mjs', args: ['--only', 'endorsement-copy'], aliasOf: 'copy-policy', reason: 'alias of gate copy-policy (runs only the endorsement-copy check, `--only endorsement-copy`); the combined row is the registered one' },
    { name: 'reviewed-trailer', label: 'Reviewed-trailer check', script: 'check-reviewed-trailer.mjs', reason: 'the commit-msg hook entry point: .githooks/commit-msg runs it by path on every commit message, so it is not a rung gate; the gate name exists for running it by hand (for example --report-only over a range)' },
    { name: 'fix', label: 'ESLint with --fix', bin: 'eslint', args: ['.', '--fix', '--cache'], reason: 'eslint --fix; a mutation, not a check' },
    { name: 'eslint', label: 'ESLint', bin: 'eslint', args: ['.', '--cache', '--cache-strategy', 'content'], env: { NODE_OPTIONS: '--max-old-space-size=12288' }, reason: 'eslint keeps its own process — it needs the type-aware program and a 12 GB heap, which is not something to import into a shared runner' },
    { name: 'advisories', label: 'Dependency advisories', script: 'check-advisories.mjs', args: ['--level=high'], reason: 'queries the network (npm audit), so it cannot run at a rung that must work offline' },
    { name: 'package-tarball', label: 'Package tarball scan', script: 'check-package-tarball.mjs', reason: 'packs @inspectorhub/field-ui and scans the tarball, so it needs the built dist; it runs in publish-field-ui.yml right before npm publish, the one moment the contents are final, and by hand when preparing a release' },
];

/**
 * npm scripts that are deliberately NOT gates, each with the reason. The
 * manual gates above are keyed by gate name; the verify:* scripts keep their
 * own npm names because they are operator checks over material outside this
 * repository, not conformance gates over it.
 */
export const UNREGISTERED = new Map([
    ...MANUAL_GATES.map((g) => [g.name, g.reason]),
    ['verify:data-package', 'manual offline check of an exported data package directory passed as an argument; there is no package in this repository for a rung to verify, so it runs by hand before relying on an export'],
    ['verify:real-corpus', 'reads real vendor exports that are NOT in this repository and must never be. A release-time manual rung run by somebody holding the private corpus: CI here runs on a public repository and cannot hold credentials for private material. Listed rather than omitted so that its absence from every rung is a recorded decision instead of an oversight'],
    ['verify:statutory-render', 'renders a statutory field map onto the AUTHORITY\'S own published PDF, which is that agency\'s document and is not in this repository. Same rung and same reason as verify:real-corpus above: a release-time manual check run by whoever holds the forms, driven by STATUTORY_PDF_DIR, which no CI job here can be given. It is what nothing else in the subsystem can do — every other check is satisfiable by a map and a test that agree with each other about a form neither has opened'],
]);
