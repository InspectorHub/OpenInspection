/**
 * Parse the column declarations inside one `{ ... }` body — a sqliteTable
 * literal, or a plain columns object spread back into one.
 *
 * Lives here rather than in `gen-schema-doc.mjs` because that file is at its
 * size ceiling and this is a separable question: "which columns does this
 * body declare" is not "how is the reference laid out". (Same reason
 * `resolve-enum.mjs` lives here.)
 *
 * One parser for both shapes: the spread object is the same declarations in
 * a different file, and a second parser would drift from this one the way
 * the first enum bug did — see the probe note below.
 */
import { dirname } from 'node:path';
import { resolveEnum } from './resolve-enum.mjs';

/**
 * Parse columns from `lines` starting at line `start` (the line holding the
 * opening `{`), using `source` (the file's full text) for enum resolution.
 * Returns `{ cols, spreads, end }`: columns keyed by physical name, the
 * `...Name` spreads at the body's top level, and the line the body closes on.
 */
export function parseColumnBody(lines, start, source, file) {
    const cols = {};
    const spreads = [];
    let buf = [], depth = 0, k = start;
    for (; k < lines.length; k++) {
        const ln = lines[k];
        depth += (ln.match(/\{/g) || []).length - (ln.match(/\}/g) || []).length;
        const s = ln.trim();
        if (/^(\/\/|\*|\/\*)/.test(s) || s === '*/') {
            const c = s.replace(/^(\/\*\*?|\/\/+|\*\/|\*)\s?/, '').replace(/\*\/\s*$/, '').trim();
            if (c) buf.push(c);
        } else {
            // A `...name` at the body's top level: the table's tail, split out
            // for the file-size cap into a plain columns object and spread back
            // in. Only the top level counts — a spread inside the table's
            // third-argument callback is not a column.
            if (depth === 1) {
                const sp = s.match(/^\.\.\.(\w+),?$/);
                if (sp) spreads.push(sp[1]);
            }
            const c = s.match(/^(\w+):\s*(?:text|integer|real|blob)\(\s*['"]([a-z_0-9]+)['"]/);
            if (c) {
                // Read the NEXT line only when this one leaves the column's
                // own call open, which a wrapped `enum: [...]` does. Joining
                // unconditionally handed 16 columns the enum belonging to
                // the column BELOW: `client_name` documented as the
                // signature statuses, `price_cents` as having values at all.
                // A plausible-looking name hid it until names began
                // resolving to their values.
                const unclosed = (ln.match(/\(/g) || []).length - (ln.match(/\)/g) || []).length;
                const probe = unclosed > 0 ? `${ln} ${lines[k + 1] || ''}` : ln;
                const en = probe.match(/enum:\s*(\[[^\]]*\]|[\w.]+)/);
                // A TRAILING comment documents its column just as well as a
                // preceding one, and this file is full of them
                // (`tokenHash: text('token_hash'), // SHA-256 hex; NULL on …`).
                // Reading only the lines above counted those columns as
                // undocumented and would have sent someone to write a second
                // comment beside the one already there.
                const tail = s.match(/,\s*\/\/\s*(.+)$/);
                const parts = buf.slice();
                if (tail) parts.push(tail[1].trim());
                cols[c[2]] = { prop: c[1], raw: parts.join(' '), enum: resolveEnum(en ? en[1] : null, source, dirname(file)) };
            }
            buf = [];
        }
        if (depth <= 0 && k > start) break;
    }
    return { cols, spreads, end: k };
}
