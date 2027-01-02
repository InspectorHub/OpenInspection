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
import { extractSerialRanges, isDateCodeToken } from './serial-ranges';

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
    /**
     * How many distinct manufacture windows the notice stated, before
     * overlapping or contiguous ones merged for date coverage.
     * Present only when more than one distinct window was stated.
     * Merging adjacent windows into one span must not erase that
     * several were stated: beside a serial restriction, matching
     * cannot pair a window with a serial group, and the merged span
     * alone would read as a single window with no pairing to lose.
     */
    statedManufactureWindowCount?: number;
    /**
     * Per-model serial scope when the notice states ranges per model row
     * (Health Canada model tables): normalized model -> that model's own
     * ranges. The notice-wide fields above are the union across models
     * and must not decide a unit whose model has its own entry — another
     * model's range would confirm a unit this model's range excludes.
     * `unrestricted` per model means its rows state no restriction;
     * `unparsed` means a stated restriction could not be read.
     */
    modelSerialScopes?: Record<string, {
        ranges: Array<{ from: string; to: string }>;
        unrestricted: boolean;
        unparsed: boolean;
        /** Manufacture windows stated on this model's table rows. */
        manufactureWindows?: Array<{ from: string; to: string }>;
        /** A manufacture restriction on this model's rows could not be read. */
        manufactureUnparsed?: boolean;
    }>;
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
    const monthKey = month.toLowerCase();
    const m = Object.hasOwn(MONTHS, monthKey) ? MONTHS[monthKey] : undefined;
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

export function extractSerialScope(description: string): SerialScope {
    const text = description.replace(/\s+/g, ' ');
    const scope: SerialScope = {
        serialRanges: [], serialPrefixes: [], serialSuffixes: [],
        manufactureFrom: null, manufactureTo: null,
        unrestricted: false, unparsedSerialScope: false,
    };

    if (/\ball serial numbers?\s+(?:are\s+)?included\b/i.test(text)) scope.unrestricted = true;

    extractSerialRanges(text, scope);

    // Prefix intervals: "serial numbers beginning with 16304 through
    // 16324", also with placeholder suffixes ("starting with 0609xxxxx
    // through 0727xxxxx" — the stated opening characters are the
    // interval). Read before the plain prefix lists, which would
    // otherwise keep only the first prefix and exclude the rest.
    const prefixRangeStarts: string[] = [];
    for (const m of text.matchAll(
        /serial(?: numbers?|s)\s+(?:beginning with|begin with|starting with|starts with|beginning)\s+(?:prefixes?\s+)?([A-Za-z0-9]{2,6}?)(?:[xX]{2,})?\s+(?:through|to)\s+(?:and\s+including\s+)?([A-Za-z0-9]{2,6}?)(?:[xX]{2,})?\b/gi,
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
        /serial(?: numbers?|s)\s+(?:beginning with|begin with|starting with|starts with)\s+(?:prefixes?\s+)?([^.]{1,300})/gi,
        // "serial numbers beginning 0712, 0801, and 0802" (no "with").
        /serial(?: numbers?|s)\s+beginning\s+(?=\d)([^.]{1,200})/gi,
        /serial(?: numbers?|s)[^:.]{0,80}begin with one of the following[^:]{0,60}:\s*([^.]{1,300})/gi,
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
                const cleaned = token.trim().replace(/^["“']|["”']$/g, '');
                // Worded interval inside the list: "0905 through 0907"
                // is a prefix range, not the lone prefix 0905.
                const worded = /^([A-Za-z0-9]{1,6})\s+(?:through|to)\s+([A-Za-z0-9]{1,6})\b/i
                    .exec(cleaned);
                const t = worded
                    ? `${worded[1]}-${worded[2]}` : cleaned.split(/\s+/)[0];
                // A digit-bearing remainder this token cut would drop
                // ("0905 0907") must not let parsed prefixes exclude.
                if (!worded && /\d/.test(cleaned.slice(t.length))) {
                    scope.unparsedSerialScope = true;
                }
                // A range token inside a prefix list ("0905-0907") is
                // a prefix interval, not a token to drop: dropping it
                // would let the parsed prefixes exclude covered units.
                const range = /^([A-Za-z0-9]{1,6})\s*(?:-|–|—)\s*([A-Za-z0-9]{1,6})$/.exec(t);
                if (range && /\d/.test(range[1]) && /\d/.test(range[2])) {
                    const from = normalizeModel(range[1]);
                    const to = normalizeModel(range[2]);
                    if (from.length === to.length && from <= to
                        && !isDateCodeToken(from) && !isDateCodeToken(to)) {
                        scope.serialPrefixRanges ??= [];
                        if (!scope.serialPrefixRanges.some(
                            (r) => r.from === from && r.to === to)) {
                            scope.serialPrefixRanges.push({ from, to });
                        }
                    } else {
                        scope.unparsedSerialScope = true;
                    }
                    continue;
                }
                if (/^[A-Za-z0-9]{1,6}$/.test(t) && t === t.toUpperCase()) {
                    const normalized = normalizeModel(t);
                    if (!scope.serialPrefixes.includes(normalized)) scope.serialPrefixes.push(normalized);
                } else if (range || (/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(t)
                    && /\d/.test(t))) {
                    // A digit-bearing list token this parser cannot
                    // represent: the parsed prefixes must not exclude
                    // units the omitted token may cover.
                    scope.unparsedSerialScope = true;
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
        // Date coverage is the merged union either way; the stated
        // count is kept separately so a merge cannot hide that
        // several windows were stated (see the field's comment).
        if (windows.length > 1) scope.statedManufactureWindowCount = windows.length;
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
