// retention-manifest gate helpers — ledger vocabulary, manifest parsers and
// schema collection. Extracted verbatim from ../check-retention-manifest.mjs
// (this file sits on the size ratchet). Behavior-preserving: bodies are
// byte-identical moves, apart from `collectSchemaTables` wrapping the
// top-level collection loop (same reads, same sets). `arrayBody` deliberately
// stays in ../check-retention-manifest.mjs: tests/unit/tooling/
// manifest-gate-parsing.spec.ts pins its exact source text there.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * A table whose NAME says it is a ledger.
 *
 * `_events$` also matches `inspection_events`, which is not a log — that is
 * fine and slightly useful: it is in the manifest's out-of-scope list with the
 * reason, so the one table the issue got wrong is the one table the gate keeps
 * saying out loud.
 */
// Widened 2026-08-13, after every table the widening newly demands was already
// registered — so it costs nothing today and starts earning on the next one.
//
// The four original patterns covered nine tables. Sixteen of ninety-five had a
// decision, which means the other seven that DID were volunteered by whoever
// wrote them; the gate was not what got them there. `tenant_destruction_records`
// is the proof: a compliance ledger that grows per purge, named `_records`,
// invisible to this line, and it went a year with no retention decision while
// this gate reported green. `ai_call_provenance` and `ai_content_reviews` were
// in the same position.
//
// `_versions?$` is the one to be careful with — it also catches reference
// tables whose rows are CITED by longer-lived evidence. Those still need a
// decision; the decision is usually a window plus a "not still cited" predicate
// rather than an exemption, and having the gate ask is the point.
export const LEDGER_NAME = /_log(s)?$|^processed_|^parked_|_events$|_records?$|_history$|_versions?$|_provenance$|_reviews?$/;

/**
 * Ledgers whose names do not say so. Each line is a claim that this table
 * accumulates one row per event on the platform-operational surface, so the
 * storage-limitation question applies to it and somebody has to answer.
 *
 * Keep this list short and keep the reason in the manifest, not here.
 */
export const EXPLICIT_LEDGER_TABLES = [
    // Replay store: one row per (tenant, idempotency key), holding the verbatim
    // success response of the call it replays.
    "idempotency_keys",
    // Notice headers: one row per recipient per notice.
    "notifications",
    // QuickBooks sync failures: one row per (entity, error code).
    "qbo_sync_errors",
    // Provider delivery states: one row per outbound message.
    "sms_delivery_status",
    // Settings "Test connection" history: one row per probe.
    "integration_test_results",
    // The portal user-sync outbox: one row per published CloudEvent.
    "sync_outbox",
];

// See check-erasure-manifest.mjs — `erase_in_place` replaced `anonymize`.
// Source has one vocabulary; the wire keeps both.
export const VALID_ACTIONS = new Set(["delete", "erase_in_place"]);

/**
 * How a rule obeys the legal-hold invariant.
 *
 * `not_applicable` is the only value that needs an argument attached, and that
 * asymmetry is deliberate: it is the only one that opts a table OUT of
 * preservation, so it is the only one a reviewer has to be able to disagree
 * with. The other two describe a mechanism that either exists in the executor
 * or is enforced by the driver, and the behavioural spec proves both.
 */
export const VALID_LEGAL_HOLD = new Set(["tenant_scoped", "suspend_all", "not_applicable"]);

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
 * Pull `key: 'value'` string-literal pairs out of one object literal, ignoring
 * anything inside a NESTED literal so a rule's `window: { unit: 'days' }` does
 * not overwrite a top-level key of the same name.
 */
export function parseEntry(literal) {
    const inner = literal.replace(/\{[^{}]*\}/g, (m, offset) => (offset === 0 ? m : " "));
    const entry = {};
    const re = /(\w+)\s*:\s*'((?:[^'\\]|\\.)*)'/g;
    let m;
    while ((m = re.exec(inner)) !== null) entry[m[1]] = m[2];
    // The window's unit lives one level down; read it separately.
    const unit = /window\s*:\s*\{[^{}]*unit\s*:\s*'(\w+)'/.exec(literal);
    if (unit) entry.__windowUnit = unit[1];
    return entry;
}

function* schemaFiles(dir) {
    for (const entry of readdirSync(dir)) {
        const p = join(dir, entry);
        if (statSync(p).isDirectory()) yield* schemaFiles(p);
        else if (/\.ts$/.test(entry)) yield p;
    }
}

/** Collect every `sqliteTable` name in `dir`, plus the subset that carries a `tenant_id` column. */
export function collectSchemaTables(dir) {
    const schemaTables = new Set();
    /**
     * Tables that actually carry a `tenant_id` column.
     *
     * Read from the schema rather than trusted from the manifest, because the whole
     * point of the `legalHold` field is to be checkable. A rule that CLAIMS
     * `tenant_scoped` on a table with no tenant column would compile, pass every
     * type check, and quietly delete under a hold; a rule that claims
     * `suspend_all` on a table that HAS one is over-preserving for no reason and
     * would never be noticed, because over-preservation looks like nothing.
     *
     * The table's body is taken as the text up to the next `sqliteTable(`, and the
     * column is matched as the literal declaration `text('tenant_id')` rather than
     * as the bare string — a comment or an index that merely mentions the name must
     * not be able to answer this question.
     */
    const tenantScopedSchemaTables = new Set();
    const tableRe = /sqliteTable\(\s*'([^']+)'/g;
    for (const file of schemaFiles(dir)) {
        const text = readFileSync(file, "utf8");
        let m;
        const hits = [];
        while ((m = tableRe.exec(text)) !== null) hits.push({ name: m[1], at: m.index });
        hits.forEach((hit, i) => {
            schemaTables.add(hit.name);
            const body = text.slice(hit.at, i + 1 < hits.length ? hits[i + 1].at : text.length);
            if (/text\('tenant_id'\)/.test(body)) tenantScopedSchemaTables.add(hit.name);
        });
    }
    return { schemaTables, tenantScopedSchemaTables };
}
