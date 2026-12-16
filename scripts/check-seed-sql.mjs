#!/usr/bin/env node
/**
 * Raw-SQL seeder conformance gate.
 *
 * The seeders under `tests/` and `scripts/` talk to D1 in raw SQL strings, so
 * nothing type-checks them. When a column is renamed or dropped they keep
 * compiling, keep linting, and keep passing both unit suites — they fail only
 * when a real database rejects the statement, which for `tests/seed-fixtures.ts`
 * means the e2e globalSetup on CI, several minutes and one push later.
 *
 * That is not hypothetical. Removing `tenants.name` left FOUR raw-SQL seeders
 * still writing it, and the compiler saw none of them:
 *
 *   tests/seed-fixtures.ts          three inserts — found by CI, after a push
 *   scripts/seed-test-user.mjs      would fail on next use
 *   scripts/seed-pca-demo.mjs       would fail on next use — it has since been
 *                                   retired, its data shape moved into
 *                                   tests/seed-fixtures.ts behind SEED_PCA=1
 *   scripts/lib/cloudflare-db.js    the CLI self-host setup path — and it was
 *                                   ALSO still writing `subdomain`, a column
 *                                   that had been gone far longer, so the first
 *                                   command a self-hoster ran had been failing
 *                                   with nobody upstream of them noticing
 *
 * The last one is the argument for this gate existing at pre-commit rather than
 * in CI: a seeder nothing runs automatically has no other rung that can ever
 * report it. It rots silently until a human hits it.
 *
 * Two rules, both aimed at that failure mode:
 *
 *   1. Every column named in a raw `INSERT INTO <t> (...)` or
 *      `UPDATE <t> SET col =` must exist on `<t>` in server/lib/db/schema.
 *      Unknown table -> skipped (D1 internals, portal-side tables).
 *   2. A file that writes a `timestamp_ms` column must not compute seconds
 *      (`Date.now() / 1000`). Drizzle stores milliseconds; seeding seconds is
 *      accepted silently by SQLite and renders as 1970.
 *
 * Escape hatch: `seed-lint-ok: <reason>` on the offending line.
 *
 * Ported from the portal repo, which grew it after `tenants.status` was dropped
 * out from under both of its seeders. Same defect, different column, one repo
 * later — which is the whole reason it is here now.
 *
 * console.* is intentional — this is a build script, not server code.
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { findSeedSqlViolations } from './lib/seed-sql-detect.mjs';

const ROOT = join(import.meta.dirname, '..');
const SCHEMA_DIR = join(ROOT, 'server/lib/db/schema');
const SCAN_DIRS = ['tests', 'scripts', 'server'];

/* ── Schema: physical table -> Set(physical columns), plus the ms-mode ones ── */

/**
 * The tail of a table, split out of its file for the file-size cap into a
 * plain columns object spread back into the table literal. Same entry as the
 * ANCHORS list in scripts/lib/platform-defaults-core.mjs, which carries it
 * for the same reason: a gate that reads only `sqliteTable(...)` literals
 * forgets every column the split moved, and then reports a real column as
 * missing. The gate follows the spread rather than forgetting the columns.
 */
const SPREAD_TABLES = [
    { file: join(SCHEMA_DIR, 'tenant', 'tenant-config-extra.ts'), table: 'tenant_configs', object: 'tenantConfigExtraColumns' },
];

/** Add every `text('col')` / `integer('col')` / … declaration in `body` to `cols` (and to `ms` when it is `timestamp_ms`). */
function addColumns(body, cols, ms) {
    // `text('slug')`, `integer('created_at', { mode: 'timestamp_ms' })`.
    // Index/constraint helpers use different function names and carry no
    // column-name literal here, so they cannot leak in.
    for (const m of body.matchAll(/\b(?:text|integer|real|blob|numeric)\(\s*'([a-z0-9_]+)'([^\n]*)/g)) {
        cols.add(m[1]);
        if (/mode:\s*'timestamp_ms'/.test(m[2])) ms.add(m[1]);
    }
}

/**
 * Body of `export const <objectName> = { ... }` in `source`, or null when
 * there is no such object. Brace-counted, skipping comments and string
 * literals so a brace in prose cannot end the body early — the same shape
 * `tableBody` in scripts/lib/platform-defaults-core.mjs reads for this
 * object, kept local so this gate does not depend on another gate's
 * internals. Template literals count as strings here, as there.
 */
function objectBody(source, objectName) {
    const at = source.search(new RegExp(`export const ${objectName}\\s*=\\s*\\{`));
    if (at < 0) return null;
    const open = source.indexOf('{', at);
    let depth = 0;
    for (let i = open; i < source.length; i++) {
        const c = source[i];
        if (c === '/' && source[i + 1] === '/') { while (i < source.length && source[i] !== '\n') i++; continue; }
        if (c === '/' && source[i + 1] === '*') {
            i += 2;
            while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i++;
            i++;
            continue;
        }
        if (c === "'" || c === '"' || c === '`') {
            const q = c;
            i++;
            while (i < source.length && source[i] !== q) { if (source[i] === '\\') i++; i++; }
            continue;
        }
        if (c === '{') depth++;
        else if (c === '}') {
            depth--;
            if (depth === 0) return source.slice(open + 1, i);
        }
    }
    return null;
}

/**
 * Parse `sqliteTable('name', { ... })` blocks textually. Importing the schema
 * would need a TS loader; every other gate in this repo reads source the same
 * way, and the shape being read here is stable and mechanical.
 *
 * Throws on a spread-table anchor it cannot resolve (missing file, missing
 * object, or a table the schema no longer declares): a gate that silently
 * skipped those columns would pass a seeder writing a column it cannot see,
 * which is the failure this gate exists to catch.
 */
function readSchema() {
    const tables = new Map();      // table -> Set(column)
    const msColumns = new Map();   // table -> Set(column) declared timestamp_ms

    for (const file of walk(SCHEMA_DIR, /\.ts$/)) {
        const src = readFileSync(file, 'utf8');
        // Split on table declarations; each chunk owns the column definitions
        // that follow it, up to the next declaration.
        const parts = src.split(/sqliteTable\(\s*'([a-z0-9_]+)'/);
        for (let i = 1; i < parts.length; i += 2) {
            const table = parts[i];
            const body = parts[i + 1] ?? '';
            const cols = tables.get(table) ?? new Set();
            const ms = msColumns.get(table) ?? new Set();
            addColumns(body, cols, ms);
            tables.set(table, cols);
            msColumns.set(table, ms);
        }
    }

    for (const a of SPREAD_TABLES) {
        let src;
        try {
            src = readFileSync(a.file, 'utf8');
        } catch {
            throw new Error(`spread anchor ${a.file} is not there — the schema moved and this gate did not notice.`);
        }
        const body = objectBody(src, a.object);
        if (body === null) {
            throw new Error(`spread object '${a.object}' not found in ${a.file} — that is a parse failure, not a table with no columns.`);
        }
        const cols = tables.get(a.table);
        if (!cols) {
            throw new Error(`spread anchor names table '${a.table}', which no sqliteTable declares — the table moved and this gate did not notice.`);
        }
        const ms = msColumns.get(a.table) ?? new Set();
        addColumns(body, cols, ms);
        msColumns.set(a.table, ms);
    }
    return { tables, msColumns };
}

function walk(dir, re, out = []) {
    let entries;
    try { entries = readdirSync(dir); } catch { return out; }
    for (const e of entries) {
        const p = join(dir, e);
        if (e === 'node_modules' || e.startsWith('.')) continue;
        if (statSync(p).isDirectory()) walk(p, re, out);
        else if (re.test(e)) out.push(p);
    }
    return out;
}

/* ── Self-test ──
 *
 * Runs on every invocation, as gate -- platform-defaults does: a gate whose own
 * parser is broken must say so rather than pass everything it cannot see.
 * The spread cases pin both directions — the object is found by name, and a
 * missing one returns null instead of an empty body the gate would trust.
 */
const SPREAD_COLUMNS = [
    'is_archive_revoking_access', 'legal_mode', 'custom_privacy_url', 'custom_terms_url',
    'privacy_body', 'terms_body', 'date_format', 'time_format', 'booking_conflict_policy',
    'cancellation_policy', 'cancellation_clause_agreement_id', 'cancellation_clause_version',
    'cancellation_clause_attested_at', 'deposit_policy', 'booking_routing_strategy',
    'booking_min_lead_hours', 'booking_same_day_cutoff_time', 'company_lat', 'company_lng',
    'company_geocoded_at', 'repair_quick_phrases', 'legal_name', 'invoice_seq',
    'report_pdf_retention_years', 'is_report_view_counting_enabled', 'offline_max_days',
    'is_new_inspectors_view_all',
];

function selfTest() {
    const checks = [];
    const t = (name, ok) => checks.push([name, ok]);

    const spreadSrc = [
        'export const tenantConfigExtraColumns = {',
        "    legalName: text('legal_name'),",
        "    invoiceSeq: integer('invoice_seq').notNull().default(1000),",
        '};',
    ].join('\n');
    const found = objectBody(spreadSrc, 'tenantConfigExtraColumns');
    t('a table tail split into a spread object is found by name',
        found !== null && found.includes("text('legal_name')"));
    t('a spread object that is not there returns null, not an empty body',
        objectBody('export const x = 1;', 'tenantConfigExtraColumns') === null);
    // A brace inside a comment must not end the body early.
    const braced = objectBody([
        'export const tenantConfigExtraColumns = {',
        '    // a { brace in prose',
        "    legalName: text('legal_name'),",
        '};',
    ].join('\n'), 'tenantConfigExtraColumns');
    t('a brace in a comment does not end the spread body early',
        braced !== null && braced.includes("text('legal_name')"));

    let schema = null;
    try {
        schema = readSchema();
    } catch {
        schema = null;
    }
    t('readSchema parses the real schema without throwing', schema !== null);
    const tenant = schema?.tables.get('tenant_configs');
    t('the spread tail resolves: legal_name is a tenant_configs column',
        tenant?.has('legal_name') === true);
    t('all 27 spread columns resolve as tenant_configs columns',
        SPREAD_COLUMNS.every((c) => tenant?.has(c)));
    const ms = schema?.msColumns.get('tenant_configs');
    t('spread timestamp_ms columns resolve as millisecond columns',
        ms?.has('cancellation_clause_attested_at') === true && ms?.has('company_geocoded_at') === true);
    t('a column that is not there is still absent',
        tenant?.has('definitely_not_a_column') === false);

    const failed = checks.filter(([, ok]) => !ok);
    for (const [name] of failed) console.error(`  WRONG: ${name}`);
    console.log(`  self-test: ${checks.length} checks, ${failed.length} wrong`);
    return failed.length === 0;
}

/* ── Runner ── */

const args = process.argv.slice(2);
if (args.includes('--self-test')) process.exit(selfTest() ? 0 : 1);
if (!selfTest()) {
    console.error('\n✘ Seed-SQL gate: its own self-test failed. Fix the gate before trusting it.');
    process.exit(1);
}

let schema;
try {
    schema = readSchema();
} catch (err) {
    console.error(`✘ Seed-SQL gate — ${err.message}`);
    process.exit(1);
}
// A gate that parsed nothing passes everything. Zero tables is a failure, not a
// skip — otherwise the day the schema directory moves is the day this stops
// checking anything and says so in green.
if (schema.tables.size === 0) {
    console.error('✘ Seed-SQL gate — parsed ZERO tables from server/lib/db/schema.');
    console.error('  The gate would pass vacuously, so this is a failure, not a skip.');
    process.exit(1);
}

const violations = [];
let scanned = 0;
let skipped = 0;
for (const dir of SCAN_DIRS) {
    for (const file of walk(join(ROOT, dir), /\.(mjs|js|ts)$/)) {
        const src = readFileSync(file, 'utf8');
        if (!/INSERT\s+(?:OR\s+\w+\s+)?INTO|UPDATE\s+\w+\s+SET/i.test(src)) { skipped++; continue; }
        scanned++;
        violations.push(...findSeedSqlViolations(src, relative(ROOT, file).replaceAll('\\', '/'), schema));
    }
}

/* ── Baseline ──
 *
 * Turning this gate on found 20 violations that predate it, almost all of them
 * in `scripts/seed-pca-demo.mjs`, which wrote a dozen columns that did not
 * exist — the demo seeder had been broken for a while and nothing said so.
 * They were frozen here rather than fixed in the same change that introduced
 * the gate, so that a NEW one fails immediately instead of waiting behind a
 * cleanup.
 *
 * Eighteen of them then went away at once, because that seeder was DELETED
 * rather than repaired: nothing invoked it, so no rung could ever report it
 * again, and renaming its columns would have left it uninvoked and free to rot
 * a second time. Its data shape now lives in `tests/seed-fixtures.ts` behind
 * `SEED_PCA=1`, which e2e globalSetup runs and this gate reads. That is the
 * shape of every fix here worth having: move the SQL somewhere watched, do not
 * annotate it where it is not.
 *
 * The count is printed on every run, including green ones: a frozen violation
 * that stops being visible is just a violation.
 */
const BASELINE_PATH = join(ROOT, 'scripts/seed-sql-baseline.json');
const updating = process.argv.includes('--update');

let baseline = [];
if (!updating) {
    try {
        baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'));
    } catch (err) {
        // Unreadable baseline = fail closed. "I could not find the list of known
        // problems" must never read the same as "there are no problems."
        console.error(`✘ Seed-SQL gate — cannot read ${relative(ROOT, BASELINE_PATH)}: ${err.message}`);
        console.error('  Failing closed: an unreadable baseline cannot be treated as an empty one.');
        process.exit(1);
    }
}

if (updating) {
    writeFileSync(BASELINE_PATH, `${JSON.stringify(violations.sort(), null, 4)}\n`, 'utf8');
    console.log(`Updated ${relative(ROOT, BASELINE_PATH)}: ${violations.length} baseline entries.`);
    process.exit(0);
}

const known = new Set(baseline);
const fresh = violations.filter(v => !known.has(v));
const stale = baseline.filter(v => !violations.includes(v));

if (fresh.length > 0) {
    console.error(`✘ Seed-SQL gate — ${fresh.length} NEW violation(s) (${known.size} baselined):`);
    for (const v of fresh) console.error(`  ✘ ${v}`);
    console.error('\n  Raw SQL is not type-checked. Fix the column, or annotate the line');
    console.error('  with `seed-lint-ok: <reason>` if the table genuinely is not ours.');
    console.error('  Deliberately accepting it instead: node scripts/check-seed-sql.mjs --update');
    process.exit(1);
}

// Both numbers, every run: a gate that only ever prints a verdict is one nobody
// can check on the day it goes quiet. The baselined count is part of that — it
// is the number that should be going DOWN.
console.log(
    `✅ Seed-SQL gate — ${scanned} raw-SQL file(s) checked against ${schema.tables.size} tables; ` +
    `0 new, ${known.size} baselined, ${skipped} file(s) carried no raw SQL.`,
);
if (stale.length > 0) {
    console.log(`   ${stale.length} baseline entr(y/ies) no longer reproduce — drop them with --update.`);
}
