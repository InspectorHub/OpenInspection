/**
 * Parser helpers for the non-translatable registry gate
 * (`scripts/check-non-translatable.mjs`), split out when that file crossed
 * the 400-line gate. Pure movement: the bodies are byte-identical.
 *
 * NOTE: `arrayBody` deliberately stays in the gate file itself —
 * `tests/unit/tooling/manifest-gate-parsing.spec.ts` asserts its
 * line-anchored, lookahead-guarded declaration text lives there, so the
 * three sibling catalogue parsers stay one shape.
 */

/**
 * Does `locator` still occur in `text`?
 *
 * An identifier-shaped locator is matched on IDENTIFIER BOUNDARIES, not as a
 * substring, and that distinction was also a live hole: renaming
 * `userReliance` to `userRelianceText` left `text.includes('userReliance')`
 * true, so the gate reported coverage of a constant that no longer exists under
 * that name. Prose locators ('Limitation of Liability') stay a plain substring
 * search — a heading is not an identifier and has no boundaries to respect.
 */
export function locatorOccurs(text, locator) {
    if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(locator)) {
        return new RegExp(`(?<![A-Za-z0-9_$])${locator}(?![A-Za-z0-9_$])`).test(text);
    }
    return text.includes(locator);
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

/** Pull `key: 'value'` string-literal pairs out of one object literal. */
export function parseEntry(literal) {
    const entry = {};
    const re = /(\w+)\s*:\s*'((?:[^'\\]|\\.)*)'/g;
    let m;
    while ((m = re.exec(literal)) !== null) entry[m[1]] = m[2].replace(/\\'/g, "'");
    return entry;
}
