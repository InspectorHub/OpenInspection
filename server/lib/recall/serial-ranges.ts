/**
 * Serial range rows for one CPSC notice (see `serial-scope.ts` for the
 * scope this fills in): hyphen rows ("LT081195Q - LT081286Q") and the
 * same row stated with a word separator ("A7093000 to A7093002").
 *
 * A row is read only where the surrounding text is about serial
 * numbers. A stated row that cannot be represented — placeholder
 * bounds, a spaced endpoint, a row that does not order — marks the
 * scope partly unknown instead of vanishing, and a table that also
 * lists single serials beside its ranges is likewise partly unknown:
 * the parsed rows may confirm a unit, but they must never exclude one
 * the omitted part might have covered.
 */
import { normalizeModel } from './normalize';
import type { SerialScope } from './serial-scope';

const MONTH_TOKEN = 'JAN(?:UARY)?|FEB(?:RUARY)?|MAR(?:CH)?|APR(?:IL)?|MAY|JUN(?:E)?|JUL(?:Y)?|AUG(?:UST)?|SEP(?:T(?:EMBER)?)?|OCT(?:OBER)?|NOV(?:EMBER)?|DEC(?:EMBER)?';

/**
 * A manufacture-date code printed as one token ("01Jan2014", "Jan2014",
 * "2014Jan01"). Notices tabulate these beside the serial ranges, and they
 * mix letters and digits exactly like serial bounds — but they are dates,
 * and treating them as serial bounds excludes every real serial.
 */
export function isDateCodeToken(normalized: string): boolean {
    return new RegExp(`^(?:\\d{1,2})?(?:${MONTH_TOKEN})(?:19|20)\\d\\d$`).test(normalized)
        || new RegExp(`^(?:19|20)\\d\\d(?:${MONTH_TOKEN})(?:\\d{1,2})?$`).test(normalized);
}

/** Words that may appear between serial-table rows without ending the table. */
const TABLE_GAP_WORDS = new Set([
    'model', 'models', 'serial', 'number', 'numbers', 'brand', 'color',
    'colors', 'colour', 'colours', 'size', 'sizes', 'upc', 'code', 'codes',
    'prefix', 'prefixes', 'range', 'ranges', 'type', 'types',
    // Product descriptors and the small words inside them ("French Door",
    // "Side by Side", "gas range") are table cells, not prose.
    'side', 'french', 'door', 'top', 'freezer', 'gas', 'electric',
    'by', 'and', 'or', 'of', 'for', 'with', 'in', 'on', 'a', 'an', 'the',
]);

/**
 * Is the text between two range-shaped tokens table filler (model
 * numbers, column words, punctuation) rather than prose? A serial
 * table's rows are separated by exactly that filler, however far the
 * table runs past the word "serial" in its header; a prose sentence
 * between ranges ends the table, so an unrelated model range after it
 * is not swept into the serial scope.
 */
function isTableGap(gap: string): boolean {
    if (gap.length > 200) return false;
    for (const word of gap.match(/[A-Za-z]+/g) ?? []) {
        if (TABLE_GAP_WORDS.has(word.toLowerCase())) continue;
        // A digit-bearing or all-capitals token is a model/brand cell,
        // not a prose word. (Digit-bearing words reach here as their
        // letter runs, e.g. "FL" and "UH" from "FL8B08016UH12".) A
        // capitalized word is a brand or descriptor cell ("Frigidaire",
        // "Electrolux"); a lowercase word outside the descriptor list
        // is prose, and prose ends the table.
        if (word === word.toUpperCase()) continue;
        if (/^[A-Z][a-z]+$/.test(word)) continue;
        return false;
    }
    return true;
}

/**
 * Do two hyphen-joined tokens look like the ends of one serial range?
 * Serial bounds share a shape ("WGKM007655-WGKM007659",
 * "4A11005907-4A21110079"); a hyphenated model number does not
 * ("UG30-30MF", "GWB8-105E", "UH15B-060K"). Without this, model cells
 * in a serial table would be read as serial rows — or, when they do
 * not order, would mark the whole scope unknown for no reason.
 */
/** Shape with each letter/digit run collapsed ("0102V000015S" -> "9A9A"). */
function collapsedShape(s: string): string {
    return s.replace(/[A-Z]+/g, 'A').replace(/\d+/g, '9');
}

function plausibleSerialRange(from: string, to: string, allowCollapsed: boolean): boolean {
    const pattern = (s: string) => s.replace(/[A-Z]/g, 'A').replace(/\d/g, '9');
    if (from.length === to.length && pattern(from) === pattern(to)) return true;
    // A numeric suffix crossing a digit boundary ("ABC999-ABC1000").
    let common = 0;
    while (common < from.length && common < to.length && from[common] === to[common]) common++;
    if (common >= 2 && /^\d+$/.test(from.slice(common)) && /^\d+$/.test(to.slice(common))) {
        return true;
    }
    // Inside a serial table, or directly after an explicit serial
    // lead-in ("Serial numbers: 0102V000015S-0902V01118S"), a row whose
    // bounds differ only in a digit run's length is still a serial row;
    // that position is what separates it from a model token with the
    // same collapsed shape elsewhere.
    return allowCollapsed && collapsedShape(from) === collapsedShape(to);
}

/** Fill `scope.serialRanges` (and `unparsedSerialScope`) from the stated rows. */
export function extractSerialRanges(text: string, scope: SerialScope): void {
    // Explicit ranges "LT081195Q - LT081286Q", and the same row stated
    // with a word separator ("A7093000 to A7093002", "PA044928 through
    // PA139939") — a table that states its rows that way is no less a
    // restriction, and discarding it exports the model as unrestricted.
    // Both ends must mix letters and digits — that is what separates a
    // serial range from "36- and 48-inch" and from a year span. Only
    // read where the surrounding text is about serial numbers, so a
    // model-number span is not taken for a serial span. "About serial
    // numbers" is tracked three ways, because a serial table runs far
    // past any fixed context window: the word nearby, the word earlier
    // in the same sentence (the table header sentence), or a previous
    // serial-table row separated only by table filler.
    let lastSerialRowEnd = -1;
    // Word-separator rows and every consumed row span, for the
    // leftover-singleton check after the loop.
    const wordRows: Array<{ scanStart: number; end: number; shapes: Set<string> }> = [];
    const consumedSpans: Array<[number, number]> = [];
    for (const m of text.matchAll(
        /\b([A-Za-z0-9]{4,})(?:\s*[-–—]\s*|(\s+(?:to|through)\s+(?:and\s+including\s+)?))([A-Za-z0-9]{4,})\b/g,
    )) {
        const [whole, from, wordSeparator, to] = m;
        const wordRange = wordSeparator !== undefined;
        const index = m.index ?? 0;
        const mixes = (s: string) => /[A-Za-z]/.test(s) && /\d/.test(s);
        if (!mixes(from) || !mixes(to)) {
            // A word row with one endpoint printed spaced ("A7182196 to
            // A 7182283", "PEA 078169 through PEA143958") still states a
            // restriction we cannot represent whole: partly unknown,
            // never silently dropped beside the rows that did parse.
            const spaced = wordRange
                && ((mixes(from) && /^\d{5,}$/.test(to)) || (mixes(to) && /^\d{5,}$/.test(from)));
            if (spaced && /serial/i.test(text.slice(Math.max(0, index - 240), index))) {
                scope.unparsedSerialScope = true;
                lastSerialRowEnd = index + whole.length;
                consumedSpans.push([index, index + whole.length]);
            }
            continue;
        }
        // A word separator joins prose as readily as table cells, so a
        // word row's endpoints must be printed as serials are: capitals.
        if (wordRange && (from !== from.toUpperCase() || to !== to.toUpperCase())) continue;
        const context = text.slice(Math.max(0, index - 240), index + whole.length + 40);
        const sentenceStart = text.lastIndexOf('. ', index) + 1;
        const inSerialSentence = /serial/i.test(text.slice(sentenceStart, index));
        const continuesTable = lastSerialRowEnd >= 0
            && isTableGap(text.slice(lastSerialRowEnd, index));
        if (!/serial/i.test(context) && !inSerialSentence && !continuesTable) continue;
        // A range the text just named as a model range ("The model range
        // ABC1000-ABC2000 was sold…") is not a serial row, however near
        // an earlier serial mention sits. Table rows are exempt: their
        // model cells sit between serial rows by construction.
        if (!continuesTable) {
            const lead = text.slice(Math.max(sentenceStart, index - 80), index);
            if (/\bmodels?\s+range\s*$/i.test(lead)) continue;
        }
        // An explicit serial lead-in directly before the range ("Serial
        // numbers: …", "serial number range: …") identifies it as a
        // serial row even when it is the first row and no table
        // continuity exists yet. A bare "Serial Number Range" is a
        // table header whose first cell is a model, so the range form
        // needs its colon; likewise "Model Serial Numbers:" heads two
        // columns and its first cell is not a serial row.
        const leadIn = text.slice(sentenceStart, index);
        // "serial numbers beginning with LT1000 to LT2000" states a
        // prefix interval, not a serial row; the interval parser below
        // owns it (and marks it unparsed when it cannot represent it).
        if (wordRange && /\b(?:beginning|starting|begin|starts) with\s+(?:prefixes?\s+)?$/i.test(leadIn)) {
            continue;
        }
        const explicitSerialLead = !/\bmodels?\s+serial numbers?\s*(?:ranges?\s*)?:?\s*$/i.test(leadIn)
            && /\bserial numbers?\s*(?:ranges?\s*:|(?:are\s+|is\s+)?(?:included\s*)?(?::|from\s+|between\s+)?)\s*$/i
                .test(leadIn);
        // A short word row inside a table is a model series, not a
        // serial row ("Model Number Serial Number Range ESC3 through
        // ESC9 65249110 through 65382278" — the serial row beside it
        // is the numeric one). Only an explicit serial lead-in
        // ("serial numbers from NF408 through NF424") identifies a
        // short row as serials.
        if (wordRange && !explicitSerialLead && (from.length < 6 || to.length < 6)) continue;
        if (wordRange && (/X{3,}/.test(from) || /X{3,}/.test(to))) {
            // Placeholder bounds ("A0114XXXXX to A5214XXXXX") name a
            // family, not literal endpoints: a real serial sorts before
            // the X run and would be excluded by the stated bound. The
            // restriction is real but not representable as a range.
            scope.unparsedSerialScope = true;
            lastSerialRowEnd = index + whole.length;
            consumedSpans.push([index, index + whole.length]);
            continue;
        }
        if (!plausibleSerialRange(
            normalizeModel(from), normalizeModel(to), continuesTable || explicitSerialLead,
        )) {
            // Never silently discard an explicitly stated serial
            // restriction: a led range we cannot represent leaves the
            // scope partly unknown instead of exporting the rest as
            // complete. Anything else rejected here is model-cell
            // filtering, which stays separate — model cells sit inside
            // serial sentences and tables by construction, so their
            // rejection must not mark the scope unknown. A word row is
            // not a model cell — model cells are hyphenated or bare
            // tokens, never two tokens joined by "to" — so a word row
            // in serial context that cannot be represented is likewise
            // a stated restriction left partly unknown.
            if (explicitSerialLead || wordRange) {
                scope.unparsedSerialScope = true;
                lastSerialRowEnd = index + whole.length;
                consumedSpans.push([index, index + whole.length]);
            }
            continue;
        }
        lastSerialRowEnd = index + whole.length;
        consumedSpans.push([index, index + whole.length]);
        if (wordRange) {
            const shapes = new Set([from, to].map(
                (s) => `${collapsedShape(normalizeModel(s))}:${normalizeModel(s).length}`,
            ));
            // Scan for leftovers from the table's serial header, not
            // the sentence start: a model list stated before the
            // serial lead-in ("model numbers C272B, SEC272 and serial
            // numbers between FD8403 through FD8701") is not a table
            // of single serials.
            const serialAt = leadIn.toLowerCase().lastIndexOf('serial');
            const scanStart = serialAt === -1 ? sentenceStart : sentenceStart + serialAt;
            wordRows.push({ scanStart, end: index + whole.length, shapes });
        }
        const range = { from: normalizeModel(from), to: normalizeModel(to) };
        if (isDateCodeToken(range.from) || isDateCodeToken(range.to)) {
            // A date-code span in serial context: the notice restricts by
            // manufacture date in a form we do not convert to a serial
            // bound, so the scope stays unknown rather than wrong.
            scope.unparsedSerialScope = true;
            continue;
        }
        if (range.from > range.to) {
            // A stated serial row we cannot order (source typos do this:
            // "WGKM007661-WFKM007709"). Dropping it silently would export
            // the remaining rows as the complete scope and exclude units
            // in the dropped row, so the scope stays partly unknown.
            scope.unparsedSerialScope = true;
            continue;
        }
        if (!scope.serialRanges.some((r) => r.from === range.from && r.to === range.to)) {
            scope.serialRanges.push(range);
        }
    }

    // A word-row table may also list single serials beside its ranges
    // ("A7093000, A7176930 to A7176932 … A7177431 …"), and an endpoint
    // printed spaced ("PTE0000568 through PTE 053690") leaves its other
    // end standing alone. A leftover token shaped like a parsed row's
    // endpoint, in the table's sentence and outside every consumed
    // row, is a stated serial the ranges do not cover: the parsed rows
    // may confirm a unit, but they must not exclude that one. Hyphen-
    // adjacent tokens are model-cell parts, not singletons.
    for (const row of wordRows) {
        const sentenceEnd = text.indexOf('. ', row.end);
        const sentence = text.slice(
            row.scanStart, sentenceEnd === -1 ? text.length : sentenceEnd,
        );
        for (const t of sentence.matchAll(/\b[A-Z0-9]{4,}\b/g)) {
            const token = t[0];
            const start = row.scanStart + (t.index ?? 0);
            const end = start + token.length;
            if (!(/[A-Z]/.test(token) && /\d/.test(token))) continue;
            if (text[start - 1] === '-' || text[end] === '-') continue;
            if (consumedSpans.some(([a, b]) => start >= a && end <= b)) continue;
            const normalized = normalizeModel(token);
            if (row.shapes.has(`${collapsedShape(normalized)}:${normalized.length}`)) {
                scope.unparsedSerialScope = true;
                break;
            }
        }
        if (scope.unparsedSerialScope) break;
    }
}
