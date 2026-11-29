/**
 * Submit-guard call-site scanning (Rule A), split from
 * scripts/check-submit-guard.mjs to keep that file under the file-size cap.
 *
 * Pure source analysis: finds raw `fetcher.submit(` call sites and renders
 * each one's balanced call signature for baseline keying.
 */
import { normalizeSignature } from './symbol-baseline.mjs';
import { executeCallSites } from './execute-call-sites.mjs';

/**
 * Blanks comments rather than deleting them, so BOTH line numbers and character
 * offsets survive. (The idempotency gate deletes line comments, which is fine
 * there because it only keys by line; here `index` feeds `enclosingSymbol`, so a
 * shifted offset would name the wrong symbol.) `useGuardedSubmit.ts`'s own
 * docblock writes `fetcher.submit()` twice and must not count.
 */
export function stripComments(src) {
    return src
        .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
        .replace(/\/\/[^\n]*/g, (m) => ' '.repeat(m.length));
}

export function countNewlines(s) {
    return (s.match(/\n/g) ?? []).length;
}

/**
 * Source split into lines with no carriage return left on the end.
 *
 * ⚠️ NOT tidiness. `ALLOW_NO_BUSY` ends in `$`, and in JavaScript `.` does not
 * match `\r` — so on a worktree checked out with CRLF (`core.autocrlf=true`,
 * the default on Windows) the escape hatch never matched and the gate reported
 * a violation against a file that carries one. Same bytes in git, opposite
 * answers on two machines: a gate whose verdict depends on how the file was
 * checked out is not reporting on the file.
 *
 * Line NUMBERS are still counted against the unsplit source, so they stay
 * valid for both line endings.
 */
export function splitLines(source) {
    return source.split(/\r?\n/);
}

/** The banned call shape. See the docblock: shape, not name. */
const CALL_SHAPE = /\w*[Ff]etcher\.submit\s*\(/g;

/**
 * `const write = useFetcher<T>()` — a fetcher whose NAME does not say fetcher.
 *
 * ⚠️ THE SHAPE RULE ABOVE IS STILL A NAME RULE, and this closes it. The docblock
 * at the top of this file argues the regex is name-independent because it covers
 * 53 distinct identifiers — but every one of those 53 ENDS IN "fetcher", so the
 * rule is `*fetcher.submit(` and nothing else. A fetcher called `write`, `send`,
 * `resend` or `payload` was invisible to it: not reported, not baselined, not
 * counted in the awaiting ceiling. Measured the day this was added: FIVE such
 * call sites across three files (`StaffNoticeBell`'s `write`,
 * `CommunicationSection`'s `send` and `resend`, `messages.tsx`'s `send`), none
 * of which the gate had ever seen.
 *
 * The fix is NOT a wider member expression. `\w+\.submit\s*\(` would match
 * `form.submit()`, `element.submit()` and every unrelated `.submit` in the tree,
 * which trades one blind spot for a flood of false hits. It is to read the
 * file's own `useFetcher` DECLARATIONS and treat those names as fetchers —
 * which is what the source itself says they are.
 */
const FETCHER_DECL = /(?:const|let|var)\s+(\w+)\s*=\s*useFetcher\b/g;

/**
 * Every raw fetcher-submit call site in one source file.
 *
 * @param {string} source
 * @returns {{ line: number, index: number, ident: string, context: string }[]}
 *   `index` is a character offset into `source` (comments are blanked, not
 *   removed, so the offset is valid against the original text) and `context` is
 *   the trimmed source line.
 */
export function findSubmitCallSites(source) {
    const stripped = stripComments(source);
    const lines = splitLines(source);
    /** char offset -> hit, so the two passes can never report one call twice. */
    const byIndex = new Map();
    const record = (index) => {
        if (byIndex.has(index)) return;
        const line = countNewlines(stripped.slice(0, index)) + 1;
        const head = stripped.slice(index, stripped.indexOf('(', index) + 1);
        byIndex.set(index, {
            line,
            index,
            ident: head.slice(0, head.indexOf('.')),
            context: (lines[line - 1] ?? '').trim(),
        });
    };

    for (const at of [...[...stripped.matchAll(CALL_SHAPE)].map((m) => m.index), ...executeCallSites(stripped, lines)]) record(at);
    // Second pass: the names this file DECLARES as fetchers. Only names the
    // first pass cannot already see, so nothing is counted twice and the total
    // does not move when a fetcher is renamed into or out of the `*Fetcher`
    // convention.
    const declared = new Set();
    for (const m of stripped.matchAll(FETCHER_DECL)) {
        if (!/[Ff]etcher/.test(m[1])) declared.add(m[1]);
    }
    for (const name of declared) {
        for (const m of stripped.matchAll(new RegExp(`\\b${name}\\.submit\\s*\\(`, 'g'))) {
            record(m.index);
        }
    }

    return [...byIndex.values()].sort((a, b) => a.index - b.index);
}

/**
 * The call text, from the identifier through its balanced closing paren, as one
 * whitespace-collapsed line.
 *
 * ⚠️ NOT the source line. Most sites in this tree wrap their arguments, so the
 * matched LINE is bare `fetcher.submit(` — identical for every wrapped call
 * inside the same function. Keying on that collapsed 156 real call sites into
 * 149 baseline keys, and a collapsed key is exactly the failure symbol-baseline
 * warns about: a NEW call added beside an already-frozen one inherits its key
 * and is never reported. Balancing forward to the closing paren gives each site
 * its own arguments, and therefore its own key.
 *
 * Bounded at 4000 characters — beyond that the expression is not a submit call
 * and the walk should stop rather than run to the end of the file.
 */
export function callSignature(source, index) {
    const open = source.indexOf('(', index);
    if (open === -1) return normalizeSignature(source.slice(index, index + 120));
    let depth = 0;
    for (let i = open, end = Math.min(source.length, open + 4000); i < end; i++) {
        if (source[i] === '(') depth++;
        else if (source[i] === ')' && --depth === 0) return normalizeSignature(source.slice(index, i + 1));
    }
    return normalizeSignature(source.slice(index, index + 120));
}
