/**
 * Serial/manufacture-date scope parsing for one CPSC notice (see
 * `extract.ts` for the model/manufacturer extraction this sits beside).
 *
 * Only clearly stated ranges, prefixes and manufacture-date windows are
 * parsed. A notice that restricts by serial in a way we cannot parse
 * sets `unparsedSerialScope`, and matching answers possible — it never
 * guesses the boundary, and it never exports a summary prefix or a
 * manufacture-date code as if it were a serial bound. A partially
 * extracted restriction is likewise marked unparsed: the parsed part
 * may confirm a unit, but it must never exclude one the omitted part
 * might have covered.
 */
import { normalizeModel } from './normalize';

export interface SerialScope {
    /** Inclusive serial ranges, normalized. */
    serialRanges: Array<{ from: string; to: string }>;
    /** Serial opening characters the notice restricts to, normalized. */
    serialPrefixes: string[];
    /**
     * Inclusive intervals of serial opening characters ("serial numbers
     * beginning with 16304 through 16324"), normalized. Present only
     * when the notice states an interval; expanding one into individual
     * prefixes would bloat the stored scope (some span a thousand
     * prefixes), and keeping only its first prefix would exclude the
     * rest of the interval.
     */
    serialPrefixRanges?: Array<{ from: string; to: string }>;
    /** Serial closing characters, when the notice states them ("ends with P"). */
    serialSuffixes: string[];
    /** Manufacture window, ISO dates (YYYY-MM-DD), when clearly stated. */
    manufactureFrom: string | null;
    manufactureTo: string | null;
    /**
     * Separate manufacture windows when the notice states more than one
     * disjoint group (per model or brand). `manufactureFrom`/`To` then
     * span the outermost bounds; matching must test these windows, not
     * the span, or the gap between groups would count as covered.
     * Present only when there is more than one disjoint window.
     */
    manufactureWindows?: Array<{ from: string; to: string }>;
    /** The notice says all serial numbers are included: no serial restriction. */
    unrestricted: boolean;
    /** The notice restricts by serial in a form we did not parse: possible, never definite. */
    unparsedSerialScope: boolean;
}

const MONTHS: Record<string, number> = {
    january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
    july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
};

function parseMonthYear(month: string, day: string | undefined, year: string, endOfMonth: boolean): string | null {
    const m = MONTHS[month.toLowerCase()];
    const y = Number(year);
    if (!m || !Number.isInteger(y)) return null;
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const d = day ? Number(day) : (endOfMonth ? daysInMonth : 1);
    // A stated day outside the month ("February 32, 2021") is not a
    // date: returning it would export an invalid ISO bound and throw
    // when windows merge. Null routes it to the unparsed-window branch.
    if (!Number.isInteger(d) || d < 1 || d > daysInMonth) return null;
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

const MONTH_TOKEN = 'JAN(?:UARY)?|FEB(?:RUARY)?|MAR(?:CH)?|APR(?:IL)?|MAY|JUN(?:E)?|JUL(?:Y)?|AUG(?:UST)?|SEP(?:T(?:EMBER)?)?|OCT(?:OBER)?|NOV(?:EMBER)?|DEC(?:EMBER)?';

/**
 * A manufacture-date code printed as one token ("01Jan2014", "Jan2014",
 * "2014Jan01"). Notices tabulate these beside the serial ranges, and they
 * mix letters and digits exactly like serial bounds — but they are dates,
 * and treating them as serial bounds excludes every real serial.
 */
function isDateCodeToken(normalized: string): boolean {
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

export function extractSerialScope(description: string): SerialScope {
    const text = description.replace(/\s+/g, ' ');
    const scope: SerialScope = {
        serialRanges: [], serialPrefixes: [], serialSuffixes: [],
        manufactureFrom: null, manufactureTo: null,
        unrestricted: false, unparsedSerialScope: false,
    };

    if (/\ball serial numbers?\s+(?:are\s+)?included\b/i.test(text)) scope.unrestricted = true;

    // Explicit ranges "LT081195Q - LT081286Q". Both ends must mix letters and
    // digits — that is what separates a serial range from "36- and 48-inch"
    // and from a year span. Only read where the surrounding text is about
    // serial numbers, so a model-number span is not taken for a serial span.
    // "About serial numbers" is tracked three ways, because a serial table
    // runs far past any fixed context window: the word nearby, the word
    // earlier in the same sentence (the table header sentence), or a
    // previous serial-table row separated only by table filler.
    let lastSerialRowEnd = -1;
    for (const m of text.matchAll(/\b([A-Za-z0-9]{4,})\s*[-–—]\s*([A-Za-z0-9]{4,})\b/g)) {
        const [whole, from, to] = m;
        if (!(/[A-Za-z]/.test(from) && /\d/.test(from) && /[A-Za-z]/.test(to) && /\d/.test(to))) continue;
        const index = m.index ?? 0;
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
        const explicitSerialLead = !/\bmodels?\s+serial numbers?\s*(?:ranges?\s*)?:?\s*$/i.test(leadIn)
            && /\bserial numbers?\s*(?:ranges?\s*:|(?:are\s+|is\s+)?(?:included\s*)?(?::|from\s+|between\s+)?)\s*$/i
                .test(leadIn);
        if (!plausibleSerialRange(
            normalizeModel(from), normalizeModel(to), continuesTable || explicitSerialLead,
        )) {
            // Never silently discard an explicitly stated serial
            // restriction: a led range we cannot represent leaves the
            // scope partly unknown instead of exporting the rest as
            // complete. Anything else rejected here is model-cell
            // filtering, which stays separate — model cells sit inside
            // serial sentences and tables by construction, so their
            // rejection must not mark the scope unknown.
            if (explicitSerialLead) {
                scope.unparsedSerialScope = true;
                lastSerialRowEnd = index + whole.length;
            }
            continue;
        }
        lastSerialRowEnd = index + whole.length;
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

    // Prefix intervals: "serial numbers beginning with 16304 through
    // 16324", also with placeholder suffixes ("starting with 0609xxxxx
    // through 0727xxxxx" — the stated opening characters are the
    // interval). Read before the plain prefix lists, which would
    // otherwise keep only the first prefix and exclude the rest.
    const prefixRangeStarts: string[] = [];
    for (const m of text.matchAll(
        /serial numbers?\s+(?:beginning with|begin with|starting with|starts with|beginning)\s+(?:prefixes?\s+)?([A-Za-z0-9]{2,6}?)(?:[xX]{2,})?\s+(?:through|to)\s+(?:and\s+including\s+)?([A-Za-z0-9]{2,6}?)(?:[xX]{2,})?\b/gi,
    )) {
        const from = normalizeModel(m[1]);
        const to = normalizeModel(m[2]);
        prefixRangeStarts.push(from);
        if (m[1] !== m[1].toUpperCase() || m[2] !== m[2].toUpperCase()
            || from.length !== to.length || from > to
            || isDateCodeToken(from) || isDateCodeToken(to)) {
            // A stated interval we cannot represent: unknown, never the
            // first prefix alone.
            scope.unparsedSerialScope = true;
            continue;
        }
        scope.serialPrefixRanges ??= [];
        if (!scope.serialPrefixRanges.some((r) => r.from === from && r.to === to)) {
            scope.serialPrefixRanges.push({ from, to });
        }
    }

    // "serial numbers beginning with prefixes LT, MT, RT or ST" /
    // "serial numbers begin with one of the following two letter
    // combinations: DR, FR, …" / "starts with "HS" and ends with "P"".
    const prefixPatterns = [
        /serial numbers?\s+(?:beginning with|begin with|starting with|starts with)\s+(?:prefixes?\s+)?([^.]{1,300})/gi,
        // "serial numbers beginning 0712, 0801, and 0802" (no "with").
        /serial numbers?\s+beginning\s+(?=\d)([^.]{1,200})/gi,
        /serial numbers?[^:.]{0,80}begin with one of the following[^:]{0,60}:\s*([^.]{1,300})/gi,
        /serial number prefixes?\s*(?:are|:)\s*([^.]{1,200})/gi,
    ];
    for (const pattern of prefixPatterns) {
        for (const m of text.matchAll(pattern)) {
            // A list capture must not run into the next clause ("…3383
            // through 4475; - All units with model number beginning with
            // YCY or YCZ and having serial numbers…"): the model prefixes
            // in that clause are not serial prefixes.
            const segment = m[1].split(/;\s*-\s|\s+and having\b/i)[0];
            for (const token of segment.split(/[,;]|\band\b|\bor\b/i)) {
                const t = token.trim().replace(/^["“']|["”']$/g, '').split(/\s+/)[0];
                if (/^[A-Za-z0-9]{1,6}$/.test(t) && t === t.toUpperCase()) {
                    const normalized = normalizeModel(t);
                    if (!scope.serialPrefixes.includes(normalized)) scope.serialPrefixes.push(normalized);
                }
            }
        }
    }
    // The interval start the plain lists picked up is represented by the
    // interval itself; keeping it as a lone prefix adds nothing.
    if (prefixRangeStarts.length > 0) {
        scope.serialPrefixes = scope.serialPrefixes
            .filter((p) => !prefixRangeStarts.includes(p));
    }
    const startEnd = text.match(
        /serial number that starts with\s+(?:either\s+)?["“]([A-Za-z0-9]+)["”](?:\s+or\s+["“]([A-Za-z0-9]+)["”])?\s+and ends with\s+["“]([A-Za-z0-9]+)["”]/i,
    );
    if (startEnd) {
        for (const raw of [startEnd[1], startEnd[2]]) {
            if (!raw) continue;
            const prefix = normalizeModel(raw);
            if (!scope.serialPrefixes.includes(prefix)) scope.serialPrefixes.push(prefix);
        }
        scope.serialSuffixes.push(normalizeModel(startEnd[3]));
    }

    // "serial numbers beginning as follows are included: Beginning of
    // Serial Number on Rating Label 1001 1002 1003 ..." — the table header
    // is followed by the bare prefix list.
    const beginningList = text.match(
        /beginning of (?:the )?serial number[^0-9]{0,60}((?:\d{3,6}\s+){1,}\d{3,6})/i,
    );
    if (beginningList) {
        for (const token of beginningList[1].split(/\s+/)) {
            if (!scope.serialPrefixes.includes(token)) scope.serialPrefixes.push(token);
        }
    }

    // A summary prefix that the notice then narrows to specific ranges
    // ("beginning with prefixes LT, MT, RT or ST" followed by LT ranges
    // per model) is not sufficient evidence on its own: the ranges decide
    // for that prefix, and because the model association is not parsed,
    // a serial outside them stays possible instead of excluded. Prefixes
    // with no ranges (MT, RT, ST above) keep their plain meaning.
    if (scope.serialRanges.length > 0 && scope.serialPrefixes.length > 0) {
        const covered = scope.serialPrefixes.filter((prefix) =>
            scope.serialRanges.some((r) => r.from.startsWith(prefix) || r.to.startsWith(prefix)));
        if (covered.length > 0) {
            scope.serialPrefixes = scope.serialPrefixes.filter((p) => !covered.includes(p));
            scope.unparsedSerialScope = true;
        }
    }

    // "manufactured from July 2022 through September 2022" /
    // "manufactured between March 19, 2025 and July 24, 2026". A notice
    // may state several windows (one per model or brand group); keeping
    // only the first would exclude the later groups, so every window is
    // read, duplicates dropped, overlapping or contiguous ones merged.
    const windows: Array<{ from: string; to: string }> = [];
    let windowUnparsed = false;
    for (const m of text.matchAll(
        /\b(?:manufactured|produced)\s+(?:from|between)\s+([A-Za-z]+)\s+(?:(\d{1,2}),?\s+)?(\d{4})\s+(?:through|to|and|until)\s+([A-Za-z]+)\s+(?:(\d{1,2}),?\s+)?(\d{4})/gi,
    )) {
        const from = parseMonthYear(m[1], m[2], m[3], false);
        const to = parseMonthYear(m[4], m[5], m[6], true);
        if (!from || !to || from > to) {
            windowUnparsed = true;
            continue;
        }
        if (!windows.some((w) => w.from === from && w.to === to)) windows.push({ from, to });
    }
    if (windowUnparsed) {
        // A stated window we could not read: the parsed windows may
        // confirm a unit but must not exclude one, so no manufacture
        // bound is exported and the scope stays partly unknown.
        scope.unparsedSerialScope = true;
    } else if (windows.length > 0) {
        windows.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
        const merged: Array<{ from: string; to: string }> = [];
        for (const w of windows) {
            const last = merged[merged.length - 1];
            const dayAfterLast = last
                ? new Date(Date.parse(`${last.to}T00:00:00Z`) + 24 * 60 * 60 * 1000)
                    .toISOString().slice(0, 10)
                : null;
            if (last && dayAfterLast !== null && w.from <= dayAfterLast) {
                if (w.to > last.to) last.to = w.to;
            } else {
                merged.push({ ...w });
            }
        }
        scope.manufactureFrom = merged[0].from;
        scope.manufactureTo = merged[merged.length - 1].to;
        if (merged.length > 1) scope.manufactureWindows = merged;
    }

    const restrictsBySerial =
        /\bserial numbers?\s+beginning\s+as\s+follows\b/i.test(text)
        || /\bbeginning of (?:the )?serial number\b/i.test(text)
        || /\bonly (?:some|certain) serial\b/i.test(text)
        || /\bserial numbers?\s+(?:listed|below|in the (?:chart|table))\b/i.test(text)
        || /\bspecific serial numbers?\b/i.test(text)
        || /\bserial number ranges?\s+(?:are\s+)?included\b/i.test(text)
        || /\bfollowing models? and serial number ranges?\b/i.test(text);
    if (restrictsBySerial && scope.serialRanges.length === 0 && scope.serialPrefixes.length === 0
        && (scope.serialPrefixRanges?.length ?? 0) === 0 && !scope.unrestricted) {
        scope.unparsedSerialScope = true;
    }
    return scope;
}
