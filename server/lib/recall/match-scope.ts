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
import {
    combineVerdicts, isStoredRange, manufactureVerdict, pairingUnknowable,
} from './match-manufacture';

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
export type ScopeVerdict = 'in' | 'out' | 'unknown' | 'conflicting' | 'unrestricted';

/**
 * Stored scope is JSON: extraction guarantees these shapes, but a
 * malformed stored value must read as undecidable, never crash the
 * check or decide it. The guards take `unknown` because the stored
 * value, not the declared type, is what is being checked.
 */
function isStoredToken(value: unknown): value is string {
    return typeof value === 'string' && value.length > 0;
}

/**
 * The verdict from a per-model serial scope (Health Canada model
 * tables): this model's own ranges decide, never another model's.
 * Malformed stored entries read unknown, like every stored scope.
 */
function modelSerialVerdict(
    scope: SerialScope, model: string | undefined, serial: string | undefined,
): ScopeVerdict | null {
    const scopes = scope.modelSerialScopes;
    if (!scopes || typeof scopes !== 'object' || Array.isArray(scopes)) return null;
    if (!model) return 'unknown';
    const entry: unknown = scopes[model];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return 'unknown';
    const { ranges, unrestricted, unparsed } = entry as {
        ranges?: unknown; unrestricted?: unknown; unparsed?: unknown;
    };
    if (!Array.isArray(ranges) || typeof unrestricted !== 'boolean'
        || typeof unparsed !== 'boolean'
        || !ranges.every((r) => isStoredRange(r))) {
        return 'unknown';
    }
    if (ranges.length === 0) {
        if (unparsed) return 'unknown';
        return unrestricted ? 'unrestricted' : 'unknown';
    }
    if (!serial) return 'unknown';
    const normalized = normalizeSerial(serial);
    let undecidable = false;
    let hit = false;
    for (const r of ranges as Array<{ from: string; to: string }>) {
        if (r.from.length !== normalized.length
            || r.to.length !== normalized.length) {
            undecidable = true;
        } else if (normalized >= r.from && normalized <= r.to) {
            hit = true;
        }
    }
    // An unparsed remainder for this model could still exclude a serial
    // the parsed ranges include, and include one they exclude.
    if (unparsed || (undecidable && !hit)) return hit ? 'conflicting' : 'unknown';
    return hit ? 'in' : 'out';
}

function serialVerdict(
    scope: SerialScope, serial: string | undefined, model?: string | undefined,
): ScopeVerdict {
    const perModel = modelSerialVerdict(scope, model, serial);
    if (perModel !== null) {
        // A notice-wide unparsed remainder beside per-model scopes is a
        // restriction that could not be attributed to a model: it could
        // exclude a serial this model's ranges include and include one
        // they exclude, so no definite verdict rests on the table alone.
        if (scope.unparsedSerialScope) {
            return perModel === 'in' || perModel === 'conflicting'
                ? 'conflicting' : 'unknown';
        }
        return perModel;
    }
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

/**
 * Why a notice landed where it did, in words the panel can act on: a
 * quiet notice names its exclusion, a possible notice names what would
 * decide it. Absent on a definite recall, which needs no why.
 */
export type NoticeReason =
    | 'serial_out_of_range' | 'made_after_notice' | 'made_before_notice'
    | 'fuel_mismatch' | 'type_mismatch' | 'equipment_type_unknown'
    | 'model_family' | 'brand_same_type'
    | 'serial_unknown' | 'manufacture_year_unknown' | 'scope_undecidable'
    | 'manufacture_out_of_scope';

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
    /** The recorded serial falls inside the notice's serial scope. */
    serialInScope?: boolean;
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

function fuelExcluded(row: RecallRow, fuel: readonly FuelKind[]): boolean {
    if (fuel.length === 0) return false;
    const products = productTexts(row);
    if (!products) return false;
    return !fuelCompatible(fuel, noticeFuels(row.title, products.texts));
}

/** The manufacture scope end year a stored scope states, when readable. */
function scopeEndYearOf(
    scope: SerialScope, model?: string | undefined,
): number | undefined {
    return manufactureVerdict(scope, undefined, model).scopeEndYear;
}

/** Pure tier classification for one candidate notice. */
export function classifyNotice(
    row: RecallRow,
    match: NoticeMatch,
    input: {
        /** Normalized plate model; decides per-model serial scopes. */
        model?: string | undefined;
        serial?: string | undefined;
        manufactureYear?: number | undefined;
        equipmentType: EquipmentType | null;
        fuel?: readonly FuelKind[] | null;
    },
): ClassifiedNotice {
    const fuel = input.fuel ?? [];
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
    const scopeEndYear = scopeEndYearOf(scope, input.model);
    const endYear = scopeEndYear ? { scopeEndYear } : {};
    if (match === 'model_family') {
        return { row, match, level: 'possible', reason: 'model_family', ...endYear };
    }
    const serial = serialVerdict(scope, input.serial, input.model);
    const manufacture = manufactureVerdict(scope, input.manufactureYear, input.model);
    const verdict = combineVerdicts(serial, manufacture.verdict);
    const serialInScope = serial === 'in' || serial === 'conflicting'
        ? { serialInScope: true } : {};
    if (verdict === 'out') {
        const reason: NoticeReason = manufacture.verdict === 'out'
            && manufacture.direction === 'after'
            ? 'made_after_notice'
            : manufacture.verdict === 'out' && manufacture.direction === 'before'
                ? 'made_before_notice'
                : manufacture.verdict === 'out'
                    // Between stated windows: outside the manufacture
                    // scope, with no serial restriction to blame.
                    ? 'manufacture_out_of_scope'
                    : 'serial_out_of_range';
        return { row, match, level: 'quiet', reason, ...endYear, ...serialInScope };
    }
    if (verdict === 'unknown' || verdict === 'conflicting' || pairingUnknowable(scope, input.model)) {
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
        return { row, match, level: 'possible', reason, ...endYear, ...serialInScope };
    }
    return { row, match, level: 'recall', ...endYear, ...serialInScope };
}
