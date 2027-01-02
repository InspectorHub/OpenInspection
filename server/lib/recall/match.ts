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
 *    each quiet notice carries the reason it does not apply.
 *  - `none` — no applicable hits. Notices the plate positively excludes
 *    (serial or manufacture scope, fuel) ride along as quiet notices with
 *    their exclusion reason, beside the none conclusion they support.
 *    Wording is "no matching notice found as of <date>", never "safe".
 *  - `unavailable` — the library has never synced. No conclusion is offered.
 *
 * Candidate retrieval is index-driven and small by construction: exact model
 * lookup, model-prefix range, stored-prefix IN list, manufacturer lookup —
 * each capped — then one recall-row fetch for the union. That is what keeps
 * the HTTP check inside the same 10 ms Free CPU ceiling the sync respects.
 * What a retrieved notice means for this unit — the serial and manufacture
 * scope verdicts — is `match-scope.ts`.
 */
import {
    and, desc, eq, gte, inArray, like, lt, ne, notInArray, or, sql,
} from 'drizzle-orm';
import { recalls, recallModels, recallManufacturers, type RecallRow } from '../db/schema/recall';
import type { AppDrizzle } from '../route-helpers';
import {
    normalizeBrand, normalizeEquipmentType, normalizeFuel, normalizeModel,
} from './normalize';
import { classifyNotice, type NoticeMatch, type NoticeReason } from './match-scope';
import { readSyncState } from './sync';
import { HEALTH_CANADA_ATTRIBUTION, HEALTH_CANADA_SOURCE } from './health-canada';
import type { RecallSource } from '../db/schema/recall';

/**
 * @declarationEmit Exported so the emitted `.d.ts` can NAME it: it is the
 * `tier` type of the exported `RecallCheckResult`.
 */
export type RecallTier = 'recall' | 'possible' | 'none' | 'quiet' | 'unavailable';

export interface RecallCheckInput {
    brand: string;
    model: string;
    serial?: string | undefined;
    equipmentType?: string | undefined;
    manufactureYear?: number | undefined;
    /** Fuel as recorded ("Natural Gas", "Electric"); excludes notices naming another fuel. */
    fuel?: string | undefined;
}

/**
 * @declarationEmit Exported so the emitted `.d.ts` can NAME it: it is the
 * element type of `notices` in the exported `RecallCheckResult`.
 */
export interface RecallNotice {
    id: string;
    /** Which library source published this notice. */
    source: RecallSource;
    number: string | null;
    title: string;
    date: string | null;
    hazard: string | null;
    remedy: string | null;
    url: string | null;
    match: NoticeMatch;
    /** This notice's own level; quiet notices may ride beside a none tier. */
    level: 'recall' | 'possible' | 'quiet';
    /** Why a possible notice is undecided, or why a quiet one does not apply. */
    reason?: NoticeReason;
    /** Last manufacture year the notice scope covers, when it states one. */
    scopeEndYear?: number;
}

export interface RecallCheckResult {
    tier: RecallTier;
    /** ISO timestamp of the last successful sync (or seed snapshot); null when unavailable. */
    dataAsOf: string | null;
    /** Last success is over 3 days old: recall/possible still report, "none" must not be offered as a clean bill. */
    stale: boolean;
    notices: RecallNotice[];
    /** Licence attribution when a Health Canada notice is in the answer; else null. */
    attribution: string | null;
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

/** Exclusive upper bound for a prefix range scan over [A-Z0-9] strings. */
function prefixUpperBound(prefix: string): string {
    return `${prefix.slice(0, -1)}${String.fromCharCode(prefix.charCodeAt(prefix.length - 1) + 1)}`;
}

export async function checkRecalls(
    db: AppDrizzle, input: RecallCheckInput, nowMs: number,
): Promise<RecallCheckResult> {
    // The library has two sources now. The answer is unavailable only when
    // neither has ever synced; the data date is the OLDEST synced source's
    // last success, so a stale Health Canada pass cannot hide behind a
    // fresh CPSC one (and vice versa). A source that has never synced is
    // simply not part of the library yet — its absence limits scope, it
    // does not block the other source's answer.
    const [cpscState, hcState] = await Promise.all([
        readSyncState(db),
        readSyncState(db, HEALTH_CANADA_SOURCE),
    ]);
    const syncedAt = [cpscState, hcState]
        .map((state) => state?.lastSuccessAt?.getTime() ?? null)
        .filter((ms): ms is number => ms !== null);
    if (syncedAt.length === 0) {
        return {
            tier: 'unavailable', dataAsOf: null, stale: false, notices: [],
            attribution: null,
        };
    }
    const dataAsOfMs = Math.min(...syncedAt);
    const dataAsOf = new Date(dataAsOfMs).toISOString();
    const stale = nowMs - dataAsOfMs > STALE_AFTER_MS;

    const model = normalizeModel(input.model);
    const brand = normalizeBrand(input.brand);
    const equipmentType = normalizeEquipmentType(input.equipmentType);
    const fuel = normalizeFuel(input.fuel);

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
    // downgrade the verdict. Every cap also counts distinct notices,
    // not index rows: one notice can carry several model rows a lookup
    // matches (stated prefixes of the plate model, family models
    // extending it) or several manufacturer alias rows, and those
    // duplicates must not spend cap slots that belong to later
    // candidates.
    //
    // Two characters is the shortest notice-stated prefix ("beginning
    // with PB"), so the stored-prefix lookup runs from there; exact
    // models keep their three-character floor.
    if (model.length >= 2) {
        if (model.length >= 3) {
            const exact = await db.selectDistinct({ recallId: recallModels.recallId }).from(recallModels)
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
            const family = await db.selectDistinct({ recallId: recallModels.recallId }).from(recallModels)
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
        // the longest prefixes first within a chunk. Rows are grouped
        // by notice before the limit, ranked by each notice's longest
        // matching prefix, so a notice matching on several prefixes
        // spends one cap slot; notices an earlier chunk already
        // selected are excluded from later chunks for the same reason,
        // and the chunk shrinks to keep that exclusion list inside
        // the parameter budget.
        const storedSeen = new Set<string>();
        for (let start = 0; start < platePrefixes.length && storedSeen.size < MAX_CANDIDATES;) {
            const chunkSize = 90 - storedSeen.size;
            const stored = await db.select({ recallId: recallModels.recallId }).from(recallModels)
                .innerJoin(recalls, eq(recalls.id, recallModels.recallId))
                .where(and(
                    inArray(recallModels.modelNormalized,
                        platePrefixes.slice(start, start + chunkSize)),
                    ...(storedSeen.size > 0
                        ? [notInArray(recallModels.recallId, [...storedSeen])]
                        : []),
                    // Notice-stated prefixes count at any length; an exact
                    // model that is merely a prefix of the plate model
                    // needs the family-length guard. Filtering inside the
                    // query keeps short exact rows from spending cap
                    // slots on hits that would be discarded anyway.
                    or(
                        eq(recallModels.matchKind, 'prefix'),
                        // An exact row equal to the plate model is the
                        // exact lookup's candidate; admitting it here
                        // would let it spend this cap a second time,
                        // ahead of shorter stated prefixes.
                        and(
                            ne(recallModels.modelNormalized, model),
                            gte(sql`length(${recallModels.modelNormalized})`, MIN_FAMILY_PREFIX),
                        ),
                    ),
                    eq(recalls.isWithdrawn, false),
                ))
                .groupBy(recallModels.recallId)
                .orderBy(desc(sql`max(length(${recallModels.modelNormalized}))`))
                .limit(MAX_CANDIDATES - storedSeen.size);
            start += chunkSize;
            for (const row of stored) {
                storedSeen.add(row.recallId);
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
            const sameType = await db.selectDistinct({ recallId: recallManufacturers.recallId })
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
            const brandRows = await db.selectDistinct({ recallId: recallManufacturers.recallId })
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
        return { tier: 'none', dataAsOf, stale, notices: [], attribution: null };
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
            fuel,
        }));

    const levelRank = { recall: 0, possible: 1, quiet: 2 } as const;
    classified.sort((a, b) => levelRank[a.level as keyof typeof levelRank]
        - levelRank[b.level as keyof typeof levelRank]);

    // Joint-recall dedupe: the same recall is often published by both CPSC
    // and Health Canada. When both notices are in the answer, share an
    // exact model, and the CPSC notice classifies at least as strongly,
    // the Health Canada copy adds nothing but a second Possible for the
    // inspector to read — drop it. A Health Canada notice that classifies
    // MORE strongly (its serial scope decided what CPSC's could not), or
    // names a Canada-only model, stays: that is the source's whole value.
    const deduped = await dedupeJointNotices(db, classified);

    const tier: RecallTier = deduped.some((c) => c.level === 'recall')
        ? 'recall'
        : deduped.some((c) => c.level === 'possible')
            ? 'possible'
            : deduped.some((c) => c.suppressNone) ? 'quiet' : 'none';

    return {
        tier,
        dataAsOf,
        stale,
        notices: deduped.slice(0, MAX_NOTICES).map((c) => ({
            id: c.row.id,
            source: c.row.source,
            number: c.row.recallNumber,
            title: c.row.title,
            date: c.row.recallDate ? c.row.recallDate.toISOString().slice(0, 10) : null,
            hazard: c.row.hazard,
            remedy: c.row.remedy,
            url: c.row.url,
            match: c.match,
            level: c.level,
            ...(c.reason ? { reason: c.reason } : {}),
            ...(c.scopeEndYear ? { scopeEndYear: c.scopeEndYear } : {}),
        })),
        attribution: deduped.slice(0, MAX_NOTICES)
            .some((c) => c.row.source === HEALTH_CANADA_SOURCE)
            ? HEALTH_CANADA_ATTRIBUTION : null,
    };
}

type Classified = ReturnType<typeof classifyNotice>;

/**
 * Drop Health Canada notices that duplicate a CPSC notice already in the
 * answer (same exact model, CPSC at least as strong). One extra indexed
 * query over the candidate union's model rows, only when both sources are
 * actually present.
 */
async function dedupeJointNotices(
    db: AppDrizzle, classified: Classified[],
): Promise<Classified[]> {
    const hc = classified.filter((c) => c.row.source === HEALTH_CANADA_SOURCE);
    const cpsc = classified.filter((c) => c.row.source !== HEALTH_CANADA_SOURCE);
    if (hc.length === 0 || cpsc.length === 0) return classified;
    const levelRank = { recall: 0, possible: 1, quiet: 2 } as const;
    const ids = classified.map((c) => c.row.id);
    const modelRows: Array<{ recallId: string; modelNormalized: string }> = [];
    for (let start = 0; start < ids.length; start += 90) {
        modelRows.push(...await db.select({
            recallId: recallModels.recallId,
            modelNormalized: recallModels.modelNormalized,
        }).from(recallModels).where(and(
            inArray(recallModels.recallId, ids.slice(start, start + 90)),
            eq(recallModels.matchKind, 'exact'),
        )));
    }
    const modelsByRecall = new Map<string, Set<string>>();
    for (const row of modelRows) {
        const set = modelsByRecall.get(row.recallId) ?? new Set<string>();
        set.add(row.modelNormalized);
        modelsByRecall.set(row.recallId, set);
    }
    return classified.filter((candidate) => {
        if (candidate.row.source !== HEALTH_CANADA_SOURCE) return true;
        const hcModels = modelsByRecall.get(candidate.row.id);
        if (!hcModels || hcModels.size === 0) return true;
        const duplicated = cpsc.some((other) => {
            if (levelRank[other.level as keyof typeof levelRank]
                > levelRank[candidate.level as keyof typeof levelRank]) return false;
            const otherModels = modelsByRecall.get(other.row.id);
            return !!otherModels && [...hcModels].some((m) => otherModels.has(m));
        });
        return !duplicated;
    });
}
