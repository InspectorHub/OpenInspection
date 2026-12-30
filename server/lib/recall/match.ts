/**
 * Recall matching: one nameplate (brand/model/serial/year/type) against the
 * local library, answered in tiers.
 *
 *  - `recall` — the notice names this exact model and the serial/date scope
 *    either does not restrict or includes this unit.
 *  - `possible` — a model-family hit, an exact model whose scope cannot be
 *    decided from the plate (unparsed restriction, or no serial/year to
 *    test against a parsed one), or a brand hit on the same equipment type.
 *  - `quiet` — only brand hits, none on this equipment type. Not a finding;
 *    the UI shows at most a count.
 *  - `none` — no hits at all. Wording is "no matching notice found as of
 *    <date>", never "safe".
 *  - `unavailable` — the library has never synced. No conclusion is offered.
 *
 * Candidate retrieval is index-driven and small by construction: exact model
 * lookup, model-prefix range, stored-prefix IN list, manufacturer lookup —
 * each capped — then one recall-row fetch for the union. That is what keeps
 * the HTTP check inside the same 10 ms Free CPU ceiling the sync respects.
 */
import {
    and, desc, eq, gte, inArray, like, lt, ne, notInArray, or, sql,
} from 'drizzle-orm';
import { recalls, recallModels, recallManufacturers, type RecallRow } from '../db/schema/recall';
import type { AppDrizzle } from '../route-helpers';
import {
    normalizeBrand, normalizeEquipmentType, normalizeModel, normalizeSerial,
    type EquipmentType,
} from './normalize';
import type { SerialScope } from './extract';
import { readSyncState } from './sync';

/**
 * @declarationEmit Exported so the emitted `.d.ts` can NAME it: it is the
 * `tier` type of the exported `RecallCheckResult`.
 */
export type RecallTier = 'recall' | 'possible' | 'none' | 'quiet' | 'unavailable';
/**
 * @declarationEmit Exported so the emitted `.d.ts` can NAME it: it is the
 * `match` type of `RecallNotice` in the exported `RecallCheckResult`.
 */
export type NoticeMatch = 'model' | 'model_family' | 'brand';

export interface RecallCheckInput {
    brand: string;
    model: string;
    serial?: string | undefined;
    equipmentType?: string | undefined;
    manufactureYear?: number | undefined;
}

/**
 * @declarationEmit Exported so the emitted `.d.ts` can NAME it: it is the
 * element type of `notices` in the exported `RecallCheckResult`.
 */
export interface RecallNotice {
    id: string;
    number: string | null;
    title: string;
    date: string | null;
    hazard: string | null;
    remedy: string | null;
    url: string | null;
    match: NoticeMatch;
}

export interface RecallCheckResult {
    tier: RecallTier;
    /** ISO timestamp of the last successful sync (or seed snapshot); null when unavailable. */
    dataAsOf: string | null;
    /** Last success is over 3 days old: recall/possible still report, "none" must not be offered as a clean bill. */
    stale: boolean;
    notices: RecallNotice[];
}

const MAX_NOTICES = 10;
const MAX_CANDIDATES = 50;
const STALE_AFTER_MS = 3 * 24 * 60 * 60 * 1000;
/**
 * Shortest shared prefix that counts as a model family. Below this, prefix
 * collisions are brand-series noise ("GE", "RF"), not a family. Explicit
 * notice-stated prefixes (match_kind='prefix') are exempt: the notice itself
 * defined the family, however short ("beginning with PB").
 */
const MIN_FAMILY_PREFIX = 5;

type ScopeVerdict = 'in' | 'out' | 'unknown' | 'unrestricted';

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
    // Part of the restriction is in a form we could not parse. That
    // remainder could still exclude a serial the parsed part includes,
    // and could include one the parsed part excludes, so neither a
    // definite recall nor an exclusion may rest on the parsed part alone.
    if (scope.unparsedSerialScope) return 'unknown';
    const malformed = !ranges.every((r) => isStoredRange(r))
        || !prefixes.every(isStoredToken)
        || !prefixRanges.every((r) => isStoredRange(r, true))
        || !suffixes.every(isStoredToken);
    if (malformed) return 'unknown';
    const normalized = normalizeSerial(serial);
    // Each parsed dimension votes on its own: the serial ranges, the
    // opening characters (stated prefixes and prefix intervals are
    // alternatives for the same opening), and the closing characters.
    // A notice can carry several dimensions for different groups, so
    // they may be alternatives rather than one combined restriction:
    // a definite recall needs every dimension to include the unit, an
    // exclusion needs every dimension to miss it, and disagreement
    // between dimensions is undecidable.
    const dimensions: boolean[] = [];
    if (ranges.length > 0) {
        dimensions.push(ranges.some((r) => normalized >= r.from && normalized <= r.to));
    }
    if (prefixes.length > 0 || prefixRanges.length > 0) {
        dimensions.push(prefixes.some((p) => normalized.startsWith(p))
            || prefixRanges.some((r) => {
                const opening = normalized.slice(0, r.from.length);
                return opening.length === r.from.length && opening >= r.from && opening <= r.to;
            }));
    }
    if (suffixes.length > 0) {
        dimensions.push(suffixes.some((s) => normalized.endsWith(s)));
    }
    if (dimensions.every(Boolean)) return 'in';
    if (dimensions.every((hit) => !hit)) return 'out';
    return 'unknown';
}

/** A real calendar date in ISO form; stored JSON may carry neither. */
function isIsoDate(value: unknown): value is string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function manufactureVerdict(scope: SerialScope, year: number | undefined): ScopeVerdict {
    // Separate windows when the notice stated disjoint groups; the
    // outermost span alone would count the gap between groups as
    // covered. Older stored scopes carry only the single span.
    if (scope.manufactureWindows !== undefined
        && !Array.isArray(scope.manufactureWindows)) {
        return 'unknown';
    }
    const windows = scope.manufactureWindows && scope.manufactureWindows.length > 0
        ? scope.manufactureWindows
        : (scope.manufactureFrom && scope.manufactureTo
            ? [{ from: scope.manufactureFrom, to: scope.manufactureTo }]
            : []);
    if (windows.length === 0) {
        // Half a stored window is a partial restriction, not none.
        return scope.manufactureFrom || scope.manufactureTo ? 'unknown' : 'unrestricted';
    }
    // Validate every stored window before any of them decides:
    // extraction guarantees ordered real dates, but a reversed or
    // impossible stored window must read undecidable rather than
    // exclude a unit, and a malformed sibling window must not let a
    // valid one confirm on a scope that cannot be trusted whole.
    if (!windows.every((w: unknown) => isStoredRange(w)
        && isIsoDate(w.from) && isIsoDate(w.to))) {
        return 'unknown';
    }
    if (year === undefined) return 'unknown';
    // A manufacture year names a whole calendar year, not a date. It
    // decides only when a window covers that entire year (in) or every
    // window misses it entirely (out). A window covering part of the
    // year — August to December, say — leaves the unit's month unknown,
    // so the verdict is unknown however the years compare.
    const yearFrom = `${year}-01-01`;
    const yearTo = `${year}-12-31`;
    let overlaps = false;
    for (const w of windows) {
        if (w.from <= yearFrom && w.to >= yearTo) return 'in';
        if (w.from <= yearTo && w.to >= yearFrom) overlaps = true;
    }
    return overlaps ? 'unknown' : 'out';
}

function combineVerdicts(a: ScopeVerdict, b: ScopeVerdict): ScopeVerdict {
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

interface ClassifiedNotice {
    row: RecallRow;
    match: NoticeMatch;
    /** recall = definite, possible = needs a human, quiet = brand-only off-type, excluded = scope rules it out. */
    level: 'recall' | 'possible' | 'quiet' | 'excluded';
}

/** Pure tier classification for one candidate notice. */
function classifyNotice(
    row: RecallRow,
    match: NoticeMatch,
    input: { serial?: string | undefined; manufactureYear?: number | undefined; equipmentType: EquipmentType | null },
): ClassifiedNotice {
    if (match === 'brand') {
        let types: string[] | null;
        try {
            const products: unknown = JSON.parse(row.productsJson);
            types = Array.isArray(products)
                && products.every((p: unknown) => !!p && typeof p === 'object'
                    && ((p as { equipmentTypes?: unknown }).equipmentTypes === undefined
                        || Array.isArray((p as { equipmentTypes?: unknown }).equipmentTypes)))
                ? [...new Set((products as Array<{ equipmentTypes?: string[] }>)
                    .flatMap((p) => p.equipmentTypes ?? []))]
                : null;
        } catch { types = null; }
        // Unreadable stored products leave the equipment type
        // undecidable: possible when a type was given, never the
        // quiet off-type reading an empty type list would produce.
        const sameType = input.equipmentType !== null
            && (types === null || types.includes(input.equipmentType));
        return { row, match, level: sameType ? 'possible' : 'quiet' };
    }
    if (match === 'model_family') {
        return { row, match, level: 'possible' };
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(row.serialRangesJson);
    } catch {
        return { row, match, level: 'possible' };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { row, match, level: 'possible' };
    }
    const scope = parsed as SerialScope;
    const verdict = combineVerdicts(
        serialVerdict(scope, input.serial),
        manufactureVerdict(scope, input.manufactureYear),
    );
    if (verdict === 'out') return { row, match, level: 'excluded' };
    if (verdict === 'unknown') return { row, match, level: 'possible' };
    return { row, match, level: 'recall' };
}

/** Exclusive upper bound for a prefix range scan over [A-Z0-9] strings. */
function prefixUpperBound(prefix: string): string {
    return `${prefix.slice(0, -1)}${String.fromCharCode(prefix.charCodeAt(prefix.length - 1) + 1)}`;
}

export async function checkRecalls(
    db: AppDrizzle, input: RecallCheckInput, nowMs: number,
): Promise<RecallCheckResult> {
    const state = await readSyncState(db);
    if (!state || state.lastSuccessAt === null) {
        return { tier: 'unavailable', dataAsOf: null, stale: false, notices: [] };
    }
    const dataAsOf = state.lastSuccessAt.toISOString();
    const stale = nowMs - state.lastSuccessAt.getTime() > STALE_AFTER_MS;

    const model = normalizeModel(input.model);
    const brand = normalizeBrand(input.brand);
    const equipmentType = normalizeEquipmentType(input.equipmentType);

    // match strength per recall id: model > model_family > brand.
    const strength = new Map<string, NoticeMatch>();
    const note = (recallId: string, match: NoticeMatch) => {
        const rank = { model: 3, model_family: 2, brand: 1 } as const;
        const existing = strength.get(recallId);
        if (!existing || rank[match] > rank[existing]) strength.set(recallId, match);
    };

    // Every candidate lookup joins the notice row and filters withdrawn
    // notices out BEFORE its cap: filtering after the limit would let
    // withdrawn rows crowd active hits out of the candidate set and
    // downgrade the verdict.
    //
    // Two characters is the shortest notice-stated prefix ("beginning
    // with PB"), so the stored-prefix lookup runs from there; exact
    // models keep their three-character floor.
    if (model.length >= 2) {
        if (model.length >= 3) {
            const exact = await db.select({ recallId: recallModels.recallId }).from(recallModels)
                .innerJoin(recalls, eq(recalls.id, recallModels.recallId))
                .where(and(
                    eq(recallModels.modelNormalized, model),
                    eq(recallModels.matchKind, 'exact'),
                    eq(recalls.isWithdrawn, false),
                ))
                .limit(MAX_CANDIDATES);
            for (const row of exact) note(row.recallId, 'model');
        }

        // Stored models the plate model extends, and stored prefixes of it:
        // "JP3030" on the plate vs "JP3030DJ4BB" in the notice, and the
        // reverse. Range scan for the first, IN list of plate prefixes for
        // the second — both index lookups, no table scan.
        if (model.length >= MIN_FAMILY_PREFIX) {
            const family = await db.select({ recallId: recallModels.recallId }).from(recallModels)
                .innerJoin(recalls, eq(recalls.id, recallModels.recallId))
                .where(and(
                    gte(recallModels.modelNormalized, model),
                    lt(recallModels.modelNormalized, prefixUpperBound(model)),
                    // The equal row is not a family hit (the exact and
                    // stored-prefix lookups own it); filtering it here
                    // keeps it from spending a candidate-cap slot.
                    ne(recallModels.modelNormalized, model),
                    eq(recalls.isWithdrawn, false),
                ))
                .limit(MAX_CANDIDATES);
            for (const row of family) {
                note(row.recallId, 'model_family');
            }
        }
        // The full plate model belongs in the list too: a notice-stated
        // prefix equal to it ("beginning with WBVH5", plate WBVH5) is a
        // family hit the exact lookup (match_kind='exact' only) and the
        // family range scan (which skips the equal row) both miss.
        // Longest first: the full plate model and the longest stated
        // prefixes are the most specific family hits, so they must
        // claim candidate-cap slots before a common two-character
        // prefix fills the cap and the later chunks never run.
        const platePrefixes: string[] = [];
        for (let len = model.length; len >= 2; len--) platePrefixes.push(model.slice(0, len));
        // Chunked: D1 binds at most 100 parameters per statement, and a
        // plate model may run to 120 characters — one IN list of every
        // prefix, plus the withdrawn filter and the limit, would exceed
        // it and fail the check for the longest accepted models. The
        // candidate cap applies across the chunks, not per chunk, and
        // each chunk is ordered by prefix length so the cap also picks
        // the longest prefixes first within a chunk.
        let storedSeen = 0;
        for (let start = 0; start < platePrefixes.length && storedSeen < MAX_CANDIDATES; start += 90) {
            const stored = await db.select({ recallId: recallModels.recallId }).from(recallModels)
                .innerJoin(recalls, eq(recalls.id, recallModels.recallId))
                .where(and(
                    inArray(recallModels.modelNormalized, platePrefixes.slice(start, start + 90)),
                    // Notice-stated prefixes count at any length; an exact
                    // model that is merely a prefix of the plate model
                    // needs the family-length guard. Filtering inside the
                    // query keeps short exact rows from spending cap
                    // slots on hits that would be discarded anyway.
                    or(
                        eq(recallModels.matchKind, 'prefix'),
                        gte(sql`length(${recallModels.modelNormalized})`, MIN_FAMILY_PREFIX),
                    ),
                    eq(recalls.isWithdrawn, false),
                ))
                .orderBy(desc(sql`length(${recallModels.modelNormalized})`))
                .limit(MAX_CANDIDATES - storedSeen);
            storedSeen += stored.length;
            for (const row of stored) {
                note(row.recallId, 'model_family');
            }
        }
    }

    if (brand.length >= 2) {
        // Same-type brand hits are the possible tier; off-type hits are
        // quiet. The same-type notices claim candidate-cap slots first,
        // or fifty off-type notices for a large brand would crowd the
        // one same-type hit out and downgrade the verdict to quiet.
        // The equipment type is a fixed enum value stored quoted in
        // the products JSON; classification re-reads that JSON, so a
        // quoted type string elsewhere in it can only spend a priority
        // slot, never change a tier.
        const brandSeen: string[] = [];
        if (equipmentType !== null) {
            const sameType = await db.select({ recallId: recallManufacturers.recallId })
                .from(recallManufacturers)
                .innerJoin(recalls, eq(recalls.id, recallManufacturers.recallId))
                .where(and(
                    eq(recallManufacturers.manufacturerNormalized, brand),
                    like(recalls.productsJson, `%"${equipmentType}"%`),
                    eq(recalls.isWithdrawn, false),
                ))
                .limit(MAX_CANDIDATES);
            for (const row of sameType) {
                brandSeen.push(row.recallId);
                note(row.recallId, 'brand');
            }
        }
        if (brandSeen.length < MAX_CANDIDATES) {
            const brandRows = await db.select({ recallId: recallManufacturers.recallId })
                .from(recallManufacturers)
                .innerJoin(recalls, eq(recalls.id, recallManufacturers.recallId))
                .where(and(
                    eq(recallManufacturers.manufacturerNormalized, brand),
                    eq(recalls.isWithdrawn, false),
                    ...(brandSeen.length > 0
                        ? [notInArray(recallManufacturers.recallId, brandSeen)]
                        : []),
                ))
                .limit(MAX_CANDIDATES - brandSeen.length);
            for (const row of brandRows) note(row.recallId, 'brand');
        }
    }

    if (strength.size === 0) {
        return { tier: 'none', dataAsOf, stale, notices: [] };
    }

    // Fetch the whole candidate union, with no date-based limit: the
    // union is already bounded by the four capped lookups above, and
    // truncating it by notice date here would discard an older exact
    // match behind newer brand-only notices before classification and
    // strength sorting ever see it. Chunked by id for the same
    // 100-parameter statement limit as the prefix lookup — four capped
    // lookups can union past it — with global date order restored
    // across the chunks before classification.
    const candidateIds = [...strength.keys()];
    const rows: RecallRow[] = [];
    for (let start = 0; start < candidateIds.length; start += 90) {
        rows.push(...await db.select().from(recalls)
            .where(and(
                inArray(recalls.id, candidateIds.slice(start, start + 90)),
                eq(recalls.isWithdrawn, false),
            ))
            .orderBy(desc(recalls.recallDate)));
    }
    rows.sort((a, b) => (b.recallDate?.getTime() ?? 0) - (a.recallDate?.getTime() ?? 0));

    const classified = rows
        .map((row) => classifyNotice(row, strength.get(row.id) ?? 'brand', {
            serial: input.serial,
            manufactureYear: input.manufactureYear,
            equipmentType,
        }))
        .filter((c) => c.level !== 'excluded');

    const levelRank = { recall: 0, possible: 1, quiet: 2 } as const;
    classified.sort((a, b) => levelRank[a.level as keyof typeof levelRank]
        - levelRank[b.level as keyof typeof levelRank]);

    const tier: RecallTier = classified.some((c) => c.level === 'recall')
        ? 'recall'
        : classified.some((c) => c.level === 'possible')
            ? 'possible'
            : classified.length > 0 ? 'quiet' : 'none';

    return {
        tier,
        dataAsOf,
        stale,
        notices: classified.slice(0, MAX_NOTICES).map((c) => ({
            id: c.row.id,
            number: c.row.recallNumber,
            title: c.row.title,
            date: c.row.recallDate ? c.row.recallDate.toISOString().slice(0, 10) : null,
            hazard: c.row.hazard,
            remedy: c.row.remedy,
            url: c.row.url,
            match: c.match,
        })),
    };
}
