/**
 * Implied-endorsement rule vocabularies for `check-endorsement-copy.mjs`:
 * the approval words, the authority nouns, the banned claim compositions,
 * the negators that turn a claim into a disclaimer, and the per-clause
 * scanner. Split out for line-count reasons; the gate's behaviour —
 * argv handling, exit codes, output text, self-test — is unchanged.
 */
/**
 * An approval word. The claim is always one of these landing on an authority.
 *
 * Spanish is here for the same reason `check-verification-copy.mjs` carries it:
 * the catalogues are translated, and a translation states a claim more flatly
 * than the English it came from — an English gate would pass the one string
 * that actually says it.
 */
export const APPROVAL = new RegExp(
    '\\b(approved|approval|endorsed|endorsement|endorses|certified|certifies|certification'
    + '|accredited|accreditation|sanctioned|authori[sz]ed|authori[sz]ation'
    + '|aprobad[oa]s?|aprobaci[oó]n|aprueba|avalad[oa]s?|aval|certificad[oa]s?|certifica'
    + '|acreditad[oa]s?|acreditaci[oó]n|autorizad[oa]s?|autorizaci[oó]n|homologad[oa]s?)\\b',
    'i',
);

/**
 * A public authority. Nouns, not names — an agency is recognised by what it is.
 *
 * `board of` / `office of` / `state of` carry the `of` on purpose. Bare "board"
 * is a product word here (a dashboard, a board of directors on a commercial
 * property record) and bare "state" is an address field; the possessive form is
 * what makes it an institution.
 */
export const AUTHORITY = new RegExp(
    '\\b(office\\s+of|department\\s+of|division\\s+of|board\\s+of|bureau|commission'
    + '|regulator|regulatory\\s+\\w+|government|governmental|ministry|state\\s+of'
    + '|federal|municipal|county\\s+of'
    + '|oficina\\s+de|departamento\\s+de|junta\\s+de|comisi[oó]n|organismo|ministerio'
    + '|gobierno|estado\\s+de|regulador[a]?)\\b',
    'i',
);

/**
 * Each rule is a claim we are not entitled to make. `why` prints on a hit: a
 * gate that only says "banned" teaches nobody and is worked around with a
 * synonym.
 *
 * `test` takes the clause, so a rule may be a composition of vocabularies
 * rather than one regex. The composition rules are the ones that survive the
 * subsystem growing a second agency.
 */
export const BANNED = [
    {
        id: 'acronym-approval',
        // Case-sensitive on the acronym, and the hyphen is required. `OIR-B1-1802`
        // is a form NUMBER and must never be touched; `OIR-approved` is a claim.
        test: (c) => /\b[A-Z]{2,6}-(approved|endorsed|certified|accredited|authori[sz]ed|sanctioned)\b/.test(c),
        why: 'an agency acronym hyphenated to an approval word states that the agency approved this rendering — '
            + 'it approved its own published form, which is a different thing and the only thing we may say',
    },
    {
        id: 'level-approval',
        test: (c) => /\b(state|federal|government|governmental|agency|county|municipal|officially)[-\s](approved|endorsed|certified|accredited|sanctioned)\b/i.test(c)
            || /\b(aprobad|certificad|avalad)[oa]s?\s+por\s+(el\s+|la\s+)?(estado|gobierno|organismo)\b/i.test(c),
        why: 'claims a level of government approved this — no government approved anything we produced',
    },
    {
        id: 'approval-by-authority',
        // The composition that has no name in it, and the reason this gate does
        // not go blind when the subsystem grows a second authority.
        test: (c) => APPROVAL.test(c) && AUTHORITY.test(c),
        why: 'puts an approval word and a public authority in one clause — the authority publishes the form; '
            + 'it has not reviewed, approved or endorsed what this software renders',
    },
    {
        id: 'official-artifact',
        test: (c) => /\b(this|our|the)\s+(is\s+the\s+)?official\s+(form|document|report|version|copy|rendering|submission|filing|pdf)\b/i.test(c)
            || /\bofficial\s+(form|document|version|copy|rendering)\b/i.test(c)
            || /\bformulario\s+oficial\b/i.test(c),
        why: 'calls the output the official document — the authority\'s published PDF is the official document; '
            + 'what leaves this software is that PDF with our values written onto it, which is not the same claim',
    },
];

/**
 * A DENIAL contains the words. "Not approved or endorsed by the Office of
 * Insurance Regulation" is precisely the sentence this policy wants written,
 * and the first shape of every gate like this flags it.
 *
 * Clause, not string: one sentence may disclaim while the next asserts.
 */
export const NEGATORS = new RegExp(
    '\\b(not|never|neither|nor|without|no\\s+\\w+\\s+(has|have|is|are|was|were|may|can|will|ha|han)'
    + '|cannot|can\'t|isn\'t|aren\'t|doesn\'t|don\'t'
    + '|nunca|ning[uú]n|ninguna|sin\\s+|tampoco|no\\s+(ha|han|es|son|est[aá]|constituye|implica|significa))\\b',
    'i',
);

export const clausesOf = (text) => text.split(/(?<=[.;:!?])\s+|\s+—\s+|\s+-\s+|\n+/);

export function scanValue(v) {
    const out = [];
    for (const clause of clausesOf(v)) {
        if (NEGATORS.test(clause)) continue;   // a denial is not an assertion
        for (const rule of BANNED) if (rule.test(clause)) out.push(rule);
    }
    return out;
}
