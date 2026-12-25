/**
 * Lexical scanner for the item-key parity gate.
 *
 * Extracted from ./check-item-key-parity.mjs so both files stay under the
 * large-file ceiling: the comment/string/regex blanking lives here; the
 * key sets, the comparison and the CLI stay in that file. `keepKeys` is
 * passed in (the gate's RETIRED_KEYS) so this module needs no import back.
 */

/** Source with comments blanked, so a brace inside prose cannot move the depth. */
export function withoutComments(src) {
    return src
        .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
        .replace(/\/\/[^\n]*/g, (m) => ' '.repeat(m.length));
}

/**
 * Keywords after which an expression (so a regex literal) may follow, as
 * opposed to an identifier, after which `/` is division. `of`/`yield`/
 * `await` are contextual, but in the scanned modules they introduce an
 * operand far more often than they name a variable being divided.
 */
const REGEX_AFTER_KEYWORD = new Set([
    'await', 'case', 'default', 'delete', 'do', 'else', 'extends', 'in',
    'instanceof', 'new', 'of', 'return', 'throw', 'typeof', 'void', 'yield',
]);

/** Keywords whose parenthesised head is followed by a statement. */
const CONTROL_PAREN_KEYWORD = new Set(['catch', 'for', 'if', 'switch', 'while', 'with']);

/**
 * Source with comments and string-literal contents blanked (length and
 * newlines preserved, so line numbers hold). Template-literal `${...}`
 * expressions are code and stay. The one string kept verbatim is a quoted
 * retired key in key position — blanking it would blind the scan to
 * `'icon':`, `['icon']` and allowlist entries, which are declarations.
 *
 * Regex literals are blanked too, which means telling them from division:
 * a `/` opens a regex only where an expression may start — after an
 * operator, an opener, a keyword like `return`, a `${`, a statement
 * position — and is division after a value (identifier, number, string,
 * template, regex, `)`, `]`, an object literal's `}`, postfix `++`/`--`).
 * Without that context a `}` inside a regex in a template expression
 * (`${ /}/.test(s) ? { icon: 1 } : {} }`) read as the end of the
 * interpolation, and the declaration after it was blanked as template
 * text; a backtick or quote inside a plain regex swallowed the code
 * after it the same way.
 */
export function withoutCommentsOrStringContents(src, keepKeys) {
    const out = src.split('');
    const blank = (i) => { if (i < out.length && out[i] !== '\n') out[i] = ' '; };
    // Whether a `/` here may open a regex literal (see above), the
    // immediately preceding token, and whether the next identifier is a
    // property name (`x.return` is a value, not the keyword).
    let regexAllowed = true;
    let prevToken = 'start';
    let prevIdentifier = null;
    let expectProperty = false;
    // One entry per open `(`: true for a control-flow head, whose `)` is
    // followed by a statement rather than continuing an expression.
    const parenStack = [];
    // One entry per open code `{`: a block's `}` returns to statement
    // position, an object literal's `}` is a value.
    const braceStack = [];
    // One entry per open template `${...}`: the brace-stack height at
    // entry, so a `}` at that height closes the interpolation and any
    // deeper `}` closes a brace opened inside it.
    const templateExprFrames = [];
    // Blank template text from `i` (just past a backtick or a closed
    // `${...}`) up to the closing backtick, or to the next `${`, whose
    // expression is code: push its frame and return just past the `${`.
    const blankTemplateText = (i) => {
        while (i < src.length && src[i] !== '`') {
            if (src[i] === '\\') { blank(i); blank(i + 1); i += 2; continue; }
            if (src[i] === '$' && src[i + 1] === '{') {
                blank(i); blank(i + 1);
                templateExprFrames.push(braceStack.length);
                regexAllowed = true;
                prevToken = '${';
                prevIdentifier = null;
                expectProperty = false;
                return i + 2;
            }
            blank(i); i += 1;
        }
        // A closed template literal is a value: a following `/` divides.
        regexAllowed = false;
        prevToken = 'value';
        prevIdentifier = null;
        expectProperty = false;
        return i + 1; // past the closing backtick (or EOF)
    };
    let i = 0;
    while (i < src.length) {
        const ch = src[i];
        const next = src[i + 1] ?? '';
        // Whitespace and comments change no lexical context: `if /*c*/ (`
        // is still a control head and `a /*c*/ / b` is still division.
        if (/\s/.test(ch)) { i += 1; continue; }
        if (ch === '/' && next === '/') {
            while (i < src.length && src[i] !== '\n') { blank(i); i += 1; }
            continue;
        }
        if (ch === '/' && next === '*') {
            blank(i); blank(i + 1); i += 2;
            while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) { blank(i); i += 1; }
            if (i < src.length) { blank(i); blank(i + 1); i += 2; }
            continue;
        }
        if (ch === "'" || ch === '"') {
            let j = i + 1;
            while (j < src.length && src[j] !== ch && src[j] !== '\n') {
                if (src[j] === '\\') j += 1;
                j += 1;
            }
            const content = src.slice(i + 1, j);
            const after = /^\s*(\S)/.exec(src.slice(j + 1))?.[1] ?? '';
            const keep = keepKeys.includes(content) && '?:],'.includes(after);
            if (!keep) for (let k = i + 1; k < j; k += 1) blank(k);
            i = j + 1;
            regexAllowed = false;
            prevToken = 'value';
            prevIdentifier = null;
            expectProperty = false;
            continue;
        }
        if (ch === '`') { i = blankTemplateText(i + 1); continue; }
        if (ch === '/') {
            if (regexAllowed) {
                // Scan to the closing slash: escapes and `[...]` classes
                // may contain `/`, `}` and quotes without ending it.
                let j = i + 1;
                let inClass = false;
                while (j < src.length && src[j] !== '\n') {
                    if (src[j] === '\\') { j += 2; continue; }
                    if (src[j] === '[') inClass = true;
                    else if (src[j] === ']') inClass = false;
                    else if (src[j] === '/' && !inClass) break;
                    j += 1;
                }
                if (src[j] === '/') {
                    j += 1;
                    while (j < src.length && /[a-zA-Z]/.test(src[j])) j += 1; // flags
                    for (let k = i; k < j; k += 1) blank(k);
                    i = j;
                    regexAllowed = false;
                    prevToken = 'value';
                    prevIdentifier = null;
                    expectProperty = false;
                    continue;
                }
                // No closing slash on the line: not a regex after all, so
                // fall through and read it as the division operator.
            }
            i += next === '=' ? 2 : 1;
            regexAllowed = true;
            prevToken = 'operator';
            prevIdentifier = null;
            expectProperty = false;
            continue;
        }
        if (/[A-Za-z_$]/.test(ch)) {
            let j = i + 1;
            while (j < src.length && /[A-Za-z0-9_$]/.test(src[j])) j += 1;
            const identifier = src.slice(i, j);
            regexAllowed = !expectProperty && REGEX_AFTER_KEYWORD.has(identifier);
            prevToken = 'identifier';
            prevIdentifier = expectProperty ? null : identifier;
            expectProperty = false;
            i += identifier.length;
            continue;
        }
        if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(next))) {
            // A number is a value. Letters cover hex/exponent/BigInt
            // suffixes; a `.` joins only before a digit, so `1..toString`
            // still leaves the member dot to the property rule below.
            let j = i;
            while (j < src.length && /[0-9A-Za-z_]/.test(src[j])) j += 1;
            if (src[j] === '.' && /[0-9]/.test(src[j + 1] ?? '')) {
                j += 1;
                while (j < src.length && /[0-9A-Za-z_]/.test(src[j])) j += 1;
            }
            i = j;
            regexAllowed = false;
            prevToken = 'value';
            prevIdentifier = null;
            expectProperty = false;
            continue;
        }
        if (ch === '(') {
            parenStack.push(prevIdentifier !== null && CONTROL_PAREN_KEYWORD.has(prevIdentifier));
            regexAllowed = true;
            prevToken = '(';
            prevIdentifier = null;
            expectProperty = false;
            i += 1;
            continue;
        }
        if (ch === ')') {
            regexAllowed = parenStack.pop() ?? false;
            prevToken = ')';
            prevIdentifier = null;
            expectProperty = false;
            i += 1;
            continue;
        }
        if (ch === '[') {
            regexAllowed = true;
            prevToken = '[';
            prevIdentifier = null;
            expectProperty = false;
            i += 1;
            continue;
        }
        if (ch === ']') {
            regexAllowed = false;
            prevToken = 'value';
            prevIdentifier = null;
            expectProperty = false;
            i += 1;
            continue;
        }
        if (ch === '{') {
            // A brace after a statement head (`)`, `else`, `;`, a block),
            // a declaration name (`class X`, `interface S`) or an arrow is
            // a block or declaration body; after an operator, opener or
            // expression keyword (`return`, `case`) it is an object (or
            // type) literal. The distinction only decides what a `/`
            // after the matching `}` means.
            const block = prevIdentifier !== null
                ? !REGEX_AFTER_KEYWORD.has(prevIdentifier)
                    || ['do', 'else'].includes(prevIdentifier)
                : ['start', ')', '=>', ';', '{block', '}block'].includes(prevToken);
            braceStack.push(block ? 'block' : 'object');
            regexAllowed = true;
            prevToken = block ? '{block' : '{object';
            prevIdentifier = null;
            expectProperty = false;
            i += 1;
            continue;
        }
        if (ch === '}') {
            const frame = templateExprFrames[templateExprFrames.length - 1];
            if (frame !== undefined && braceStack.length === frame) {
                templateExprFrames.pop();
                blank(i);
                i = blankTemplateText(i + 1);
                continue;
            }
            const kind = braceStack.pop();
            regexAllowed = kind !== 'object';
            prevToken = kind === 'object' ? '}object' : '}block';
            prevIdentifier = null;
            expectProperty = false;
            i += 1;
            continue;
        }
        if ((ch === '+' && next === '+') || (ch === '-' && next === '-')) {
            // Prefix or postfix, the next token is an operand or an
            // operator, never a regex: `x++ / y` divides.
            regexAllowed = false;
            prevToken = 'value';
            prevIdentifier = null;
            expectProperty = false;
            i += 2;
            continue;
        }
        if (ch === '.' && next === '.' && src[i + 2] === '.') {
            regexAllowed = true; // spread: `[.../re/.source]`
            prevToken = 'operator';
            prevIdentifier = null;
            expectProperty = false;
            i += 3;
            continue;
        }
        if (ch === '?' && next === '.' && !/[0-9]/.test(src[i + 2] ?? '')) {
            regexAllowed = false;
            prevToken = '.';
            prevIdentifier = null;
            expectProperty = true;
            i += 2;
            continue;
        }
        if (ch === '.') {
            regexAllowed = false;
            prevToken = '.';
            prevIdentifier = null;
            expectProperty = true;
            i += 1;
            continue;
        }
        if (ch === '=' && next === '>') {
            regexAllowed = true;
            prevToken = '=>';
            prevIdentifier = null;
            expectProperty = false;
            i += 2;
            continue;
        }
        // Any other punctuation is an operator (or `#`/`@`, whose name
        // follows): an expression, so a regex, may come next.
        regexAllowed = true;
        prevToken = 'operator';
        prevIdentifier = null;
        expectProperty = ch === '#' || ch === '@';
        i += 1;
    }
    return out.join('');
}
