/**
 * Leftover serial restrictions beside the parsed range rows (see
 * `serial-ranges.ts` for the rows themselves): spaced and hyphenated
 * bounds the row regex cannot reach, between-and rows, and single
 * serials listed beside a table's ranges. Each is a stated
 * restriction the parsed rows do not cover, so it marks the scope
 * partly unknown — or, for a representable between-and row, joins
 * the ranges — instead of vanishing and letting the parsed rows
 * exclude its units.
 */
import { normalizeModel } from './normalize';
import type { SerialScope } from './serial-scope';
import {
    collapsedShape, isDateCodeToken, isNumericDateRange, plausibleSerialRange,
} from './serial-ranges';

/** A parsed row, for the leftover-singleton scan of its sentence. */
export interface ParsedSerialRow {
    scanStart: number;
    end: number;
    shapes: Set<string>;
}

/**
 * Fill in what the row loop could not represent: `unparsedSerialScope`
 * for stated restrictions left partly unknown, plus any
 * representable between-and range.
 */
export function extractSerialLeftovers(
    text: string,
    scope: SerialScope,
    consumedSpans: Array<[number, number]>,
    wordRows: ParsedSerialRow[],
): void {
    // Spaced bounds are detected independently of the row matches
    // above: "A7182196 to A 7182283" never reaches the row regex (the
    // spaced end's letter part is too short), so a guard inside that
    // loop cannot see it, and the singleton scan below only covers a
    // parsed row's sentence — a second sentence stating a spaced row
    // ("Also included are serial numbers A7182196 to A 7182283")
    // would vanish beside the rows that did parse. Either end may be
    // the spaced one, or both. The joined bound must collapse to the
    // other end's shape, and the statement must sit in serial
    // context; the restriction is then partly unknown, never dropped.
    const separator = String.raw`(?:\s+(?:to|through)\s+(?:and\s+including\s+)?|\s*[-–—]\s*)`;
    const spacedRows: Array<{ re: RegExp; joined: (m: RegExpMatchArray) => [string, string] }> = [
        {
            re: new RegExp(String.raw`\b([A-Z]{1,6}\d{3,})${separator}([A-Z]{1,6})\s(\d{4,})\b`, 'g'),
            joined: (m) => [m[1], `${m[2]}${m[3]}`],
        },
        {
            re: new RegExp(String.raw`\b([A-Z]{1,6})\s(\d{4,})${separator}([A-Z]{1,6}\d{3,})\b`, 'g'),
            joined: (m) => [`${m[1]}${m[2]}`, m[3]],
        },
        {
            re: new RegExp(String.raw`\b([A-Z]{1,6})\s(\d{4,})${separator}([A-Z]{1,6})\s(\d{4,})\b`, 'g'),
            joined: (m) => [`${m[1]}${m[2]}`, `${m[3]}${m[4]}`],
        },
    ];
    for (const { re, joined } of spacedRows) {
        for (const m of text.matchAll(re)) {
            const index = m.index ?? 0;
            if (!/serial/i.test(text.slice(Math.max(0, index - 240), index))) continue;
            const [a, b] = joined(m);
            if (collapsedShape(a) !== collapsedShape(b)) continue;
            scope.unparsedSerialScope = true;
        }
    }
    // The same independence for hyphenated endpoints stated with a
    // word separator ("serial numbers: 60-10000000 through
    // 60-1099999 and 11000957 through 11006106"): the row regex reads
    // only the plain numeric row beside it, so without this the
    // hyphenated restriction would vanish and its units be excluded
    // by the parsed row.
    for (const m of text.matchAll(
        /\b[A-Z0-9]+-\d{5,}\s+(?:to|through)\s+[A-Z0-9]+-\d{5,}\b/g,
    )) {
        const index = m.index ?? 0;
        if (/serial/i.test(text.slice(Math.max(0, index - 240), index))) {
            scope.unparsedSerialScope = true;
        }
    }
    // "between A1000000 and A1000099" is a row the main regex cannot
    // take — a bare "and" joins prose tokens as readily as bounds, and
    // matching it there would swallow the next row's first endpoint
    // ("… and 11000957 through 11006106"). Read it separately, only
    // in serial context: a representable pair joins the ranges, and
    // anything else stated that way — unlike kinds ("serial numbers
    // range between 207986920110001 and WOAR2112048400"), differing
    // numeric widths, a first-four-digits prefix interval ("serial
    // numbers between 1115 and 1631") — marks the scope partly
    // unknown instead of vanishing.
    for (const m of text.matchAll(
        /\bbetween\s+([A-Z0-9]{4,})\s+and\s+([A-Z0-9]{4,})\b/g,
    )) {
        const index = m.index ?? 0;
        const [, from, to] = m;
        if (!/\d/.test(from) || !/\d/.test(to)) continue;
        const lead = text.slice(Math.max(0, index - 240), index);
        if (!/serial/i.test(lead)) continue;
        const mixes = (s: string) => /[A-Z]/.test(s) && /\d/.test(s);
        const numericPair = /^\d{5,}$/.test(from) && /^\d{5,}$/.test(to)
            && from.length === to.length && !isNumericDateRange(from, to);
        const alphaPair = mixes(from) && mixes(to)
            && plausibleSerialRange(from, to, true);
        if ((numericPair || alphaPair) && from <= to
            && !isDateCodeToken(from) && !isDateCodeToken(to)) {
            if (!scope.serialRanges.some((r) => r.from === from && r.to === to)) {
                scope.serialRanges.push({ from, to });
            }
        } else if (from.length >= 5 || to.length >= 5
            || /\bserial numbers?\b[^.]{0,60}$/i.test(lead)) {
            scope.unparsedSerialScope = true;
        }
    }

    // A word-row table may also list single serials beside its ranges
    // ("A7093000, A7176930 to A7176932 … A7177431 …"), and an endpoint
    // printed spaced ("PTE0000568 through PTE 053690") leaves its other
    // end standing alone. A leftover token in the table's sentence,
    // outside every consumed row, is a stated serial the ranges do
    // not cover — whatever its width or shape beside the endpoints
    // ("A1000000 to A1000099, A12345678"): the parsed rows may
    // confirm a unit, but they must not exclude that one. Hyphen-
    // adjacent tokens are model-cell parts, not singletons, and a
    // token the text just named as a model is a model. Position
    // separates the rest: a singleton is comma-listed beside a row
    // ("A7093000, A7176930 to …", "… to A1000099, A12345678") or
    // trails the table's last row ("… A7125069 A7177431"), while
    // model cells and descriptors sit before or between rows with
    // table filler around them ("FGF333 VF71205887 to VF73713122",
    // "JX050 or BJX050 (Laars Mini-Therm JX) V21306297 through …")
    // and must not mark the scope unknown.
    for (const row of wordRows) {
        const sentenceEnd = text.indexOf('. ', row.end);
        const sentenceLimit = sentenceEnd === -1 ? text.length : sentenceEnd;
        const sentence = text.slice(row.scanStart, sentenceLimit);
        const lastRowEnd = Math.max(
            ...consumedSpans.filter(([, b]) => b <= sentenceLimit).map(([, b]) => b),
            row.end,
        );
        for (const t of sentence.matchAll(/\b[A-Z0-9]{4,}\b/g)) {
            const token = t[0];
            const start = row.scanStart + (t.index ?? 0);
            const end = start + token.length;
            const singleton = (/[A-Z]/.test(token) && /\d/.test(token))
                || /^\d{6,}$/.test(token);
            if (!singleton) continue;
            if (text[start - 1] === '-' || text[end] === '-') continue;
            if (consumedSpans.some(([a, b]) => start >= a && end <= b)) continue;
            if (/\bmodels?\s+(?:numbers?\s+)?$/i
                .test(text.slice(Math.max(0, start - 20), start))) continue;
            const listedBesideRow = consumedSpans.some(([a, b]) =>
                (a >= end && /^\s*[,;]\s*$/.test(text.slice(end, a)))
                || (b <= start && /^\s*[,;]\s*$/.test(text.slice(b, start))));
            // A leftover token matching an endpoint's shape and width
            // is a stated serial wherever it sits in the table
            // ("FFEW2415QWA AF61206467 … AF60908622 through
            // AF61207264"); position alone decides the rest, whose
            // width or shape differs from the endpoints.
            const normalized = normalizeModel(token);
            const endpointShaped = row.shapes.has(
                `${collapsedShape(normalized)}:${normalized.length}`);
            if (!endpointShaped && !listedBesideRow && start < lastRowEnd) continue;
            scope.unparsedSerialScope = true;
            break;
        }
        if (scope.unparsedSerialScope) break;
    }
}
