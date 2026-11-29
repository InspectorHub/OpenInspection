/**
 * Shared helpers for the erasure-manifest lint gate.
 *
 * Extracted from ./check-erasure-manifest.mjs so both files stay under the
 * large-file ceiling: the manifest parser, the pending-enforcement allow
 * list, the whole-schema PII scan, and the report printer live here; the
 * sequential checks and the exit code stay in that file.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * The ONLY rules allowed to say `enforcementStatus: 'pending'`.
 *
 * A `retain` rule that promises a bounded `retention` and has nothing to expire
 * it is not a bounded retain — it is a permanent one that reads as temporary,
 * which is the blanket exclusion this manifest exists to avoid. Existing
 * remediation is allowed to be in flight; ADDING another one is not a thing a
 * developer should be able to do by typing a keyword. Landing here is a diff
 * somebody has to approve.
 *
 * The check runs BOTH ways: a pending rule missing from this list fails, and a
 * list entry with no matching pending rule also fails. The second direction is
 * what stops the list decaying into a blanket permit after the rules it named
 * are gone.
 *
 * To remove an entry: build the enforcement, flip the rule to
 * `enforcementStatus: 'enforced'`, delete the line here.
 */
export const PENDING_ENFORCEMENT = new Set([
  // The property address family. Retained under Art. 17(3)(e) for the tenant's
  // record window; `retention-sweep.ts` does not reach `inspections` yet, so
  // nothing expires them. See the NOT YET ENFORCED block in the manifest for
  // the two blockers and why the deadline is where it is.
  "inspections.property_address",
  "inspections.address_place_id",
  "inspections.address_street",
  "inspections.address_city",
  "inspections.address_state",
  "inspections.address_zip",
  "inspections.address_county",
  "inspections.address_lat",
  "inspections.address_lng",
  "inspection_requests.property_address",
]);

const PII_HEURISTIC = /(email|phone|ip_address|user_agent|signature|client_name|full_name|recipient|address)/;
const isPiiColumn = (col) => PII_HEURISTIC.test(col) || col === "ip";

/**
 * Extract the body of a top-level `export const NAME = [ ... ];` array.
 *
 * The declaration is matched LINE-ANCHORED and with a trailing negative
 * lookahead rather than by `indexOf`. Both were live holes here, each found by
 * breaking this manifest and watching this gate give the wrong answer:
 *
 *  - Without the lookahead, `indexOf('export const ERASURE_MANIFEST')` also
 *    matches `ERASURE_MANIFEST_V2`. Renaming the catalogue out from under every
 *    consumer left this gate parsing the renamed copy and printing "OK (56
 *    rules, 113 out-of-scope)" — the coarsest sabotage there is, as health.
 *  - Without the `^` anchor the match lands inside PROSE. A doc comment that
 *    quotes the declaration it describes (`export const ERASURE_MANIFEST:
 *    ErasureRule[] = []`) was enough to make the gate parse from mid-sentence
 *    and report ZERO rules while all 56 sat intact below it — a different wrong
 *    answer, and a more confusing one, because it accuses the manifest of being
 *    empty rather than the parser of being lost. Top-level exports start at
 *    column 0; a mention of one does not.
 *
 * Kept deliberately identical to `check-non-translatable.mjs` and
 * `check-retention-manifest.mjs` — one shape, and a fix in one has to land in
 * all three. Asserted by `tests/unit/tooling/manifest-gate-parsing.spec.ts`.
 */
export function arrayBody(text, name) {
  const decl = text.search(new RegExp(`^export const ${name}(?![A-Za-z0-9_$])`, "m"));
  if (decl === -1) return null;
  // Skip past the `=` so a type annotation like `: ErasureRule[]` (whose `[]`
  // would otherwise be mistaken for the array) is not matched.
  const eq = text.indexOf("=", decl);
  if (eq === -1) return null;
  const open = text.indexOf("[", eq);
  if (open === -1) return null;
  // Balanced-bracket scan from the opening `[`.
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (ch === "[") depth++;
    else if (ch === "]") {
      depth--;
      if (depth === 0) return text.slice(open + 1, i);
    }
  }
  return null;
}

/** Pull `key: 'value'` string-literal pairs from one `{ ... }` object literal. */
export function parseRule(literal) {
  const rule = {};
  const re = /(\w+)\s*:\s*'([^']*)'/g;
  let m;
  while ((m = re.exec(literal)) !== null) {
    rule[m[1]] = m[2];
  }
  return rule;
}

/** Split an array body into its top-level `{ ... }` object literals. */
export function objectLiterals(body) {
  const out = [];
  let depth = 0;
  let buf = "";
  for (const ch of body) {
    if (ch === "{") {
      depth++;
      buf += ch;
    } else if (ch === "}") {
      depth--;
      buf += ch;
      if (depth === 0) {
        out.push(buf);
        buf = "";
      }
    } else if (depth > 0) {
      buf += ch;
    }
  }
  return out;
}

/**
 * Scan every Drizzle schema table for PII-heuristic columns with neither a
 * manifest rule nor an ERASURE_OUT_OF_SCOPE entry. Returns the errors found.
 */
export function scanSchemaForUncoveredPii({ schemaDir, coveredCols, outOfScope }) {
    const errors = [];
    function* schemaFiles(dir) {
      for (const entry of readdirSync(dir)) {
        const p = join(dir, entry);
        if (statSync(p).isDirectory()) yield* schemaFiles(p);
        else if (/\.ts$/.test(entry)) yield p;
      }
    }

    const tableRe = /sqliteTable\(\s*'([^']+)'\s*,\s*\{/g;
    for (const file of schemaFiles(schemaDir)) {
      const text = readFileSync(file, "utf8");
      let tm;
      while ((tm = tableRe.exec(text)) !== null) {
        const tableName = tm[1];
        // Slice the table body by balanced braces from the matched `{`.
        const open = text.indexOf("{", tm.index);
        let depth = 0;
        let end = open;
        for (let i = open; i < text.length; i++) {
          if (text[i] === "{") depth++;
          else if (text[i] === "}") {
            depth--;
            if (depth === 0) {
              end = i;
              break;
            }
          }
        }
        const body = text.slice(open, end);
        const colRe = /\b(?:text|integer|real|blob)\(\s*'([^']+)'/g;
        let cm;
        while ((cm = colRe.exec(body)) !== null) {
          const col = cm[1];
          if (!isPiiColumn(col)) continue;
          const key = `${tableName}.${col}`;
          if (coveredCols.has(key)) continue;
          if (outOfScope.has(key)) continue;
          errors.push(`${key} matches the PII heuristic but has no manifest rule and is not in ERASURE_OUT_OF_SCOPE.`);
        }
      }
    }
    return errors;
}

/**
 * Print the run's verdict (errors, approaching deadlines, pending count) on
 * every run, pass or fail. Returns true when the run failed.
 */
export function printReport({ errors, warnings, pendingDeadlines, rulesCount, outOfScopeCount, partCounts, inlineCount, leadTimeDays }) {
    const nearest = pendingDeadlines.reduce(
      (best, d) => (best === null || d.daysLeft < best.daysLeft ? d : best),
      null,
    );
    const pendingLine = nearest === null
      ? "  0 pending enforcement (no rule in this manifest is waiting on a dated remediation)."
      : `  ${pendingDeadlines.length} pending enforcement (nearest deadline ${nearest.deadline}, ` +
        `${nearest.daysLeft} days).`;

    if (errors.length > 0) {
      console.error("\nErasure manifest lint FAILED:\n");
      for (const e of errors) console.error("  " + e);
      console.error(`\n${errors.length} error(s).`);
    }

    // After the error block, so a red run reads top-down as "what is broken, then
    // what is about to be". Each approaching deadline is NAMED rather than counted:
    // "3 deadlines approaching" tells a reader to go and find them, and the reason
    // this branch exists at all is that nobody was looking.
    if (warnings.length > 0) {
      console.warn(
        `\nErasure manifest lint — enforcement deadlines APPROACHING (within ${leadTimeDays} days):\n`,
      );
      for (const w of warnings) console.warn("  " + w);
      console.warn("");
    }

    if (errors.length > 0) {
      console.error(pendingLine);
      process.exit(1);
    }

    console.log(
      `erasure-manifest lint: OK (${rulesCount} rules, ${outOfScopeCount} out-of-scope declarations).`,
    );
    // Where the rules came from, on every run. The manifest is split across files
    // and the number that matters is the TOTAL — printing the parts is what lets a
    // reader see that a part stopped contributing rather than infer it from a total
    // they were not comparing against anything.
    console.log(
      partCounts.length === 0
        ? `  all rules inline; no spread parts.`
        : `  ${inlineCount} inline + spread parts (${partCounts.join(", ")}).`,
    );
    console.log(pendingLine);
    return false;
}
