// Shared parsing + predicate helpers for lint:platform-defaults.
// Split out of scripts/check-platform-defaults.mjs at the 400-line ceiling;
// the CLI driver and its self-test live there and in ./platform-defaults-selftest.mjs.
// Behavior-preserving move: no logic changed, only the module boundary.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const SCHEMA_DIR = join('server', 'lib', 'db', 'schema');
/**
 * The inputs with a real denominator. Everything else is out of scope.
 *
 * This is a LIST because the anchored set MOVED, not because breadth was wanted.
 * `tenant_configs` hit D1's 100-column ceiling and the AI subsystem was split out
 * into `tenant_ai_configs`; three classified defaults went with it.
 *
 * Anchoring on one table would have let the contract migration quietly evict
 * three reviewed decisions from this gate's scope: `is_ai_enabled`,
 * `ai_config_version` and `is_courtesy_translation_enabled` would each have read
 * as 'a column that no longer exists', and deleting their entries is what a green
 * run would then have asked for. A decision made quietly on a controller's behalf
 * is the one nobody can point at afterwards -- which is the whole reason this
 * register exists. Letting a table split do the forgetting is that same failure
 * with a migration in front of it.
 *
 * A table belongs here only when its `.default()` set is enumerable AND its
 * defaults are workspace-facing. Adding one WIDENS WHAT THIS GATE CLAIMS, so it
 * takes register entries with it, not just a line here.
 */
export const ANCHORS = [
    { file: join(SCHEMA_DIR, 'tenant', 'core.ts'), table: 'tenant_configs' },
    { file: join(SCHEMA_DIR, 'tenant', 'ai.ts'), table: 'tenant_ai_configs' },
    // The tail of `tenant_configs` itself, split out of core.ts for the
    // file-size cap into a plain columns object spread back into the table
    // literal (`...tenantConfigExtraColumns`). The gate follows the spread
    // (tableBody's objectName fallback) rather than forgetting those columns.
    { file: join(SCHEMA_DIR, 'tenant', 'tenant-config-extra.ts'), table: 'tenant_configs', spreadObject: 'tenantConfigExtraColumns' },
];
export const anchorLabel = (a) => a.file.split('\\').join('/');

export const REQUIRED_FIELDS = [
    'column', 'property', 'default_value', 'default_owner', 'decision_type',
    'basis', 'controller_override',
];
/** The three classified values, plus the honest fourth. `unreviewed` is counted. */
export const DECISION_TYPES = ['technical', 'service_safeguard', 'controller_choice', 'unreviewed'];
/**
 * Who can change the value a fresh workspace receives WITHOUT a code change to
 * this repository. `engine` is the common case and says so; the distribution is
 * printed so a register that quietly became all-one-value is visible.
 */
export const DEFAULT_OWNERS = ['engine', 'deployment', 'platform-write'];
export const OVERRIDE_STATES = ['required', 'available', 'none', 'unreviewed'];
/**
 * Retention-shaped column names. `reserve_term_years` is NOT one: it is a
 * projection horizon in a report table, not a period anything is kept for —
 * which is why this matches on the word and not merely on a `_years` suffix.
 */
export const RETENTION_SHAPED = /retention/;

// ── Parsing ─────────────────────────────────────────────────────────────────

/**
 * Strip comments and trailing commas from JSONC, leaving parseable JSON.
 *
 * A scanner, not a regex: a regex cannot tell a comment from the same characters
 * inside a string, and both appear in these files.
 */
export function stripJsonc(text) {
    let out = '';
    let inString = false;
    let escaped = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (inString) {
            out += c;
            if (escaped) escaped = false;
            else if (c === '\\') escaped = true;
            else if (c === '"') inString = false;
            continue;
        }
        if (c === '"') { inString = true; out += c; continue; }
        if (c === '/' && text[i + 1] === '/') {
            while (i < text.length && text[i] !== '\n') i++;
            out += '\n';
            continue;
        }
        if (c === '/' && text[i + 1] === '*') {
            i += 2;
            while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
            i++;
            continue;
        }
        out += c;
    }
    return out.replace(/,(\s*[}\]])/g, '$1');
}

/**
 * Blank out TypeScript comments while preserving line numbering and string
 * contents. Load-bearing: this schema's prose says things like "null = use the
 * built-in default", and a commented-out declaration must not be counted as one
 * that ships. Template literals count as strings here because `.default(sql`…`)`
 * is a real shape in this table and its contents contain braces and quotes.
 */
export function blankTsComments(text) {
    let out = '';
    let quote = null;
    let escaped = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (quote) {
            out += c;
            if (escaped) escaped = false;
            else if (c === '\\') escaped = true;
            else if (c === quote) quote = null;
            continue;
        }
        if (c === '"' || c === "'" || c === '`') { quote = c; out += c; continue; }
        if (c === '/' && text[i + 1] === '/') {
            while (i < text.length && text[i] !== '\n') i++;
            out += '\n';
            continue;
        }
        if (c === '/' && text[i + 1] === '*') {
            i += 2;
            while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) {
                if (text[i] === '\n') out += '\n';
                i++;
            }
            i++;
            continue;
        }
        out += c;
    }
    return out;
}

/**
 * The body of one `sqliteTable('name', { … })` call, comments blanked.
 *
 * Brace-counted rather than terminated by a `});` at column zero: the latter is
 * a formatting convention, and a gate anchored on formatting fails silently the
 * day somebody reformats.
 */
export function tableBody(source, table, objectName) {
    const clean = blankTsComments(source);
    let open = -1;
    const marker = new RegExp(`sqliteTable\\(\\s*'${table}'`);
    const at = clean.search(marker);
    if (at >= 0) {
        open = clean.indexOf('{', at);
    } else if (objectName) {
        // The table's tail was split out for the file-size cap into a plain
        // columns object spread back into the table literal
        // (`...tenantConfigExtraColumns`): there is no sqliteTable call in
        // that file, so the named object is the body.
        const objAt = clean.search(new RegExp(`export const ${objectName}\\s*=\\s*\\{`));
        if (objAt >= 0) open = clean.indexOf('{', objAt);
    }
    if (open < 0) return null;
    let depth = 0;
    for (let i = open; i < clean.length; i++) {
        if (clean[i] === '{') depth++;
        else if (clean[i] === '}') {
            depth--;
            if (depth === 0) return clean.slice(open + 1, i);
        }
    }
    return null;
}

/** The text of one balanced `(...)` starting at the given `(` index. */
export function balancedParen(text, openIdx) {
    let depth = 0;
    for (let i = openIdx; i < text.length; i++) {
        if (text[i] === '(') depth++;
        else if (text[i] === ')') {
            depth--;
            if (depth === 0) return text.slice(openIdx + 1, i);
        }
    }
    return null;
}

export const COLUMN_DECL = /^\s*(\w+)\s*:\s*(?:integer|text|real|blob|numeric)\(\s*'([^']+)'/;

/**
 * Every `.default(…)` in a table body, attributed to its column.
 *
 * Attribution walks BACKWARDS to the nearest column declaration because six of
 * this table's declarations put the `.default()` on a later line than the
 * property name:
 *
 *     bookingConflictPolicy: text('booking_conflict_policy', {
 *         enum: ['advisory', 'block'],
 *     }).notNull().default('advisory'),
 *
 * A line-local regex sees `.notNull().default('advisory')` with no column in
 * sight and either skips it or, worse, attributes it to whatever was above.
 */
export function parseDefaults(body) {
    // Blanked here as well as in `tableBody`, which is idempotent, so that the
    // parser cannot be wired up in a way that lets a commented-out declaration
    // through. The self-test feeds it raw source for exactly that reason.
    const lines = blankTsComments(body).split(/\r?\n/);
    const found = [];
    let current = null;
    for (const line of lines) {
        const decl = COLUMN_DECL.exec(line);
        if (decl) current = { property: decl[1], column: decl[2] };
        const at = line.indexOf('.default(');
        if (at < 0 || !current) continue;
        const inner = balancedParen(line, line.indexOf('(', at));
        found.push({
            ...current,
            default_value: (inner ?? '').replace(/\s+/g, ' ').trim(),
        });
    }
    return found;
}

export function walk(dir, out = []) {
    let entries;
    try { entries = readdirSync(dir); } catch { return out; }
    for (const e of entries) {
        const p = join(dir, e);
        if (statSync(p).isDirectory()) walk(p, out);
        else out.push(p);
    }
    return out;
}

/**
 * `.default(` occurrences in the schema OUTSIDE the anchored table. Not a
 * denominator and not gated — printed so nobody mistakes the anchored count for
 * "every default we ship".
 */
export function outOfScopeDefaults() {
    let count = 0;
    let files = 0;
    for (const f of walk(join(ROOT, SCHEMA_DIR))) {
        if (!/\.ts$/.test(f)) continue;
        files++;
        const rel = relative(ROOT, f).split('\\').join('/');
        let text = blankTsComments(readFileSync(f, 'utf8'));
        for (const a of ANCHORS) {
            if (rel !== anchorLabel(a)) continue;
            const body = tableBody(readFileSync(f, 'utf8'), a.table, a.spreadObject);
            if (body) text = text.split(body).join('');
        }
        count += (text.match(/\.default\(/g) ?? []).length;
    }
    return { count, files };
}

// ── Predicates ──────────────────────────────────────────────────────────────

export const findMissing = (declared, entries) =>
    declared.filter((d) => !entries.some((e) => e.column === d.column))
        .map((d) => `${d.column} (${d.property}) = ${d.default_value}`);

export const findStale = (declared, entries) =>
    entries.filter((e) => !declared.some((d) => d.column === e.column))
        .map((e) => `${e.column} — no such .default() in ${ANCHORS.map((a) => a.table).join(' or ')}`);

/**
 * One column, one entry. A copy-pasted entry whose classification was only
 * half-edited leaves two contradictory answers for one default, and every count
 * above still adds up — `findMissing` is satisfied by either copy.
 */
export function findDuplicates(entries) {
    const seen = new Map();
    for (const e of entries) seen.set(e.column, (seen.get(e.column) ?? 0) + 1);
    return [...seen].filter(([, n]) => n > 1).map(([c, n]) => `${c} — ${n} entries for one column`);
}

/** Zero parsed declarations means the parse broke, not that the table has none. */
export const parseIsImplausible = (declared) => declared.length === 0;

/** The recorded value and the shipped value must still agree. */
export function findValueDrift(declared, entries) {
    const out = [];
    for (const d of declared) {
        const e = entries.find((x) => x.column === d.column);
        if (!e) continue;
        if (e.default_value !== d.default_value) {
            out.push(`${d.column}: register says ${e.default_value} · schema ships ${d.default_value}`);
        }
        if (e.property !== d.property) {
            out.push(`${d.column}: register says property '${e.property}' · schema declares '${d.property}'`);
        }
    }
    return out;
}

export function fieldProblems(entry) {
    const id = entry.column ?? '?';
    const problems = [];
    for (const f of REQUIRED_FIELDS) {
        if (!(f in entry)) problems.push(`${id}: '${f}' is absent — say it, do not omit it`);
    }
    if (!DECISION_TYPES.includes(entry.decision_type)) {
        problems.push(`${id}: decision_type '${entry.decision_type}' is not on the taxonomy (${DECISION_TYPES.join(' · ')})`);
    }
    if (!DEFAULT_OWNERS.includes(entry.default_owner)) {
        problems.push(`${id}: default_owner '${entry.default_owner}' is not in the vocabulary (${DEFAULT_OWNERS.join(' · ')})`);
    }
    if (!OVERRIDE_STATES.includes(entry.controller_override)) {
        problems.push(`${id}: controller_override '${entry.controller_override}' is not in the vocabulary (${OVERRIDE_STATES.join(' · ')})`);
    }
    if (entry.decision_type === 'unreviewed') {
        if (entry.basis !== null) problems.push(`${id}: unreviewed carries a basis — an unreviewed default has no reasoning to cite`);
        if (entry.controller_override !== 'unreviewed') {
            problems.push(`${id}: decision_type is unreviewed but controller_override claims '${entry.controller_override}' — the override question follows the classification`);
        }
    } else if (!entry.basis) {
        problems.push(`${id}: decision_type '${entry.decision_type}' asserted with no basis`);
    }
    if (RETENTION_SHAPED.test(id) && (entry.decision_type !== 'controller_choice' || entry.controller_override !== 'required')) {
        problems.push(`${id}: retention-shaped defaults are controller_choice with controller_override 'required' — this says '${entry.decision_type}' / '${entry.controller_override}'`);
    }
    return problems;
}

/**
 * An override the register CLAIMS must point at a file that exists and mentions
 * the column or the property. `readFile` is the caller's, so the self-test can
 * drive this without touching disk.
 *
 * `unreviewed` MAY still carry a surface, and deliberately: whether a settings
 * screen exists is a fact about the code, while whether an override is legally
 * required is a judgement about the default. Forcing the first to null while the
 * second is open would throw away the verified half.
 */
export function overrideSurfaceProblems(entry, exists, readFile) {
    const id = entry.column ?? '?';
    const surface = entry.override_surface ?? null;
    if (entry.controller_override === 'required' || entry.controller_override === 'available') {
        if (!surface) return [`${id}: claims an override with no override_surface naming where`];
    } else if (entry.controller_override === 'none' && surface) {
        return [`${id}: controller_override 'none' but an override_surface is named — one of the two is wrong`];
    }
    if (!surface) return [];
    if (!exists(surface)) return [`${id}: override_surface '${surface}' does not exist`];
    const text = readFile(surface);
    // `override_field` is the name the SURFACE uses, when that differs from the
    // column and the Drizzle property. It is not a convenience: after the AI
    // subsystem moved to `tenant_ai_configs` the column became `is_enabled` and
    // the property `isEnabled`, while the form field a controller actually
    // touches is still `aiEnabled` -- so no UI file mentions either name and this
    // check could no longer see a surface that plainly exists. Recording the
    // third name keeps the link checkable AND writes down the divergence, which
    // is worth knowing on its own: somebody searching the settings page for
    // `isEnabled` will not find it.
    const names = [entry.column, entry.property, entry.override_field].filter(Boolean);
    if (!names.some((n) => text.includes(n))) {
        return [`${id}: override_surface '${surface}' exists but mentions none of ${names.map((n) => `'${n}'`).join(', ')}`];
    }
    return [];
}
