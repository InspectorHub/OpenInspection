// gate -- processing-stores helpers — parsing, predicates and the self-test.
// Extracted verbatim from ../check-processing-stores.mjs (this file sits on
// the size ratchet). Behavior-preserving: bodies are byte-identical moves;
// the driver in ../check-processing-stores.mjs imports them.

import { readdirSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ADAPTER_DIRS = [
    join('server', 'lib', 'email', 'providers'),
    join('server', 'lib', 'ai', 'providers'),
];
/** Not a processor: the shared call-recording helper both provider families import. */
const ADAPTER_SKIP = /recording\.ts$/;

const REQUIRED_FIELDS = [
    'store_type', 'modes', 'role', 'lifecycle_owner', 'data_categories',
    'subjects', 'purpose', 'retention_rule', 'deletion_mechanism',
    'export_mechanism', 'tenant_scope', 'evidence_level',
];
export const COORDINATES = ['EU', 'US_CA', 'US_CO', 'CA'];
const EVIDENCE_LEVELS = ['E0', 'E1', 'E2', 'E3', 'E4'];
/**
 * A retention_rule is either a POINTER into the manifest (`engine:NAME`) or one
 * of these, which each say WHO holds the clock. Free text is refused: it is how
 * a window gets restated in a second place and the two drift.
 */
const RETENTION_VOCAB = [
    'none', 'none-at-rest', 'not-applicable', 'unknown', 'connection-bounded',
    'window-bounded', 'queue-managed', 'workflow-managed', 'provider-managed',
    'vendor-managed',
];
/** Values of deletion_mechanism that mean "there isn't one". Counted, not tolerated. */
export const DELETION_GAPS = ['none', 'unknown', 'partial'];

// ── Parsing ─────────────────────────────────────────────────────────────────

/**
 * Strip comments and trailing commas, leaving parseable JSON.
 *
 * A scanner rather than a regex, because a regex cannot tell a comment from a
 * URL or from the same characters inside a string, and both appear in these
 * files: a comment reading `// the "Deploy to Cloudflare" target` defeats any
 * pattern that stops at a quote, and `"https://…"` defeats any that does not.
 * Tracking string state is the only thing that gets both right.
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
 * Every binding name declared anywhere in a wrangler config.
 *
 * Two shapes, and the second only when the first is absent: an object with a
 * `binding` key declares one, and an object with `name` plus either
 * `class_name` (Durable Objects) or `type: 'ratelimit'` declares one too. The
 * "only when absent" clause is load-bearing — a workflow carries BOTH a
 * `binding` and a `name`, and counting the latter invents a store.
 */
export function bindingsFromConfig(node, out = new Set()) {
    if (Array.isArray(node)) {
        for (const v of node) bindingsFromConfig(v, out);
    } else if (node && typeof node === 'object') {
        if (typeof node.binding === 'string') out.add(node.binding);
        else if (typeof node.name === 'string'
            && (typeof node.class_name === 'string' || node.type === 'ratelimit')) out.add(node.name);
        for (const v of Object.values(node)) bindingsFromConfig(v, out);
    }
    return out;
}

/** Queues this worker CONSUMES. They carry payloads and have no binding name. */
export function consumedQueues(node, out = new Set()) {
    for (const q of node?.queues?.consumers ?? []) if (q?.queue) out.add(q.queue);
    return out;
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

export function adapterModules() {
    return ADAPTER_DIRS
        .flatMap((d) => walk(join(ROOT, d)))
        .filter((f) => /\.ts$/.test(f) && !ADAPTER_SKIP.test(f))
        .map((f) => relative(ROOT, f).split('\\').join('/'));
}

// ── Predicates ──────────────────────────────────────────────────────────────

/**
 * Both take `declared` as a Set OR an Array and normalize. The first draft
 * required a Set, every self-test control handed it one, and the array call
 * site (the adapter list) threw on the first real run — a self-test whose
 * positive controls all share one shape proves the gate works on that shape.
 */
export const findMissing = (declared, entries, key = 'binding') =>
    [...declared].filter((d) => !entries.some((e) => (
        e[key] === d || (Array.isArray(e[key]) && e[key].includes(d))
    )));

/**
 * Names an entry claims that no readable config declares.
 *
 * `unverifiable` is the third answer, and it exists because the second answer
 * was wrong on CI. `wrangler.saas.jsonc` is GITIGNORED, so a fresh checkout
 * declares only the standalone surface — and every SaaS-only queue then looked
 * deleted. The gate was reporting absence of evidence as evidence of absence,
 * which is the one mistake a registry gate must not make about resources it
 * cannot see.
 *
 * The split is declarative, not a guess from the name: an entry whose `modes`
 * include a mode whose config was not read is unverifiable for the names it owns
 * in that mode, never stale. When the SaaS config IS present (a maintainer's
 * machine, or any CI that provisions it) `unverifiable` is empty and the check is
 * exactly as strict as before.
 */
export const findStale = (declared, entries, key = 'binding', unreadModes = new Set()) => {
    const set = declared instanceof Set ? declared : new Set(declared);
    const stale = [];
    const unverifiable = [];
    for (const e of entries) {
        const named = Array.isArray(e[key]) ? e[key] : (e[key] ? [e[key]] : []);
        const missing = named.filter((x) => !set.has(x));
        if (missing.length === 0) continue;
        // An entry names ONE physical resource per mode — the word-export queue
        // is `…-word-export` in standalone and `…-word-export-saas` in SaaS — so
        // an unread mode can excuse at most one missing name. Arithmetic, not a
        // guess from the suffix.
        const excusable = (e.modes ?? []).filter((m) => unreadModes.has(m)).length;
        if (missing.length <= excusable) {
            unverifiable.push(...missing);
        } else {
            // More names gone than blindness can account for: at least one is a
            // real deletion, and since the entry does not say which name belongs
            // to which mode, none of them gets excused. Blaming the blind spot
            // for a genuine deletion is the failure this arithmetic prevents.
            stale.push(...missing);
        }
    }
    stale.unverifiable = unverifiable;
    return stale;
};

/** Zero declared surfaces means the parse failed, not that the worker has none. */
export const surfacesAreImplausible = (declared) => declared.size === 0;

/** Every tracked var must be named by some entry's env_vars. */
export const findUnattributedVars = (vars, entries) =>
    vars.filter((v) => !entries.some((e) => (e.env_vars ?? []).includes(v)));

export function fieldProblems(entry, manifestExports) {
    const id = entry.binding ?? entry.external_processor ?? (entry.queues ?? []).join(',') ?? '?';
    const problems = [];
    for (const f of REQUIRED_FIELDS) {
        const v = entry[f];
        if (v === undefined || v === null || v === '') problems.push(`${id}: '${f}' is empty`);
    }
    const role = entry.role ?? {};
    for (const c of COORDINATES) {
        if (!role[c]) problems.push(`${id}: role coordinate '${c}' is missing — say unclassified, do not omit`);
        else if (!('legal_role' in role[c]) || !('basis' in role[c])) {
            problems.push(`${id}: role.${c} is not an object carrying its basis`);
        } else if (role[c].legal_role !== 'unclassified' && !role[c].basis) {
            problems.push(`${id}: role.${c} asserts '${role[c].legal_role}' with no basis`);
        }
    }
    if (entry.evidence_level && !EVIDENCE_LEVELS.includes(entry.evidence_level)) {
        problems.push(`${id}: evidence_level '${entry.evidence_level}' is not on the E0–E4 ladder`);
    }
    const rr = entry.retention_rule;
    if (typeof rr === 'string' && !RETENTION_VOCAB.includes(rr)) {
        if (!rr.startsWith('engine:')) {
            problems.push(`${id}: retention_rule '${rr}' is neither a pointer nor in the vocabulary`);
        } else if (!manifestExports.has(rr.slice('engine:'.length))) {
            problems.push(`${id}: retention_rule points at '${rr}', which retention-manifest.ts does not export`);
        }
    }
    return problems;
}

// ── Self-test ───────────────────────────────────────────────────────────────

/**
 * Positive controls are real shapes from this repository — including the two
 * the regex draft got wrong, because a self-test built from shapes the gate
 * already handles proves nothing about the ones it does not.
 */
export function selfTest() {
    const checks = [];
    checks.push(['an unregistered binding is reported', findMissing(
        ['DB', 'PHOTOS'], [{ binding: 'DB' }],
    ).length === 1]);
    checks.push(['a stale entry is reported', findStale(
        new Set(['DB']), [{ binding: 'DB' }, { binding: 'GONE' }],
    ).length === 1]);
    checks.push(['zero bindings parsed is a failure', surfacesAreImplausible(new Set())]);
    // The adapter list arrives as an Array, not a Set. This threw on the first
    // real run precisely because every control above hands findStale a Set.
    checks.push(['findStale accepts an array of declared names', findStale(
        ['a.ts'], [{ external_processor: 'a.ts' }, { external_processor: 'gone.ts' }], 'external_processor',
    ).length === 1]);

    // The real durable_objects shape: binding declared under `name`, UPPER_SNAKE.
    const dos = bindingsFromConfig({ durable_objects: { bindings: [
        { name: 'INSPECTION_DOC', class_name: 'InspectionDocDO' },
    ] } });
    checks.push(['a Durable Object binding is found under `name`', dos.has('INSPECTION_DOC')]);

    // The real unsafe shape: no class_name, so a class_name-anchored rule misses it.
    const rl = bindingsFromConfig({ unsafe: { bindings: [
        { type: 'ratelimit', name: 'RATE_LIMITER', namespace_id: '1001' },
    ] } });
    checks.push(['a ratelimit binding is found without a class_name', rl.has('RATE_LIMITER')]);

    // The real workflows shape: a workflow's `name` is not a second binding.
    const wf = bindingsFromConfig({ workflows: [
        { binding: 'SIGN_COMPLETION_WORKFLOW', name: 'sign-completion-workflow', class_name: 'SignCompletionWorkflow' },
    ] });
    checks.push(['a workflow contributes one binding, not two', wf.size === 1 && wf.has('SIGN_COMPLETION_WORKFLOW')]);

    // A binding table nobody enumerated — `stream` was exactly this.
    const st = bindingsFromConfig({ some_future_table: { binding: 'NEW_THING' } });
    checks.push(['a binding table nobody listed is still walked', st.has('NEW_THING')]);

    // A queue named by an entry's `queues` array counts as registered.
    checks.push(['an entry may cover a queue through its queues array', findMissing(
        ['q-a'], [{ binding: 'B', queues: ['q-a'] }], 'queues',
    ).length === 0]);

    // Staleness vs unverifiability, both directions. The positive control is the
    // one that matters: without it, a fix that demoted EVERYTHING to
    // unverifiable would pass a gate that no longer checks anything.
    const saasOnly = [{ binding: 'B', queues: ['q-saas'], modes: ['saas'] }];
    const blind = findStale([], saasOnly, 'queues', new Set(['saas']));
    checks.push(['a saas-only name is unverifiable when the saas config was not read',
        blind.length === 0 && blind.unverifiable.length === 1]);
    const sighted = findStale([], saasOnly, 'queues', new Set());
    checks.push(['the same name IS stale once that config is readable',
        sighted.length === 1 && sighted.unverifiable.length === 0]);
    // An entry spanning both modes: the standalone name is judged for real even
    // while its saas sibling cannot be.
    const spanning = [{ binding: 'B', queues: ['q-std', 'q-saas'], modes: ['standalone', 'saas'] }];
    const half = findStale(['q-std'], spanning, 'queues', new Set(['saas']));
    checks.push(['a readable name in a partly-blind entry is still checked',
        half.length === 0 && half.unverifiable.length === 1]);
    // Both names gone, one blind mode: blindness accounts for at most one, so
    // the entry is NOT excused. Without this the fix would have let a genuinely
    // deleted standalone queue hide behind its saas sibling.
    const halfGone = findStale([], spanning, 'queues', new Set(['saas']));
    checks.push(['blindness excuses one missing name per unread mode, not all of them',
        halfGone.length === 2 && halfGone.unverifiable.length === 0]);

    // An asserted role with no basis is refused; unclassified with none is fine.
    const bad = fieldProblems(baseEntry({ role: coord('processor', null) }), new Set());
    checks.push(['an asserted role with no basis is refused',
        bad.some((p) => p.includes('with no basis'))]);
    const ok = fieldProblems(baseEntry({}), new Set());
    checks.push(['a fully unclassified role passes', ok.length === 0]);

    // A dangling manifest pointer is refused.
    const dangling = fieldProblems(baseEntry({ retention_rule: 'engine:NO_SUCH' }), new Set(['RETENTION_MANIFEST']));
    checks.push(['a dangling retention pointer is refused',
        dangling.some((p) => p.includes('does not export'))]);

    // An unattributed var is reported.
    checks.push(['an unattributed env var is reported', findUnattributedVars(
        ['AI_MODEL'], [{ binding: 'X', env_vars: [] }],
    ).length === 1]);

    const failed = checks.filter(([, ok2]) => !ok2);
    for (const [name] of failed) console.error(`  WRONG: ${name}`);
    console.log(`  self-test: ${checks.length} checks, ${failed.length} wrong`);
    return failed.length === 0;
}

const coord = (legal_role, basis) => Object.fromEntries(
    COORDINATES.map((c) => [c, { legal_role, basis, determined_at: null, source: null }]),
);
const baseEntry = (over) => ({
    store_type: 'kv', binding: 'X', modes: ['saas'], role: coord('unclassified', null),
    lifecycle_owner: 'engine', data_categories: [], subjects: [], purpose: 'p',
    retention_rule: 'none', deletion_mechanism: 'none', export_mechanism: 'none',
    tenant_scope: 'per-tenant', evidence_level: 'E2', ...over,
});
