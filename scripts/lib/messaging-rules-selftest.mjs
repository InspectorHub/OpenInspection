// Self-test for gate -- messaging-rules, split out of scripts/check-messaging-rules.mjs
// at the 400-line ceiling. Behavior-preserving move: the checks are unchanged;
// the CLI driver in ../check-messaging-rules.mjs runs this on every invocation.
import {
    looseJson, extractObject, codeTable, enforcedRequirements, consultSites,
    expand, compareWithCode, codeRulesNotInRegister, citationProblems,
    requirementProblems, ruleProblems, ignoredBySendPath, unusedCitations,
    registerIsImplausible,
} from './messaging-rules-core.mjs';

/**
 * A real requirement shape from the register, with overrides.
 *
 * `basis_citation` defaults to the first citation, which is what the register's
 * entries mostly do — but it is derived AFTER the overrides are applied, so a
 * control that swaps the citation list does not silently keep pointing at a
 * citation it no longer carries. That is a bug this fixture had for one run.
 */
const req = (over = {}) => {
    const base = {
        value: 'not_applicable', basis_kind: 'statute_scope', enforced_by: 'send-gate',
        checked_on: '2026-08-17', citations: ['cfr-64.1200-f15'], note: 'n', ...over,
    };
    return { basis_citation: base.citations[0], ...base };
};
const CITES = new Map([
    ['cfr-64.1200-f15', { id: 'cfr-64.1200-f15', verified_against: 'primary_text', checked_on: '2026-08-17', quote: 'q', source: 's' }],
    ['crtc-stop-as-unsubscribe', { id: 'crtc-stop-as-unsubscribe', verified_against: 'secondary_source', checked_on: '2026-08-17', quote: 'q', source: 's' }],
    ['crtc-utr-calling-hours', { id: 'crtc-utr-calling-hours', verified_against: 'unverified', checked_on: '2026-08-17', quote: null, source: null, why_unverified: 'w' }],
]);

export function selfTest() {
    const checks = [];
    const ok = (name, pass) => checks.push([name, pass]);

    // ── The parser, on the two real shapes it must read ─────────────────────
    // The TypeScript literal as it is actually written in send-gate.ts:
    // unquoted category keys, single-quoted values, a trailing comma.
    const tsLiteral = `{
    'US/CA': {
        transactional: {
            consent_standard: 'express',
            quiet_hours: 'not_applicable',
            identification: 'required',
            unsubscribe: 'required',
        },
    },
}`;
    const parsedTs = JSON.parse(looseJson(tsLiteral));
    ok('a TS literal with unquoted keys and single quotes parses',
        parsedTs['US/CA'].transactional.quiet_hours === 'not_applicable');
    // The same table after a formatter quoted every key — the shape that would
    // break a gate written only for today's formatting.
    ok('the same table with double-quoted keys parses',
        JSON.parse(looseJson('{ "US/CA": { "marketing": { "quiet_hours": "required" } } }'))['US/CA'].marketing.quiet_hours === 'required');
    // A real citation source: `//` inside a string is not a comment.
    ok('a URL inside a string is not treated as a comment',
        JSON.parse(looseJson('{ "source": "https://www.govinfo.gov/x" }')).source === 'https://www.govinfo.gov/x');
    ok('a // comment is stripped', JSON.parse(looseJson('{ // why\n "a": 1 }')).a === 1);
    // Real register prose contains apostrophes: "the called party's location".
    ok("an apostrophe inside a double-quoted value survives",
        JSON.parse(looseJson(`{ "quote": "the called party's location" }`)).quote === "the called party's location");
    ok('a brace inside a quoted string does not close the object',
        extractObject(`{ "a": "}", "b": 1 }`, 0) === `{ "a": "}", "b": 1 }`);

    // ── Reading the send path ───────────────────────────────────────────────
    const fakeGate = `const MESSAGING_RULES: Record<string, X> = ${tsLiteral};
export const GATE_ENFORCED_REQUIREMENTS: readonly string[] = ['consent_standard', 'quiet_hours'];
export function rulesFor(classId: string, j: Jurisdiction): MessagingRule {
    const entry = MESSAGING_RULES[key];
}
const r = rulesFor(classId, jurisdiction);`;
    ok('the send path table is extracted', codeTable(fakeGate)?.['US/CA']?.transactional?.consent_standard === 'express');
    ok('the enforced-requirement list is extracted',
        JSON.stringify(enforcedRequirements(fakeGate)) === JSON.stringify(['consent_standard', 'quiet_hours']));
    ok('a consult site is counted and the declaration is not', consultSites(fakeGate) === 1);
    ok('a send path that never consults the table counts zero',
        consultSites('export function rulesFor(a, b) { return 1; }') === 0);
    ok('a missing table reads as absent, not as empty', codeTable('const OTHER = {};') === null);

    // ── Drift between the register and the send path ────────────────────────
    const registerRule = {
        country: 'US', region: 'CA', label: 'United States - California', channel: 'sms',
        message_categories: ['transactional'], applicability: 'a',
        requirements: {
            consent_standard: req({ value: 'express', basis_kind: 'statute_requires' }),
            quiet_hours: req({ value: 'not_applicable' }),
            // The real enforcers, not all 'send-gate': the two checks below
            // count claims the gate does not name, and a fixture where every
            // requirement claimed the gate would make both of them pass for the
            // wrong reason.
            identification: req({ value: 'required', basis_kind: 'product_posture', enforced_by: 'sender-identity' }),
            unsubscribe: req({ value: 'required', basis_kind: 'statute_requires', enforced_by: 'inbound-stop-webhook' }),
        },
    };
    const expanded = expand([registerRule]);
    const table = codeTable(fakeGate);
    ok('a register rule the send path answers is not reported',
        compareWithCode(expanded, table).unresolvable.length === 0
        && compareWithCode(expanded, table).mismatched.length === 0);
    ok('a register rule the send path cannot resolve is reported',
        compareWithCode(expand([{ ...registerRule, region: 'TX' }]), table).unresolvable.length === 1);
    ok('a register category the send path lacks is reported',
        compareWithCode(expand([{ ...registerRule, message_categories: ['marketing'] }]), table).unresolvable.length === 1);
    ok('a value the two disagree on is reported, naming the field',
        compareWithCode(expanded, JSON.parse(looseJson(`{ 'US/CA': { transactional: { consent_standard: 'express_written', quiet_hours: 'not_applicable', identification: 'required', unsubscribe: 'required' } } }`)))
            .mismatched.some((m) => m.includes('consent_standard')));
    ok('a send path rule with no register entry is reported',
        codeRulesNotInRegister(expand([{ ...registerRule, region: 'TX' }]), table).length === 1);
    ok('a send path table matching the register reports nothing extra',
        codeRulesNotInRegister(expanded, table).length === 0);

    // ── The rule the send path ignores ──────────────────────────────────────
    ok('a requirement claiming send-gate enforcement the gate does not name is reported',
        ignoredBySendPath(expand([{
            ...registerRule,
            requirements: { ...registerRule.requirements, identification: req({ value: 'required', basis_kind: 'product_posture', enforced_by: 'send-gate' }) },
        }]), ['consent_standard', 'quiet_hours']).length === 1);
    ok('a requirement enforced elsewhere is not reported as ignored',
        ignoredBySendPath(expand([{
            ...registerRule,
            requirements: { ...registerRule.requirements, identification: req({ enforced_by: 'sender-identity' }) },
        }]), ['consent_standard', 'quiet_hours']).length === 0);

    // ── Citations ───────────────────────────────────────────────────────────
    ok('a primary-text citation with a quote passes', citationProblems(
        { id: 'a', authority: 'x', verified_against: 'primary_text', checked_on: '2026-08-17', quote: 'q', source: 's' }, 0,
    ).length === 0);
    ok('a claimed reading with no quote is refused', citationProblems(
        { id: 'a', authority: 'x', verified_against: 'primary_text', checked_on: '2026-08-17', quote: null, source: 's' }, 0,
    ).some((p) => p.includes('no quote')));
    ok('an unverified citation with a quote is refused', citationProblems(
        { id: 'a', authority: 'x', verified_against: 'unverified', checked_on: '2026-08-17', quote: 'q', why_unverified: 'w' }, 0,
    ).some((p) => p.includes('carries a quote')));
    ok('an unverified citation that says nothing about why is refused', citationProblems(
        { id: 'a', authority: 'x', verified_against: 'unverified', checked_on: '2026-08-17', quote: null }, 0,
    ).some((p) => p.includes('why_unverified')));
    ok('an unverified citation naming what to open passes', citationProblems(
        { id: 'a', authority: 'x', verified_against: 'unverified', checked_on: '2026-08-17', quote: null, source: null, why_unverified: 'not opened' }, 0,
    ).length === 0);
    ok('a made-up verification rung is refused', citationProblems(
        { id: 'a', authority: 'x', verified_against: 'looks_right', checked_on: '2026-08-17', quote: 'q', source: 's' }, 0,
    ).some((p) => p.includes('not on the ladder')));
    ok('a citation with no date is refused', citationProblems(
        { id: 'a', authority: 'x', verified_against: 'primary_text', checked_on: 'recently', quote: 'q', source: 's' }, 0,
    ).some((p) => p.includes('YYYY-MM-DD')));

    // ── Requirements. The first control is the Washington shape verbatim: a
    // statutory exemption asserted from a summary.
    ok('a statutory exception resting on a secondary source is refused',
        requirementProblems('CA/-', 'consent_standard', req({
            value: 'exception_applies', basis_kind: 'statutory_exception',
            citations: ['crtc-stop-as-unsubscribe'], open_question: 'q',
        }), CITES).some((p) => p.includes('Washington error')));
    ok('a statutory exception resting on primary text passes',
        requirementProblems('CA/-', 'consent_standard', req({
            value: 'exception_applies', basis_kind: 'statutory_exception', citations: ['cfr-64.1200-f15'],
        }), CITES).length === 0);
    // The mutation that motivated `basis_citation`: the exception provision
    // itself downgraded to a summary, while a sibling citation on the same
    // requirement is still primary text. An "at least one is primary" rule was
    // green for this, on the real register.
    ok('a statutory exception whose OWN provision is a summary is refused even when a sibling citation is primary',
        requirementProblems('CA/-', 'consent_standard', req({
            value: 'exception_applies', basis_kind: 'statutory_exception',
            citations: ['crtc-stop-as-unsubscribe', 'cfr-64.1200-f15'],
            basis_citation: 'crtc-stop-as-unsubscribe', open_question: 'q',
        }), CITES).some((p) => p.includes('Washington error')));
    ok('a requirement with no basis_citation is refused',
        requirementProblems('CA/-', 'consent_standard', { ...req(), basis_citation: undefined }, CITES)
            .some((p) => p.includes('name the ONE citation')));
    ok('a basis_citation the requirement does not itself cite is refused',
        requirementProblems('CA/-', 'consent_standard', req({ basis_citation: 'crtc-utr-calling-hours' }), CITES)
            .some((p) => p.includes('not among its own citations')));
    ok('a statute_scope claim with no primary text is refused',
        requirementProblems('US/CA', 'quiet_hours', req({
            citations: ['crtc-utr-calling-hours'], open_question: 'q',
        }), CITES).some((p) => p.includes('Washington error')));
    ok('a requirement with no citation at all is refused',
        requirementProblems('US/CA', 'quiet_hours', req({ citations: [] }), CITES)
            .some((p) => p.includes('do not record a rule you cannot cite')));
    ok('a citation id nothing defines is refused',
        requirementProblems('US/CA', 'quiet_hours', req({ citations: ['no-such-citation'] }), CITES)
            .some((p) => p.includes('does not define')));
    ok("an 'unknown' value with no open question is refused",
        requirementProblems('CA/-', 'quiet_hours', req({
            value: 'unknown', basis_kind: 'unknown', citations: ['crtc-utr-calling-hours'],
        }), CITES).some((p) => p.includes("value 'unknown' with no open_question")));
    ok("an 'unknown' value naming its open question passes",
        requirementProblems('CA/-', 'quiet_hours', req({
            value: 'unknown', basis_kind: 'unknown', citations: ['crtc-utr-calling-hours'],
            open_question: 'Do the CRTC rules reach SMS?',
        }), CITES).length === 0);
    ok("basis_kind 'architecture' with no architecture_note is refused",
        requirementProblems('US/CA', 'quiet_hours', req({
            basis_kind: 'architecture', open_question: 'q',
        }), CITES).some((p) => p.includes('state the design fact')));
    ok("basis_kind 'architecture' stating the design fact passes",
        requirementProblems('US/CA', 'quiet_hours', req({
            basis_kind: 'architecture', architecture_note: 'we never send outside the window',
        }), CITES).length === 0);
    ok('a value resting on no primary text and stating no question is refused',
        requirementProblems('US/CA', 'identification', req({
            value: 'required', basis_kind: 'product_posture', citations: ['crtc-utr-calling-hours'],
        }), CITES).some((p) => p.includes('will read as settled')));
    ok('an enforcer nobody knows is refused',
        requirementProblems('US/CA', 'unsubscribe', req({ enforced_by: 'somewhere-else' }), CITES)
            .some((p) => p.includes('names no known enforcer')));
    ok("the 'unenforced' enforcer is accepted and not a spelling mistake",
        requirementProblems('US/CA', 'unsubscribe', req({ enforced_by: 'unenforced' }), CITES).length === 0);

    // ── Rule-level shape ───────────────────────────────────────────────────
    ok('a well-formed rule passes', ruleProblems(registerRule, 0).length === 0);
    ok('a wildcard region is refused',
        ruleProblems({ ...registerRule, region: '*' }, 0).some((p) => p.includes('wildcard')));
    ok("region '-' is refused as a wildcard, not read as null",
        ruleProblems({ ...registerRule, region: '-' }, 0).some((p) => p.includes('wildcard')));
    ok('a null region is the country-level rule and passes',
        ruleProblems({ ...registerRule, country: 'CA', region: null }, 0).length === 0);
    ok('a missing requirement is reported by name',
        ruleProblems({ ...registerRule, requirements: { consent_standard: req() } }, 0)
            .some((p) => p.includes("requirement 'quiet_hours' is missing")));
    ok('a rule with no applicability is refused',
        ruleProblems({ ...registerRule, applicability: '' }, 0).some((p) => p.includes('applicability')));
    ok('an invented category is refused',
        ruleProblems({ ...registerRule, message_categories: ['promotional'] }, 0)
            .some((p) => p.includes("unknown category 'promotional'")));

    // ── Stale claims and the empty scan ────────────────────────────────────
    ok('a citation nobody cites is reported',
        unusedCitations(expanded, [...CITES.values()]).includes('crtc-utr-calling-hours'));
    ok('a cited citation is not reported as unused',
        !unusedCitations(expanded, [...CITES.values()]).includes('cfr-64.1200-f15'));
    ok('zero rules is a failure', registerIsImplausible([]));
    ok('one rule is plausible', !registerIsImplausible([registerRule]));

    const failed = checks.filter(([, pass]) => !pass);
    for (const [name] of failed) console.error(`  WRONG: ${name}`);
    console.log(`  self-test: ${checks.length} checks, ${failed.length} wrong`);
    return failed.length === 0;
}
