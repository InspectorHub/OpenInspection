#!/usr/bin/env node
/**
 * Track I-a GDPR (spec §11) — erasure-manifest CI lint gate.
 *
 * Asserts the INTERNAL validity of the erasure manifest
 * (`server/lib/compliance/erasure-manifest.ts`) and HARD-FAILS when a PII
 * column appears anywhere in the Drizzle schema without either a covering
 * manifest rule or an explicit ERASURE_OUT_OF_SCOPE entry.
 *
 * ⚠️ READ `docs/compliance/erasure-heuristic-limits.md` BEFORE TRUSTING A GREEN
 * RUN. "PII column" here means a column matching PII_HEURISTIC below, and that
 * pattern is a list of shapes someone thought of — every column it was not told
 * about is invisible to this gate and reads as correct. The document names what
 * is structurally out of reach (free prose, addresses, anything whose
 * sensitivity is contextual rather than lexical) and carries a worked example
 * that is currently open. A limits document nobody finds next to the gate is
 * exactly the failure mode it describes, which is why this pointer is here.
 *
 * This guard is COMPLEMENTARY to:
 *   - tests/unit/privacy/erasure-manifest-coverage.spec.ts (manifest <->
 *     orchestrator binding drift) — that proves every rule is realized by the
 *     executor.
 *   - This lint proves every rule is well-formed AND that NO schema table
 *     grows an un-cataloged PII column unnoticed.
 *
 * History note (portal #88 / roadmap §7.5 item 2): this check originally
 * scanned only the manifest's OWN tables and exited 0 on findings — a probe
 * that looked conclusive while covering less than the thing it probed. Client
 * PII sat unlisted in invoices, concierge_confirm_tokens,
 * inspection_access_tokens, email_suppressions and inspections for months and
 * the gate could not see any of it. Every column is now in-manifest or
 * declared out of scope WITH a reason; silence is no longer evidence.
 *
 * Approach (robustness over cleverness): the manifest is TypeScript, so instead
 * of transpiling we parse the rule object literals out of the source text. Each
 * rule is a single-line `{ ... }` entry inside the `ERASURE_MANIFEST` array; we
 * extract the `key: 'value'` pairs with a tolerant regex. The set of fields the
 * manifest uses is small and stable, and the structural assertions don't depend
 * on formatting beyond "one rule per object literal".
 *
 * HARD failures (exit 1):
 *   - any rule missing a non-empty table / column / category / action
 *   - any action not in {delete,null,hash,retain,anonymize}
 *   - any anonymize/retain rule missing a legalBasis
 *   - any ERASURE_OUT_OF_SCOPE entry missing a non-empty reason
 *   - a PII-heuristic column found in ANY schema table that is neither covered
 *     by a manifest rule nor declared in ERASURE_OUT_OF_SCOPE
 *
 * WARNINGS (exit 0, console.warn):
 *   - a pending rule whose enforcementDeadline falls within LEAD_TIME_DAYS.
 *     The hard failure above only ever arrives the day AFTER the date, on
 *     whoever happens to be committing; this is the notice that lets somebody
 *     schedule the work instead of being interrupted by it. It must never
 *     become a failure — see LEAD_TIME_DAYS.
 *
 * EVERY run, green or red, prints how many rules are pending enforcement and
 * when the nearest one is due. A verdict with no numbers behind it cannot be
 * checked on the day it is green, and green is every day but one.
 *
 * The heuristic deliberately includes `recipient` (automation_logs.recipient
 * holds emails and E.164 numbers — renamed from recipient_email, which is how
 * it escaped the original pattern) and bare `ip`.
 *
 * `address` was added only AFTER the address family was ruled on, and the order
 * was the point. Widening the pattern first would have turned the gate red on
 * twelve columns at once and made twelve out-of-scope entries the cheapest way
 * back to green — converting an open question into a recorded decision nobody
 * would revisit. `docs/compliance/erasure-heuristic-limits.md` says the same
 * thing at more length, and names what this gate still cannot see: read it
 * before treating a green run as coverage. Whatever the next widening is, rule
 * on the columns first, then widen.
 */
import { readFileSync, readdirSync } from "node:fs";
import {
  arrayBody,
  parseRule,
  objectLiterals,
  PENDING_ENFORCEMENT,
  scanSchemaForUncoveredPii,
  printReport,
} from "./check-erasure-manifest-lib.mjs";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");

/**
 * Fixture overrides (OI #75):
 *   node scripts/check-erasure-manifest.mjs --manifest <p> --out-of-scope <p> --schema-dir <p>
 *
 * They exist so this gate can be proven RED against a probe under
 * `scripts/fixtures/erasure-gate-probe/` rather than by breaking the tracked
 * catalogue and reverting it — a probe that mutates tracked source is one
 * interrupted run from being committed.
 */
const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = argv.indexOf(name);
  return i === -1 ? fallback : join(ROOT, argv[i + 1] ?? "");
};
/** True only when checking the tracked catalogue — see PENDING_ENFORCEMENT below. */
const REAL_MANIFEST = argv.indexOf("--manifest") === -1;

// The manifest and its out-of-scope register are two files and one document:
// a column is covered by a rule in the first or excused by an entry in the
// second, and neither array means anything without the other. They are read as
// one concatenated source so `arrayBody` finds whichever it is asked for, and
// so splitting the register out for line-count reasons could not quietly halve
// what this gate sees. A missing file throws here rather than parsing as empty.
const MANIFEST = flag("--manifest", join(ROOT, "server", "lib", "compliance", "erasure-manifest.ts"));
const OUT_OF_SCOPE = flag(
  "--out-of-scope",
  join(ROOT, "server", "lib", "compliance", "erasure-out-of-scope.ts"),
);
const SCHEMA_DIR = flag("--schema-dir", join(ROOT, "server", "lib", "db", "schema"));

// `erase_in_place` replaced `anonymize` on 2026-08-17: the old label invited a
// future reader to conclude we had produced legally deidentified data, which
// erasing a value in place does not. The old value is NOT accepted here — this
// gate reads the manifest, which is source, and source has one vocabulary. The WIRE and the
// persisted `decisions_json` still accept both, deliberately; see
// server/lib/validations/admin/compliance.ts for why.
const VALID_ACTIONS = new Set(["delete", "null", "hash", "retain", "erase_in_place"]);
const REQUIRES_BASIS = new Set(["erase_in_place", "retain"]);
const VALID_ENFORCEMENT = new Set(["enforced", "pending"]);


/**
 * How far ahead of an enforcement deadline this gate starts saying so.
 *
 * The past-due failure below is correct and, on its own, useless as notice: it
 * fires the morning AFTER the date, on whoever happens to be committing, and
 * every run before that one is indistinguishable from a run with no deadline at
 * all. What the date was chosen to buy is review time, and review time that
 * begins when the build breaks is not review time — it is an interruption, and
 * the cheapest way out of an interruption is to move the date.
 *
 * 90 days is ONE QUARTER, chosen against the manifest's own justification for
 * the deadline it carries: "two quarters covers that work with review". Half of
 * the budgeted work still remaining is the last honest moment to start —
 * earlier and the warning is background noise on a rule nobody can act on yet,
 * later and there is no longer room for the schema change, the migration and
 * the review the deadline was sized for. It is deliberately NOT derived from
 * how long the work takes; that is not knowable here, which is exactly why the
 * deadline itself came from review discipline rather than from a computation.
 *
 * This is a WARNING and must stay one. A lead time that fails the build is just
 * an earlier deadline wearing a softer word.
 */
const LEAD_TIME_DAYS = 90;

/**
 * One clock reading for the whole run. Past-due, days-remaining and the report
 * line are three statements about the same instant, and a run that straddled
 * midnight while making them could report the same deadline as both passed and
 * due tomorrow.
 */
const NOW = Date.now();
const MS_PER_DAY = 86_400_000;

const errors = [];
/**
 * Findings that must be SEEN without failing the run. They live in their own
 * array on purpose: pushing to `errors` is one character away, and would turn
 * every lead time into the deadline it exists to precede.
 */
const warnings = [];
/**
 * Every well-formed pending rule, so the report can print how many are
 * outstanding and which one is due first — on every run, not only red ones.
 */
const pendingDeadlines = [];

const src = `${readFileSync(MANIFEST, "utf8")}\n${readFileSync(OUT_OF_SCOPE, "utf8")}`;


const manifestBody = arrayBody(src, "ERASURE_MANIFEST");
if (manifestBody === null) {
  console.error("erasure-manifest lint: could not locate ERASURE_MANIFEST array.");
  process.exit(1);
}

/**
 * Rules the manifest SPREADS in from a sibling module.
 *
 * The manifest is at its large-file cap, so parts of it live in other files and
 * are spread back into the array at the position they occupied. This gate reads
 * source text, so a spread it cannot follow means it parses fewer rules than
 * exist — and goes on printing OK, which is a silent halving of an
 * accountability check. That is not hypothetical: moving two blocks out took
 * this gate from 58 rules to 55 with no change in its verdict.
 *
 * So the spreads are RESOLVED rather than listed. Every sibling module in the
 * compliance directory is read, each `...NAME` inside the manifest body is
 * looked up in it, and a name that resolves to nothing is a HARD FAILURE. A
 * future split therefore cannot blind this gate either, and it does not need to
 * remember to edit a list here.
 */
const PART_DIR = join(ROOT, "server", "lib", "compliance");
let partSource = "";
if (REAL_MANIFEST) {
  for (const name of readdirSync(PART_DIR)) {
    if (!name.endsWith(".ts")) continue;
    partSource += `
${readFileSync(join(PART_DIR, name), "utf8")}`;
  }
}
const spreadNames = [...manifestBody.matchAll(/\.\.\.([A-Za-z_$][A-Za-z0-9_$]*)/g)].map((m) => m[1]);
const partCounts = [];
const spreadLiterals = [];
for (const name of spreadNames) {
  const body = arrayBody(partSource, name);
  if (body === null) {
    console.error(
      `erasure-manifest lint: ERASURE_MANIFEST spreads '${name}', and no array of that name ` +
      `was found in server/lib/compliance/. Every rule this gate cannot see reads as a rule ` +
      `that does not exist, and the verdict would still say OK. Declare the part as ` +
      `\`export const ${name}\` in that directory, or inline the rules.`,
    );
    process.exit(1);
  }
  const literals = objectLiterals(body);
  if (literals.length === 0) {
    console.error(
      `erasure-manifest lint: spread part '${name}' parsed ZERO rules. An empty part and a ` +
      `part this parser cannot read produce the same result, so the empty one fails too.`,
    );
    process.exit(1);
  }
  partCounts.push(`${name}: ${literals.length}`);
  spreadLiterals.push(...literals);
}

const rules = [...objectLiterals(manifestBody), ...spreadLiterals].map(parseRule);

if (rules.length === 0) {
  console.error("erasure-manifest lint: parsed ZERO rules — parser drift or empty manifest.");
  process.exit(1);
}

// ── Structural validity ──────────────────────────────────────────────────────
rules.forEach((rule, i) => {
  const label = `rule #${i + 1} (${rule.table ?? "?"}.${rule.column ?? "?"})`;
  for (const field of ["table", "column", "category", "action"]) {
    if (!rule[field] || rule[field].trim() === "") {
      errors.push(`${label}: missing/empty '${field}'.`);
    }
  }
  if (rule.action && !VALID_ACTIONS.has(rule.action)) {
    errors.push(`${label}: invalid action '${rule.action}' (allowed: ${[...VALID_ACTIONS].join(", ")}).`);
  }
  if (rule.action && REQUIRES_BASIS.has(rule.action) && !rule.legalBasis) {
    errors.push(`${label}: action '${rule.action}' requires a 'legalBasis' (Art. 17(3) exemption).`);
  }
});

// ── Enforcement of bounded retention ─────────────────────────────────────────
// A `retain` rule that names a period is a promise the data goes away when the
// period elapses. Nothing in this repo can prove a sweep actually runs, so what
// is checked instead is that somebody SAID which it is, and that "not yet" is
// bounded by a list and a date rather than by nobody looking.
const seenPending = new Set();
rules.forEach((rule, i) => {
  const key = `${rule.table}.${rule.column}`;
  const label = `rule #${i + 1} (${key})`;

  if (rule.enforcementStatus && !VALID_ENFORCEMENT.has(rule.enforcementStatus)) {
    errors.push(
      `${label}: invalid enforcementStatus '${rule.enforcementStatus}' (allowed: ${[...VALID_ENFORCEMENT].join(", ")}).`,
    );
    return;
  }

  // The default is REFUSAL, not "enforced". A new bounded retain has to declare
  // what expires it; that is the whole point of this block.
  if (rule.action === "retain" && rule.retention && !rule.enforcementStatus) {
    errors.push(
      `${label}: 'retain' with retention '${rule.retention}' must declare enforcementStatus ` +
        `('enforced' if a sweep expires it, 'pending' if that is not built yet). A bounded ` +
        `retain nothing enforces is an unbounded retain.`,
    );
  }

  if (rule.enforcementStatus !== "pending") return;
  seenPending.add(key);

  if (!PENDING_ENFORCEMENT.has(key)) {
    errors.push(
      `${label}: NEW unenforced retain rule. '${key}' is marked pending but is not in ` +
        `PENDING_ENFORCEMENT in this script. Existing remediation may be in flight; adding ` +
        `another one is a reviewed decision, so put it on that list in the same change or ` +
        `build the enforcement instead.`,
    );
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(rule.enforcementDeadline ?? "")) {
    errors.push(
      `${label}: pending rules require an 'enforcementDeadline' as YYYY-MM-DD. Without a date, ` +
        `'pending' becomes permanent.`,
    );
    return;
  }
  // Deadline in the past → FAIL. A deadline that cannot act is not a deadline;
  // this is the same "expiry acts" principle the rule itself is about, applied
  // to our own promise about it. Moving the date is allowed and visible.
  const due = Date.parse(`${rule.enforcementDeadline}T23:59:59Z`);
  if (Number.isNaN(due)) {
    errors.push(`${label}: enforcementDeadline '${rule.enforcementDeadline}' is not a real date.`);
    return;
  }
  // Whole days still on the clock. The deadline is the END of its day, so
  // `floor` answers "how many full days are left to work in": on the deadline
  // itself that is 0, and the day after it goes negative — the same boundary
  // the failure below uses, rather than a second one drawn near it.
  const daysLeft = Math.floor((due - NOW) / MS_PER_DAY);
  pendingDeadlines.push({ key, deadline: rule.enforcementDeadline, daysLeft });

  if (daysLeft < 0) {
    errors.push(
      `${label}: enforcement deadline ${rule.enforcementDeadline} has PASSED and the retention ` +
        `is still not enforced. Build it, or move the date deliberately and say why — an ` +
        `expired "pending" is the unbounded retain this check exists to prevent.`,
    );
  } else if (daysLeft <= LEAD_TIME_DAYS) {
    warnings.push(
      `${key}: enforcement deadline ${rule.enforcementDeadline} is ${daysLeft} day(s) away and ` +
        `nothing expires this column yet. Build the enforcement now, or move the date ` +
        `deliberately and say why — on ${rule.enforcementDeadline} this stops being a warning ` +
        `and starts failing the build.`,
    );
  }
});

// The list must not outlive the rules it names, or it quietly becomes a blanket
// permit for whatever lands on it next. This direction is a claim about the
// TRACKED catalogue specifically, so it is skipped when `--manifest` points the
// gate at a probe — a fixture manifest naturally names none of these rules, and
// firing ten errors on every fixture run would make the fixture useless. The
// real-tree run is where it bites, and the spec asserts that run is green.
if (REAL_MANIFEST) for (const key of PENDING_ENFORCEMENT) {
  if (!seenPending.has(key)) {
    errors.push(
      `PENDING_ENFORCEMENT lists '${key}', but no manifest rule is marked pending for it. ` +
        `If the enforcement shipped, delete the line; if the rule moved, update it.`,
    );
  }
}

// ── Out-of-scope set (table.column the manifest deliberately skips) ───────────
// Every entry MUST carry a reason — an out-of-scope declaration without one is
// indistinguishable from a shrug, and the reason is what a DSAR audit reads.
const outBody = arrayBody(src, "ERASURE_OUT_OF_SCOPE");
if (outBody === null) {
  console.error("erasure-manifest lint: could not locate ERASURE_OUT_OF_SCOPE array (must be exported).");
  process.exit(1);
}
const outEntries = objectLiterals(outBody).map(parseRule);
outEntries.forEach((e, i) => {
  if (!e.reason || e.reason.trim() === "") {
    errors.push(`ERASURE_OUT_OF_SCOPE #${i + 1} (${e.table ?? "?"}.${e.column ?? "?"}): missing/empty 'reason'.`);
  }
});
const outOfScope = new Set(outEntries.map((r) => `${r.table}.${r.column}`));

// The (table.column) pairs the manifest covers.
const coveredCols = new Set(rules.map((r) => `${r.table}.${r.column}`));

// ── Heuristic schema coverage — HARD, whole schema ───────────────────────────
// (scan lives in ./check-erasure-manifest-lib.mjs so this file stays under the
// large-file ceiling; it reads every schema table, not just the manifest's own.)
errors.push(...scanSchemaForUncoveredPii({ schemaDir: SCHEMA_DIR, coveredCols, outOfScope }));

// ── Report ───────────────────────────────────────────────────────────────────
// (printing lives in ./check-erasure-manifest-lib.mjs; it prints the pending
// count and nearest deadline on every run, pass or fail.)
if (printReport({
  errors,
  warnings,
  pendingDeadlines,
  rulesCount: rules.length,
  outOfScopeCount: outOfScope.size,
  partCounts,
  inlineCount: objectLiterals(manifestBody).length,
  leadTimeDays: LEAD_TIME_DAYS,
})) {
  process.exit(1);
}
