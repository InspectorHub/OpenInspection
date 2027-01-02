/**
 * Manufacture-window verdicts for recall scope classification, split
 * from `match-scope.ts`: how a stored manufacture window (or several)
 * reads against the plate's year, and how serial/manufacture verdicts
 * combine. Stored scope is JSON, so every guard here treats a
 * malformed stored value as undecidable, never as a decision.
 */
import type { SerialScope } from './extract';
import type { ScopeVerdict } from './match-scope';

export function isStoredRange(
    value: unknown, equalLength = false,
): value is { from: string; to: string } {
    if (!value || typeof value !== 'object') return false;
    const { from, to } = value as { from?: unknown; to?: unknown };
    return typeof from === 'string' && typeof to === 'string'
        && from.length > 0 && to.length > 0 && from <= to
        && (!equalLength || from.length === to.length);
}


/** A real calendar date in ISO form; stored JSON may carry neither. */
function isIsoDate(value: unknown): value is string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export interface ManufactureVerdict {
    verdict: ScopeVerdict;
    /** For an excluding verdict: the year falls after every window, or before every window. */
    direction?: 'after' | 'before';
    /** Last manufacture year any stated window covers; the "made after" bound. */
    scopeEndYear?: number;
}

function windowsVerdict(
    windows: Array<{ from: string; to: string }>,
    year: number | undefined,
    halfWindow: boolean,
): ManufactureVerdict {
    // Separate windows when the notice stated disjoint groups; the
    // outermost span alone would count the gap between groups as
    // covered. Older stored scopes carry only the single span.
    if (windows.length === 0) {
        // Half a stored window is a partial restriction, not none.
        return { verdict: halfWindow ? 'unknown' : 'unrestricted' };
    }
    // Validate every stored window before any of them decides:
    // extraction guarantees ordered real dates, but a reversed or
    // impossible stored window must read undecidable rather than
    // exclude a unit, and a malformed sibling window must not let a
    // valid one confirm on a scope that cannot be trusted whole.
    // The valid windows still carry their positive evidence,
    // though: one covering or overlapping the year reads
    // conflicting beside a malformed sibling, so an excluding
    // serial dimension cannot overrule it and drop the notice.
    const validWindows = windows.filter((w: unknown) => isStoredRange(w)
        && isIsoDate(w.from) && isIsoDate(w.to));
    const malformed = validWindows.length !== windows.length;
    const scopeEndYear = validWindows.length > 0
        ? Math.max(...validWindows.map((w) => Number(w.to.slice(0, 4))))
        : undefined;
    if (year === undefined) {
        return { verdict: 'unknown', ...(scopeEndYear ? { scopeEndYear } : {}) };
    }
    // A manufacture year names a whole calendar year, not a date. It
    // decides only when a window covers that entire year (in) or every
    // window misses it entirely (out). A window covering part of the
    // year — August to December, say — leaves the unit's month unknown,
    // so the verdict is conflicting however the years compare.
    const yearFrom = `${year}-01-01`;
    const yearTo = `${year}-12-31`;
    let overlaps = false;
    for (const w of validWindows) {
        if (w.from <= yearFrom && w.to >= yearTo) {
            return { verdict: malformed ? 'conflicting' : 'in', ...(scopeEndYear ? { scopeEndYear } : {}) };
        }
        if (w.from <= yearTo && w.to >= yearFrom) overlaps = true;
    }
    if (overlaps) return { verdict: 'conflicting', ...(scopeEndYear ? { scopeEndYear } : {}) };
    if (malformed) return { verdict: 'unknown', ...(scopeEndYear ? { scopeEndYear } : {}) };
    const direction = validWindows.every((w) => yearFrom > w.to) ? 'after'
        : validWindows.every((w) => yearTo < w.from) ? 'before' : undefined;
    return {
        verdict: 'out',
        ...(direction ? { direction } : {}),
        ...(scopeEndYear ? { scopeEndYear } : {}),
    };
}

export function manufactureVerdict(
    scope: SerialScope, year: number | undefined, model?: string | undefined,
): ManufactureVerdict {
    if (scope.manufactureWindows !== undefined
        && !Array.isArray(scope.manufactureWindows)) {
        return { verdict: 'unknown' };
    }
    const noticeWindows = scope.manufactureWindows
        && scope.manufactureWindows.length > 0
        ? scope.manufactureWindows
        : (scope.manufactureFrom && scope.manufactureTo
            ? [{ from: scope.manufactureFrom, to: scope.manufactureTo }]
            : []);
    const notice = windowsVerdict(
        noticeWindows, year,
        Boolean(scope.manufactureFrom || scope.manufactureTo),
    );
    // Per-model table windows (Health Canada) decide beside any
    // notice-wide window: another model's window must neither
    // confirm nor exclude this unit.
    const scopes = scope.modelSerialScopes;
    if (!scopes || typeof scopes !== 'object' || Array.isArray(scopes)) {
        return notice;
    }
    if (!model) return { verdict: 'unknown', ...(notice.scopeEndYear ? { scopeEndYear: notice.scopeEndYear } : {}) };
    const entry: unknown = scopes[model];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        return { verdict: 'unknown' };
    }
    const { manufactureWindows, manufactureUnparsed } = entry as {
        manufactureWindows?: unknown; manufactureUnparsed?: unknown;
    };
    if (manufactureWindows !== undefined && !Array.isArray(manufactureWindows)
        || manufactureUnparsed !== undefined
            && typeof manufactureUnparsed !== 'boolean') {
        return { verdict: 'unknown' };
    }
    if (manufactureUnparsed === true) {
        const own = Array.isArray(manufactureWindows)
            ? windowsVerdict(manufactureWindows, year, false)
            : { verdict: 'unknown' as ScopeVerdict };
        return {
            verdict: own.verdict === 'in' || own.verdict === 'conflicting'
                ? 'conflicting' : 'unknown',
            ...(own.scopeEndYear ?? notice.scopeEndYear
                ? { scopeEndYear: own.scopeEndYear ?? notice.scopeEndYear } : {}),
        };
    }
    if (!Array.isArray(manufactureWindows) || manufactureWindows.length === 0) {
        return notice;
    }
    const own = windowsVerdict(manufactureWindows, year, false);
    const verdict = combineVerdicts(notice.verdict, own.verdict);
    const scopeEndYear = own.scopeEndYear ?? notice.scopeEndYear;
    return {
        verdict,
        ...(verdict === 'out' && own.verdict === 'out' && own.direction
            ? { direction: own.direction }
            : verdict === 'out' && notice.direction
                ? { direction: notice.direction } : {}),
        ...(scopeEndYear ? { scopeEndYear } : {}),
    };
}

export function combineVerdicts(a: ScopeVerdict, b: ScopeVerdict): ScopeVerdict {
    // Partial positive evidence is never overruled: a dimension that
    // partly includes the unit keeps the notice possible however the
    // other dimension reads.
    // Conflicting stays conflicting through combination: mapping it
    // to unknown would let a later excluding dimension drop a notice
    // the partial evidence partly includes.
    if (a === 'conflicting' || b === 'conflicting') return 'conflicting';
    if (a === 'out' || b === 'out') {
        // One dimension excludes, the other includes: the plate data
        // contradicts itself (or our parse does). Possible, not a verdict.
        return a === 'in' || b === 'in' ? 'unknown' : 'out';
    }
    // One dimension includes and the other cannot be decided: the
    // undecidable dimension could still exclude this unit, so the
    // verdict is possible, never definite.
    if (a === 'unknown' || b === 'unknown') return 'unknown';
    if (a === 'in' || b === 'in') return 'in';
    return 'unrestricted';
}

/**
 * Stored scope keeps the manufacture windows and the serial
 * restriction as separate lists, with no record of which window
 * pairs with which serial group. When a notice states several
 * manufacture windows alongside a serial restriction, the two may
 * come from different stated groups: a serial inside the range and
 * a year inside one window can still be a cross-group combination
 * the notice never included. The pairing is unknowable from the
 * stored shape, so that combination reads possible, never definite.
 * A single window has no pairing to lose, and multiple windows
 * without a serial restriction decide on the year alone, so both
 * are unchanged.
 *
 * Adjacent or overlapping stated windows merge into one stored span
 * for date coverage, so the stored window list alone no longer
 * shows that several were stated. The extractor therefore also
 * stores the stated count, and this guard keys off it. A legacy
 * stored scope without the count falls back to the stored window
 * list, exactly as before. A malformed stored count is
 * undecidable, like any malformed stored scope: it never lets a
 * definite recall rest on a scope that cannot be trusted whole.
 */
export function pairingUnknowable(
    scope: SerialScope, model?: string | undefined,
): boolean {
    // Several windows on one model's rows beside its serial ranges:
    // which window pairs with which range is not stored.
    const entry = model && scope.modelSerialScopes
        && typeof scope.modelSerialScopes === 'object'
        ? scope.modelSerialScopes[model] : undefined;
    if (entry && Array.isArray(entry.manufactureWindows)
        && entry.manufactureWindows.length > 1
        && Array.isArray(entry.ranges) && entry.ranges.length > 0) {
        return true;
    }
    const stated = scope.statedManufactureWindowCount;
    if (stated !== undefined
        && (typeof stated !== 'number' || !Number.isInteger(stated) || stated < 1)) {
        return true;
    }
    const storedWindows = Array.isArray(scope.manufactureWindows)
        ? scope.manufactureWindows.length
        : 0;
    if (Math.max(stated ?? 0, storedWindows) <= 1) return false;
    return [scope.serialRanges, scope.serialPrefixes,
        scope.serialPrefixRanges, scope.serialSuffixes]
        .some((dimension) => Array.isArray(dimension) && dimension.length > 0);
}

