// Shared parsing + predicate helpers for gate -- messaging-rules.
// Split out of scripts/check-messaging-rules.mjs at the 400-line ceiling;
// the CLI driver and its self-test live there and in ./messaging-rules-selftest.mjs.
// Behavior-preserving move: no logic changed, only the module boundary.
import { join } from 'node:path';

// The send path's rules table, as a repo-relative path (same value the driver uses).
const RULES_TABLE = join('server', 'lib', 'sms', 'messaging-rules.ts');

export const CATEGORIES = ['transactional', 'operational', 'marketing'];
export const REQUIREMENT_KEYS = ['consent_standard', 'quiet_hours', 'identification', 'unsubscribe'];

export const VALUE_VOCAB = {
    consent_standard: ['express', 'express_written', 'exception_applies', 'express_or_implied'],
    quiet_hours: ['required', 'not_applicable', 'unknown'],
    identification: ['required', 'not_applicable', 'unknown'],
    unsubscribe: ['required', 'not_applicable', 'unknown'],
};

export const BASIS_KINDS = [
    'statute_requires', 'statute_scope', 'statutory_exception',
    'architecture', 'product_posture', 'unknown',
];
/** Bases that assert something about a STATUTE's text and therefore need it. */
export const BASES_NEEDING_PRIMARY_TEXT = ['statute_scope', 'statutory_exception'];

export const VERIFIED_AGAINST = ['primary_text', 'primary_text_mirror', 'secondary_source', 'unverified'];
/** The two rungs that count as having read the text itself. */
export const PRIMARY = ['primary_text', 'primary_text_mirror'];

/**
 * Who enforces a requirement, and where to look. A name here is a promise the
 * file exists and still contains the mechanism, so a rename cannot quietly turn
 * an enforced requirement into a documented one.
 */
export const ENFORCERS = {
    'send-gate': { path: RULES_TABLE, marker: /GATE_ENFORCED_REQUIREMENTS/ },
    'sender-identity': { path: join('server', 'lib', 'sms', 'sender-identity.ts'), marker: /resolveSmsSenderIdentity/ },
    'inbound-stop-webhook': { path: join('server', 'api', 'sms', 'webhook-routes.ts'), marker: /isRevoke/ },
    unenforced: null,
};

/** A region that answers for a country nobody studied. Refused outright. */
export const WILDCARD_REGIONS = ['*', 'ALL', 'ANY', '-'];

export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// ── Parsing ─────────────────────────────────────────────────────────────────

/**
 * Strip comments and normalize quotes, leaving parseable JSON.
 *
 * This has to read BOTH the JSONC register and a TypeScript object literal, and
 * the literal is ordinary source: unquoted keys, single-quoted strings, trailing
 * commas. A gate that only accepted the shape the literal happens to have today
 * would break the first time `eslint --fix` reformatted it, and "the gate broke"
 * and "the rules drifted" look identical from the outside. So the scanner
 * handles both, and the self-test feeds it both.
 *
 * A scanner rather than a regex because a regex cannot tell a comment from a URL
 * or from the same characters inside a string, and this register is full of
 * both — `https://` in every citation source.
 */
export function looseJson(text) {
    let out = '';
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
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
        if (c === '"' || c === "'") {
            const quote = c;
            let body = '';
            for (i++; i < text.length && text[i] !== quote; i++) {
                if (text[i] === '\\') {
                    // A single-quoted \' becomes a bare ' once re-quoted; every
                    // other escape survives as written.
                    body += text[i + 1] === "'" && quote === "'" ? "'" : text[i] + (text[i + 1] ?? '');
                    i++;
                    continue;
                }
                body += text[i] === '"' ? '\\"' : text[i];
            }
            out += `"${body}"`;
            continue;
        }
        out += c;
    }
    // Bare identifier keys, then trailing commas.
    return out
        .replace(/([{,]\s*)([A-Za-z_$][A-Za-z0-9_$]*)(\s*:)/g, '$1"$2"$3')
        .replace(/,(\s*[}\]])/g, '$1');
}

/**
 * The braced object starting at `open`. Quotes, template literals and comments
 * are skipped rather than brace-counted, because the register's prose contains
 * braces and the source's strings contain both.
 */
export function extractObject(text, open) {
    let depth = 0;
    for (let i = open; i < text.length; i++) {
        const c = text[i];
        if (c === '/' && text[i + 1] === '/') { i = text.indexOf('\n', i); if (i < 0) break; continue; }
        if (c === '/' && text[i + 1] === '*') { const e = text.indexOf('*/', i + 2); i = e < 0 ? text.length : e + 1; continue; }
        if (c === "'" || c === '"' || c === '`') {
            const quote = c;
            for (i++; i < text.length; i++) {
                if (text[i] === '\\') { i++; continue; }
                if (text[i] === quote) break;
            }
            continue;
        }
        if (c === '{') depth++;
        else if (c === '}') { depth--; if (depth === 0) return text.slice(open, i + 1); }
    }
    return text.slice(open);
}

/** The send path's enforceable table, as data. */
export function codeTable(source) {
    const decl = source.indexOf('const MESSAGING_RULES');
    if (decl < 0) return null;
    const open = source.indexOf('{', source.indexOf('=', decl));
    if (open < 0) return null;
    return JSON.parse(looseJson(extractObject(source, open)));
}

/** The requirement names the gate says it refuses on. */
export function enforcedRequirements(source) {
    const m = /GATE_ENFORCED_REQUIREMENTS[^=]*=\s*\[([^\]]*)\]/.exec(source);
    if (!m) return null;
    return [...m[1].matchAll(/['"]([a-z_]+)['"]/g)].map((x) => x[1]);
}

/**
 * Calls to `rulesFor`, not counting its own declaration.
 *
 * Zero means the register is decoration: every value could be wrong and nothing
 * would behave differently.
 */
export function consultSites(source) {
    const all = [...source.matchAll(/\brulesFor\s*\(/g)].length;
    const decls = [...source.matchAll(/function\s+rulesFor\s*\(/g)].length;
    return all - decls;
}

// ── Predicates ──────────────────────────────────────────────────────────────

/** Every (jurisdiction, category) pair a register rule declares. */
export function expand(rules) {
    return rules.flatMap((r) => (r.message_categories ?? []).map((category) => ({
        key: `${r.country}/${r.region ?? '-'}`,
        category,
        requirements: r.requirements ?? {},
        rule: r,
    })));
}

/** Rules the send path cannot answer, and values where the two disagree. */
export function compareWithCode(expanded, table) {
    const unresolvable = [];
    const mismatched = [];
    for (const e of expanded) {
        const coded = table?.[e.key]?.[e.category];
        if (!coded) { unresolvable.push(`${e.key} ${e.category}`); continue; }
        for (const k of REQUIREMENT_KEYS) {
            const want = e.requirements[k]?.value;
            if (coded[k] !== want) {
                mismatched.push(`${e.key} ${e.category}.${k}: register '${want}' vs send path '${coded[k]}'`);
            }
        }
    }
    return { unresolvable, mismatched };
}

/** Entries the send path enforces that the register never declared. */
export function codeRulesNotInRegister(expanded, table) {
    const known = new Set(expanded.map((e) => `${e.key} ${e.category}`));
    return Object.entries(table ?? {}).flatMap(([key, cats]) =>
        Object.keys(cats ?? {}).map((c) => `${key} ${c}`).filter((id) => !known.has(id)));
}

export function citationProblems(c, index) {
    const id = c.id ?? `citation #${index}`;
    const p = [];
    if (!c.id) p.push(`${id}: no id`);
    if (!c.authority) p.push(`${id}: no authority named`);
    if (!VERIFIED_AGAINST.includes(c.verified_against)) {
        p.push(`${id}: verified_against '${c.verified_against}' is not on the ladder (${VERIFIED_AGAINST.join(' | ')})`);
    }
    if (!ISO_DATE.test(c.checked_on ?? '')) p.push(`${id}: checked_on '${c.checked_on}' is not a YYYY-MM-DD date`);
    const unverified = c.verified_against === 'unverified';
    if (!unverified && !c.quote) {
        p.push(`${id}: claims '${c.verified_against}' with no quote — quote what was read, or say it is unverified`);
    }
    if (!unverified && !c.source) p.push(`${id}: claims '${c.verified_against}' with no source`);
    if (unverified && c.quote) p.push(`${id}: is unverified but carries a quote — nobody read it, so where is the quote from?`);
    if (unverified && !c.why_unverified) p.push(`${id}: unverified with no why_unverified — say what has to be opened`);
    return p;
}

export function requirementProblems(ruleId, key, req, citationsById) {
    const id = `${ruleId}.${key}`;
    const p = [];
    if (!req) return [`${id}: missing entirely`];
    if (!(VALUE_VOCAB[key] ?? []).includes(req.value)) {
        p.push(`${id}: value '${req.value}' is not in the vocabulary (${(VALUE_VOCAB[key] ?? []).join(' | ')})`);
    }
    if (!BASIS_KINDS.includes(req.basis_kind)) {
        p.push(`${id}: basis_kind '${req.basis_kind}' is not in the vocabulary`);
    }
    if (!Object.prototype.hasOwnProperty.call(ENFORCERS, req.enforced_by)) {
        p.push(`${id}: enforced_by '${req.enforced_by}' names no known enforcer`);
    }
    if (!ISO_DATE.test(req.checked_on ?? '')) {
        p.push(`${id}: checked_on '${req.checked_on}' is not a YYYY-MM-DD date`);
    }
    const cites = req.citations ?? [];
    if (cites.length === 0) p.push(`${id}: no citation — do not record a rule you cannot cite`);
    const resolved = [];
    for (const cid of cites) {
        const c = citationsById.get(cid);
        if (!c) p.push(`${id}: cites '${cid}', which the citations table does not define`);
        else resolved.push(c);
    }
    // WHICH citation carries the basis, named rather than inferred.
    //
    // "at least one of my citations is primary text" was the first draft, and it
    // is not enough: a requirement citing four provisions passes it while the
    // one provision its legal conclusion actually rests on is a summary. Proved
    // on real data — downgrading the CASL 6(6) exception to a secondary source
    // left the register GREEN, because a sibling citation on the same
    // requirement was still primary. The basis has to be named.
    const basis = req.basis_citation;
    if (!basis) p.push(`${id}: no basis_citation — name the ONE citation this value rests on`);
    else if (!cites.includes(basis)) p.push(`${id}: basis_citation '${basis}' is not among its own citations`);
    const basisCite = citationsById.get(basis);
    const basisIsPrimary = PRIMARY.includes(basisCite?.verified_against);
    if (BASES_NEEDING_PRIMARY_TEXT.includes(req.basis_kind) && !basisIsPrimary) {
        p.push(`${id}: basis_kind '${req.basis_kind}' asserts what a statute's own text says, but its `
            + `basis_citation '${basis}' was not read from primary text `
            + `(${basisCite?.verified_against ?? 'unresolved'}). This is the exact shape of the Washington error.`);
    }
    const hasPrimary = basisIsPrimary;
    if (req.basis_kind === 'architecture' && !req.architecture_note) {
        p.push(`${id}: basis_kind 'architecture' with no architecture_note — state the design fact`);
    }
    if (req.basis_kind !== 'architecture' && req.architecture_note && !req.note && !hasPrimary) {
        p.push(`${id}: an architecture_note is the only thing supporting a legal value — `
            + 'our design not triggering a rule is not the rule not applying');
    }
    if (!hasPrimary && !req.open_question) {
        p.push(`${id}: rests on no primary text and states no open question — `
            + 'name what would settle it, or it will read as settled');
    }
    if (req.value === 'unknown' && !req.open_question) {
        p.push(`${id}: value 'unknown' with no open_question`);
    }
    return p;
}

export function ruleProblems(r, i) {
    const id = `${r.country}/${r.region ?? '-'}`;
    const p = [];
    if (!/^[A-Z]{2}$/.test(r.country ?? '')) p.push(`rule #${i}: country '${r.country}' is not an ISO alpha-2 code`);
    if (r.region !== null && WILDCARD_REGIONS.includes(r.region)) {
        p.push(`${id}: region '${r.region}' is a wildcard — one entry may not answer for a country nobody studied`);
    }
    if (r.region !== null && !/^[A-Z0-9]{1,3}$/.test(r.region ?? '')) {
        p.push(`${id}: region '${r.region}' is neither null nor a subdivision code`);
    }
    if (!r.label) p.push(`${id}: no label`);
    if (r.channel !== 'sms') p.push(`${id}: channel '${r.channel}' — this register covers sms`);
    const cats = r.message_categories ?? [];
    if (cats.length === 0) p.push(`${id}: no message_categories`);
    for (const c of cats) if (!CATEGORIES.includes(c)) p.push(`${id}: unknown category '${c}'`);
    if (!r.applicability) {
        p.push(`${id}: no applicability — classification, applicability, exception, requirements, in that order`);
    }
    const keys = Object.keys(r.requirements ?? {});
    for (const k of REQUIREMENT_KEYS) if (!keys.includes(k)) p.push(`${id}: requirement '${k}' is missing`);
    for (const k of keys) if (!REQUIREMENT_KEYS.includes(k)) p.push(`${id}: unknown requirement '${k}'`);
    return p;
}

/** A requirement claiming the gate enforces it that the gate does not name. */
export function ignoredBySendPath(expanded, enforced) {
    const named = new Set(enforced ?? []);
    return expanded.flatMap((e) => REQUIREMENT_KEYS
        .filter((k) => e.requirements[k]?.enforced_by === 'send-gate' && !named.has(k))
        .map((k) => `${e.key} ${e.category}.${k} claims enforced_by 'send-gate', which does not name it`));
}

/** Citations nobody cites. A quote in support of nothing is a stale claim. */
export function unusedCitations(expanded, citations) {
    const used = new Set(expanded.flatMap((e) =>
        REQUIREMENT_KEYS.flatMap((k) => e.requirements[k]?.citations ?? [])));
    return citations.filter((c) => !used.has(c.id)).map((c) => c.id);
}

export const registerIsImplausible = (rules) => rules.length === 0;
