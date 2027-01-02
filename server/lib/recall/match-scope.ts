/**
 * Tier classification for one recall candidate: the serial and
 * manufacture scope verdicts, and how they combine with the match
 * strength candidate retrieval found. Split from `match.ts`, which
 * owns retrieval; this file owns what a retrieved notice means for
 * the unit on the plate.
 */
import type { RecallRow } from '../db/schema/recall';
import {
    fuelCompatible, normalizeSerial, noticeFuels,
    type EquipmentType, type FuelKind,
} from './normalize';
import type { SerialScope } from './extract';

/**
 * @declarationEmit Exported so the emitted `.d.ts` can NAME it: it is the
 * `match` type of `RecallNotice` in the exported `RecallCheckResult`.
 */
export type NoticeMatch = 'model' | 'model_family' | 'brand';

/**
 * `unknown` is missing or unreadable evidence; `conflicting` is
 * partial positive evidence (one serial dimension includes the unit
 * while another misses it, or a manufacture year partly overlaps its
 * window). The distinction decides combination: an excluding
 * dimension may overrule missing evidence, never positive evidence.
 */
type ScopeVerdict = 'in' | 'out' | 'unknown' | 'conflicting' | 'unrestricted';

/**
 * Stored scope is JSON: extraction guarantees these shapes, but a
 * malformed stored value must read as undecidable, never crash the
 * check or decide it. The guards take `unknown` because the stored
 * value, not the declared type, is what is being checked.
 */
function isStoredRange(
    value: unknown, equalLength = false,
): value is { from: string; to: string } {
    if (!value || typeof value !== 'object') return false;
    const { from, to } = value as { from?: unknown; to?: unknown };
    return typeof from === 'string' && typeof to === 'string'
        && from.length > 0 && to.length > 0 && from <= to
        && (!equalLength || from.length === to.length);
}

function isStoredToken(value: unknown): value is string {
    return typeof value === 'string' && value.length > 0;
}

function serialVerdict(scope: SerialScope, serial: string | undefined): ScopeVerdict {
    const ranges = scope.serialRanges;
    const prefixes = scope.serialPrefixes;
    const prefixRanges = scope.serialPrefixRanges ?? [];
    const suffixes = scope.serialSuffixes;
    if (!Array.isArray(ranges) || !Array.isArray(prefixes)
        || !Array.isArray(prefixRanges) || !Array.isArray(suffixes)) {
        return 'unknown';
    }
    const hasSerialScope = ranges.length > 0 || prefixes.length > 0
        || prefixRanges.length > 0 || suffixes.length > 0;
    if (!hasSerialScope) return scope.unparsedSerialScope ? 'unknown' : 'unrestricted';
    if (!serial) return 'unknown';
    const rangesValid = ranges.every((r) => isStoredRange(r));
    const prefixesValid = prefixes.every(isStoredToken);
    const prefixRangesValid = prefixRanges.every((r) => isStoredRange(r, true));
    const suffixesValid = suffixes.every(isStoredToken);
    const malformed = !rangesValid || !prefixesValid || !prefixRangesValid || !suffixesValid;
    const normalized = normalizeSerial(serial);
    // Each parsed dimension votes on its own: the serial ranges, the
    // opening characters (stated prefixes and prefix intervals are
    // alternatives for the same opening), and the closing characters.
    // A notice can carry several dimensions for different groups, so
    // they may be alternatives rather than one combined restriction:
    // a definite recall needs every dimension to include the unit, an
    // exclusion needs every dimension to miss it, and disagreement
    // between dimensions is conflicting. A malformed dimension does
    // not vote; its well-formed siblings still can.
    const dimensions: boolean[] = [];
    // String order matches serial order only at equal width: a
    // range whose bounds differ in length from the serial (or from
    // each other) cannot be compared with it, so it gives no vote
    // and leaves the verdict undecidable rather than confirming or
    // excluding on a comparison that does not mean what it reads.
    let rangeUndecidable = false;
    let rangeHit = false;
    if (ranges.length > 0 && rangesValid) {
        for (const r of ranges) {
            if (r.from.length !== normalized.length
                || r.to.length !== normalized.length) {
                rangeUndecidable = true;
            } else if (normalized >= r.from && normalized <= r.to) {
                rangeHit = true;
            }
        }
        if (rangeHit) dimensions.push(true);
        else if (!rangeUndecidable) dimensions.push(false);
    }
    if ((prefixes.length > 0 && prefixesValid)
        || (prefixRanges.length > 0 && prefixRangesValid)) {
        dimensions.push((prefixesValid && prefixes.some((p) => normalized.startsWith(p)))
            || (prefixRangesValid && prefixRanges.some((r) => {
                const opening = normalized.slice(0, r.from.length);
                return opening.length === r.from.length && opening >= r.from && opening <= r.to;
            })));
    }
    if (suffixes.length > 0 && suffixesValid) {
        dimensions.push(suffixes.some((s) => normalized.endsWith(s)));
    }
    // Part of the restriction is unparsed, or part of the stored
    // scope is malformed. That remainder could still exclude a serial
    // the parsed part includes, and could include one the parsed part
    // excludes, so neither a definite recall nor a serial exclusion
    // may rest on the parsed part alone. Positive parsed evidence is
    // still positive evidence, though: it reads conflicting, so an
    // excluding manufacture dimension cannot overrule it either.
    if (scope.unparsedSerialScope || malformed
        || (rangeUndecidable && !rangeHit)) {
        return dimensions.some(Boolean) ? 'conflicting' : 'unknown';
    }
    if (dimensions.every(Boolean)) return 'in';
    if (dimensions.every((hit) => !hit)) return 'out';
    return 'conflicting';
}

/** A real calendar date in ISO form; stored JSON may carry neither. */
function isIsoDate(value: unknown): value is string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

interface ManufactureVerdict {
    verdict: ScopeVerdict;
    /** For an excluding verdict: the year falls after every window, or before every window. */
    direction?: 'after' | 'before';
    /** Last manufacture year any stated window covers; the "made after" bound. */
    scopeEndYear?: number;
}

function manufactureVerdict(scope: SerialScope, year: number | undefined): ManufactureVerdict {
    // Separate windows when the notice stated disjoint groups; the
    // outermost span alone would count the gap between groups as
    // covered. Older stored scopes carry only the single span.
    if (scope.manufactureWindows !== undefined
        && !Array.isArray(scope.manufactureWindows)) {
        return { verdict: 'unknown' };
    }
    const windows = scope.manufactureWindows && scope.manufactureWindows.length > 0
        ? scope.manufactureWindows
        : (scope.manufactureFrom && scope.manufactureTo
            ? [{ from: scope.manufactureFrom, to: scope.manufactureTo }]
            : []);
    if (windows.length === 0) {
        // Half a stored window is a partial restriction, not none.
        return { verdict: scope.manufactureFrom || scope.manufactureTo ? 'unknown' : 'unrestricted' };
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

function combineVerdicts(a: ScopeVerdict, b: ScopeVerdict): ScopeVerdict {
    // Partial positive evidence is never overruled: a dimension that
    // partly includes the unit keeps the notice possible however the
    // other dimension reads.
    if (a === 'conflicting' || b === 'conflicting') return 'unknown';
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
function pairingUnknowable(scope: SerialScope): boolean {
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

/**
 * Why a notice landed where it did, in words the panel can act on: a
 * quiet notice names its exclusion, a possible notice names what would
 * decide it. Absent on a definite recall, which needs no why.
 */
export type NoticeReason =
    | 'serial_out_of_range' | 'made_after_notice' | 'made_before_notice'
    | 'fuel_mismatch' | 'type_mismatch' | 'equipment_type_unknown'
    | 'model_family' | 'brand_same_type'
    | 'serial_unknown' | 'manufacture_year_unknown' | 'scope_undecidable';

interface ClassifiedNotice {
    row: RecallRow;
    match: NoticeMatch;
    /** recall = definite, possible = needs a human, quiet = not a finding for this unit. */
    level: 'recall' | 'possible' | 'quiet';
    reason?: NoticeReason;
    /**
     * A brand-only quiet notice suppresses the "no recalls found"
     * conclusion (the type question is still open, or another type's
     * notices say nothing about this unit). A notice the plate data
     * positively excludes does not: it is shown with its reason beside
     * the none conclusion it supports.
     */
    suppressNone?: boolean;
    /** Last manufacture year the notice scope covers, when it states one. */
    scopeEndYear?: number;
}

/** Product name/type texts from stored products JSON; null when unreadable. */
function productTexts(row: RecallRow): { types: string[]; texts: string[] } | null {
    try {
        const products: unknown = JSON.parse(row.productsJson);
        if (!Array.isArray(products)
            || !products.every((p: unknown) => !!p && typeof p === 'object'
                && ((p as { equipmentTypes?: unknown }).equipmentTypes === undefined
                    || Array.isArray((p as { equipmentTypes?: unknown }).equipmentTypes)))) {
            return null;
        }
        const rows = products as Array<{ name?: unknown; type?: unknown; equipmentTypes?: string[] }>;
        return {
            types: [...new Set(rows.flatMap((p) => p.equipmentTypes ?? []))],
            texts: rows.flatMap((p) => [p.name, p.type])
                .filter((t): t is string => typeof t === 'string'),
        };
    } catch { return null; }
}

function fuelExcluded(row: RecallRow, fuel: FuelKind | null): boolean {
    if (fuel === null) return false;
    const products = productTexts(row);
    if (!products) return false;
    return !fuelCompatible(fuel, noticeFuels(row.title, products.texts));
}

/** The manufacture scope end year a stored scope states, when readable. */
function scopeEndYearOf(scope: SerialScope): number | undefined {
    return manufactureVerdict(scope, undefined).scopeEndYear;
}

/** Pure tier classification for one candidate notice. */
export function classifyNotice(
    row: RecallRow,
    match: NoticeMatch,
    input: {
        serial?: string | undefined;
        manufactureYear?: number | undefined;
        equipmentType: EquipmentType | null;
        fuel?: FuelKind | null;
    },
): ClassifiedNotice {
    const fuel = input.fuel ?? null;
    if (match === 'brand') {
        const products = productTexts(row);
        const types = products?.types ?? null;
        if (fuelExcluded(row, fuel)) {
            return { row, match, level: 'quiet', reason: 'fuel_mismatch' };
        }
        // Unreadable stored products leave the equipment type
        // undecidable: possible when a type was given, never the
        // quiet off-type reading an empty type list would produce.
        const sameType = input.equipmentType !== null
            && (types === null || types.includes(input.equipmentType));
        if (sameType) {
            return {
                row, match, level: 'possible',
                reason: types === null ? 'scope_undecidable' : 'brand_same_type',
            };
        }
        return {
            row, match, level: 'quiet', suppressNone: true,
            reason: input.equipmentType === null
                ? 'equipment_type_unknown' : 'type_mismatch',
        };
    }
    if (fuelExcluded(row, fuel)) {
        return { row, match, level: 'quiet', reason: 'fuel_mismatch' };
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(row.serialRangesJson);
    } catch {
        return { row, match, level: 'possible', reason: 'scope_undecidable' };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { row, match, level: 'possible', reason: 'scope_undecidable' };
    }
    const scope = parsed as SerialScope;
    const scopeEndYear = scopeEndYearOf(scope);
    const endYear = scopeEndYear ? { scopeEndYear } : {};
    if (match === 'model_family') {
        return { row, match, level: 'possible', reason: 'model_family', ...endYear };
    }
    const serial = serialVerdict(scope, input.serial);
    const manufacture = manufactureVerdict(scope, input.manufactureYear);
    const verdict = combineVerdicts(serial, manufacture.verdict);
    if (verdict === 'out') {
        const reason: NoticeReason = manufacture.verdict === 'out'
            && manufacture.direction === 'after'
            ? 'made_after_notice'
            : manufacture.verdict === 'out' && manufacture.direction === 'before'
                ? 'made_before_notice'
                : 'serial_out_of_range';
        return { row, match, level: 'quiet', reason, ...endYear };
    }
    if (verdict === 'unknown' || pairingUnknowable(scope)) {
        // Name the missing evidence the inspector could still supply;
        // anything else is a scope the stored parse cannot decide.
        const hasSerialScope = [scope.serialRanges, scope.serialPrefixes,
            scope.serialPrefixRanges, scope.serialSuffixes]
            .some((dimension) => Array.isArray(dimension) && dimension.length > 0);
        const reason: NoticeReason = !input.serial && hasSerialScope
            && !scope.unparsedSerialScope
            ? 'serial_unknown'
            : input.manufactureYear === undefined && scopeEndYear !== undefined
                ? 'manufacture_year_unknown'
                : 'scope_undecidable';
        return { row, match, level: 'possible', reason, ...endYear };
    }
    return { row, match, level: 'recall', ...endYear };
}
