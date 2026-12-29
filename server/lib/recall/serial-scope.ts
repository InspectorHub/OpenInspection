/**
 * Serial/manufacture-date scope parsing for one CPSC notice (see
 * `extract.ts` for the model/manufacturer extraction this sits beside).
 *
 * Only clearly stated ranges, prefixes and manufacture-date windows are
 * parsed. A notice that restricts by serial in a way we cannot parse
 * sets `unparsedSerialScope`, and matching answers possible — it never
 * guesses the boundary, and it never exports a summary prefix or a
 * manufacture-date code as if it were a serial bound.
 */
import { normalizeModel } from './normalize';

export interface SerialScope {
    /** Inclusive serial ranges, normalized. */
    serialRanges: Array<{ from: string; to: string }>;
    /** Serial opening characters the notice restricts to, normalized. */
    serialPrefixes: string[];
    /** Serial closing characters, when the notice states them ("ends with P"). */
    serialSuffixes: string[];
    /** Manufacture window, ISO dates (YYYY-MM-DD), when clearly stated. */
    manufactureFrom: string | null;
    manufactureTo: string | null;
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
    const d = day ? Number(day) : (endOfMonth ? new Date(Date.UTC(y, m, 0)).getUTCDate() : 1);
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
    for (const m of text.matchAll(/\b([A-Za-z0-9]{4,})\s*[-–—]\s*([A-Za-z0-9]{4,})\b/g)) {
        const [whole, from, to] = m;
        if (!(/[A-Za-z]/.test(from) && /\d/.test(from) && /[A-Za-z]/.test(to) && /\d/.test(to))) continue;
        const context = text.slice(Math.max(0, (m.index ?? 0) - 240), (m.index ?? 0) + whole.length + 40);
        if (!/serial/i.test(context)) continue;
        const range = { from: normalizeModel(from), to: normalizeModel(to) };
        if (isDateCodeToken(range.from) || isDateCodeToken(range.to)) {
            // A date-code span in serial context: the notice restricts by
            // manufacture date in a form we do not convert to a serial
            // bound, so the scope stays unknown rather than wrong.
            scope.unparsedSerialScope = true;
            continue;
        }
        if (range.from <= range.to && !scope.serialRanges.some((r) => r.from === range.from && r.to === range.to)) {
            scope.serialRanges.push(range);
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
            for (const token of m[1].split(/[,;]|\band\b|\bor\b/i)) {
                const t = token.trim().replace(/^["“']|["”']$/g, '').split(/\s+/)[0];
                if (/^[A-Za-z0-9]{1,6}$/.test(t) && t === t.toUpperCase()) {
                    const normalized = normalizeModel(t);
                    if (!scope.serialPrefixes.includes(normalized)) scope.serialPrefixes.push(normalized);
                }
            }
        }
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
    // "manufactured between March 19, 2025 and July 24, 2026".
    const window = text.match(
        /\b(?:manufactured|produced)\s+(?:from|between)\s+([A-Za-z]+)\s+(?:(\d{1,2}),?\s+)?(\d{4})\s+(?:through|to|and|until)\s+([A-Za-z]+)\s+(?:(\d{1,2}),?\s+)?(\d{4})/i,
    );
    if (window) {
        scope.manufactureFrom = parseMonthYear(window[1], window[2], window[3], false);
        scope.manufactureTo = parseMonthYear(window[4], window[5], window[6], true);
        if (scope.manufactureFrom && scope.manufactureTo && scope.manufactureFrom > scope.manufactureTo) {
            scope.manufactureFrom = null;
            scope.manufactureTo = null;
        }
    }

    const restrictsBySerial =
        /\bserial numbers?\s+beginning\s+as\s+follows\b/i.test(text)
        || /\bbeginning of (?:the )?serial number\b/i.test(text)
        || /\bonly (?:some|certain) serial\b/i.test(text)
        || /\bserial numbers?\s+(?:listed|below|in the (?:chart|table))\b/i.test(text)
        || /\bspecific serial numbers?\b/i.test(text)
        || /\bserial number ranges?\s+(?:are\s+)?included\b/i.test(text)
        || /\bfollowing models? and serial number ranges?\b/i.test(text);
    if (restrictsBySerial && scope.serialRanges.length === 0 && scope.serialPrefixes.length === 0 && !scope.unrestricted) {
        scope.unparsedSerialScope = true;
    }
    return scope;
}

