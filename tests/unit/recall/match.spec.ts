/**
 * Recall matching tiers, against fixture notices in a real (migrated) schema.
 *
 * The seed migration populates the library in every test database, so each
 * spec starts by clearing the recall tables and inserting only its fixtures
 * — a tier assertion must be about the fixture, not about 333 real notices.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { createTestDb } from '../db';
import {
    recalls, recallModels, recallManufacturers, recallSyncState,
} from '../../../server/lib/db/schema/recall';
import { checkRecalls } from '../../../server/lib/recall/match';
import { extractSerialScope, type SerialScope } from '../../../server/lib/recall/extract';
import type { AppDrizzle } from '../../../server/lib/route-helpers';

const NOW = Date.UTC(2026, 11, 29, 12, 0, 0);
const DAY = 24 * 60 * 60 * 1000;

const emptyScope: SerialScope = {
    serialRanges: [], serialPrefixes: [], serialSuffixes: [],
    manufactureFrom: null, manufactureTo: null,
    unrestricted: false, unparsedSerialScope: false,
};

describe('recall matching', () => {
    let db: AppDrizzle;
    let sqlite: { prepare: (sql: string) => unknown };
    let seq = 0;

    beforeEach(async () => {
        const test = createTestDb();
        db = test.db as unknown as AppDrizzle;
        sqlite = test.sqlite;
        await db.delete(recallModels);
        await db.delete(recallManufacturers);
        await db.delete(recalls);
        await db.delete(recallSyncState);
        seq = 0;
    });

    /**
     * Run a check while recording the largest parameter count any single
     * statement binds. D1 rejects statements over 100 parameters; the
     * local SQLite driver does not, so the budget is asserted here.
     */
    async function checkWithinParameterBudget(
        input: Parameters<typeof checkRecalls>[1],
    ) {
        let maxParameters = 0;
        const original = sqlite.prepare.bind(sqlite);
        sqlite.prepare = (sql: string) => {
            maxParameters = Math.max(maxParameters, (sql.match(/\?/g) ?? []).length);
            return original(sql);
        };
        try {
            const result = await checkRecalls(db, input, NOW);
            expect(maxParameters).toBeLessThanOrEqual(100);
            return result;
        } finally {
            sqlite.prepare = original;
        }
    }

    async function setState(lastSuccessAt: number | null) {
        await db.insert(recallSyncState).values({
            source: 'cpsc',
            lastSuccessAt: lastSuccessAt === null ? null : new Date(lastSuccessAt),
            lastPublishCursor: lastSuccessAt === null ? null : new Date(lastSuccessAt),
            recordCount: 0,
            updatedAt: new Date(NOW),
        });
    }

    async function notice(opts: {
        models?: Array<{ normalized: string; kind?: 'exact' | 'prefix' }>;
        brands?: string[];
        types?: string[];
        scope?: Partial<SerialScope>;
        rawScopeJson?: string;
        rawProductsJson?: string;
        title?: string;
        productName?: string;
        isWithdrawn?: boolean;
        recallDateMs?: number;
    }) {
        seq++;
        const id = `cpsc:${1000 + seq}`;
        await db.insert(recalls).values({
            id, source: 'cpsc', sourceId: String(1000 + seq),
            recallNumber: String(20000 + seq),
            recallDate: new Date(opts.recallDateMs ?? NOW - seq * DAY),
            title: opts.title ?? `Fixture notice ${seq}`,
            hazard: 'hazard', remedy: 'remedy', consumerContact: null,
            url: 'https://example.invalid/recall',
            productsJson: opts.rawProductsJson ?? JSON.stringify([{
                name: opts.productName ?? 'Fixture product', type: '',
                equipmentTypes: opts.types ?? ['refrigerator'],
            }]),
            manufacturersJson: '[]',
            serialRangesJson: opts.rawScopeJson
                ?? JSON.stringify({ ...emptyScope, ...opts.scope }),
            rawJson: null,
            isWithdrawn: opts.isWithdrawn ?? false,
            createdAt: new Date(NOW), updatedAt: new Date(NOW),
        });
        for (const model of opts.models ?? []) {
            await db.insert(recallModels).values({
                id: `${id}:${model.kind ?? 'exact'}:${model.normalized}`,
                recallId: id, modelNormalized: model.normalized,
                modelRaw: model.normalized, matchKind: model.kind ?? 'exact',
            });
        }
        for (const brand of opts.brands ?? []) {
            await db.insert(recallManufacturers).values({
                id: `${id}:${brand}`, recallId: id, manufacturerNormalized: brand,
            });
        }
        return id;
    }

    it('exact model with no serial restriction is a recall', async () => {
        await setState(NOW - DAY);
        await notice({ models: [{ normalized: 'JP3030DJ4BB' }], brands: ['ge'], types: ['range'] });
        const result = await checkRecalls(db, { brand: 'GE', model: 'jp3030-dj4bb' }, NOW);
        expect(result.tier).toBe('recall');
        expect(result.dataAsOf).toBe(new Date(NOW - DAY).toISOString());
        expect(result.stale).toBe(false);
        expect(result.notices[0].match).toBe('model');
    });

    it('exact model inside a parsed serial range is a recall; outside excludes the notice', async () => {
        await setState(NOW - DAY);
        await notice({
            models: [{ normalized: 'ABC1234' }], brands: ['acme'],
            scope: { serialRanges: [{ from: 'LT1000', to: 'LT2000' }] },
        });
        const inside = await checkRecalls(db, { brand: 'Acme', model: 'ABC1234', serial: 'LT1500' }, NOW);
        expect(inside.tier).toBe('recall');
        const outside = await checkRecalls(db, { brand: 'Acme', model: 'ABC1234', serial: 'ZZ9000' }, NOW);
        expect(outside.tier).toBe('none');
        // The excluded notice rides along as quiet, with its reason.
        expect(outside.notices).toHaveLength(1);
        expect(outside.notices[0]).toMatchObject({
            level: 'quiet', reason: 'serial_out_of_range',
        });
    });

    it('a word-separator serial row decides in-range and out-of-range units', async () => {
        await setState(NOW - DAY);
        // The scope as extraction reads the stated table: the model
        // cell is not a serial row, and "A7093000 to A7093002" is the
        // restriction — not an unrestricted model.
        const scope = extractSerialScope(
            'Recalled water heaters have a serial number within the following ranges: '
            + 'Model Serial Number Range UG30-30MF-N2U-US A7093000 to A7093002.',
        );
        await notice({
            models: [{ normalized: 'UG3030MFN2UUS' }], brands: ['giant'],
            types: ['water_heater'], scope,
        });
        const inside = await checkRecalls(db,
            { brand: 'Giant', model: 'UG30-30MF-N2U-US', serial: 'A7093001' }, NOW);
        expect(inside.tier).toBe('recall');
        const outside = await checkRecalls(db,
            { brand: 'Giant', model: 'UG30-30MF-N2U-US', serial: 'A9999999' }, NOW);
        expect(outside.tier).toBe('none');
        expect(outside.notices[0]).toMatchObject({
            level: 'quiet', reason: 'serial_out_of_range',
        });
    });

    it('exact model with a parsed range but no serial to test is possible', async () => {
        await setState(NOW - DAY);
        await notice({
            models: [{ normalized: 'ABC1234' }],
            scope: { serialPrefixes: ['LT', 'MT'] },
        });
        const result = await checkRecalls(db, { brand: 'Acme', model: 'ABC1234' }, NOW);
        expect(result.tier).toBe('possible');
    });

    it('exact model with an unparsed serial restriction is possible, never definite', async () => {
        await setState(NOW - DAY);
        await notice({
            models: [{ normalized: 'KCVQ08B10A' }],
            scope: { unparsedSerialScope: true },
        });
        const result = await checkRecalls(db,
            { brand: 'Friedrich', model: 'KCVQ08B10A', serial: 'ANY123' }, NOW);
        expect(result.tier).toBe('possible');
    });

    it('manufacture window decides by year when no serial scope exists', async () => {
        await setState(NOW - DAY);
        await notice({
            models: [{ normalized: 'GFE26JYM' }],
            scope: { manufactureFrom: '2020-02-01', manufactureTo: '2021-08-31' },
        });
        // 2020 only partly overlaps the window (it starts 2020-02-01), so a
        // manufacture year alone cannot place the unit inside it.
        expect((await checkRecalls(db,
            { brand: 'GE', model: 'GFE26JYM', manufactureYear: 2020 }, NOW)).tier).toBe('possible');
        expect((await checkRecalls(db,
            { brand: 'GE', model: 'GFE26JYM', manufactureYear: 2015 }, NOW)).tier).toBe('none');
        expect((await checkRecalls(db,
            { brand: 'GE', model: 'GFE26JYM' }, NOW)).tier).toBe('possible');
    });

    it('a serial prefix interval includes its whole span, not only its first prefix', async () => {
        await setState(NOW - DAY);
        await notice({
            models: [{ normalized: 'TDC1B060A9361AE' }], brands: ['trane'], types: ['furnace'],
            scope: { serialPrefixRanges: [{ from: '16304', to: '16324' }] },
        });
        for (const serial of ['163040001', '163050001', '163240001']) {
            const result = await checkRecalls(db,
                { brand: 'Trane', model: 'TDC1B060A9361AE', serial }, NOW);
            expect(result.tier).toBe('recall');
        }
        const outside = await checkRecalls(db,
            { brand: 'Trane', model: 'TDC1B060A9361AE', serial: '163250001' }, NOW);
        expect(outside.tier).toBe('none');
        const noSerial = await checkRecalls(db,
            { brand: 'Trane', model: 'TDC1B060A9361AE' }, NOW);
        expect(noSerial.tier).toBe('possible');
    });

    it('separate manufacture windows do not cover the gap between them', async () => {
        await setState(NOW - DAY);
        await notice({
            models: [{ normalized: 'CX199' }],
            scope: {
                manufactureFrom: '2020-01-01', manufactureTo: '2022-12-31',
                manufactureWindows: [
                    { from: '2020-01-01', to: '2020-12-31' },
                    { from: '2022-01-01', to: '2022-12-31' },
                ],
            },
        });
        expect((await checkRecalls(db,
            { brand: 'IBC', model: 'CX199', manufactureYear: 2022 }, NOW)).tier).toBe('recall');
        expect((await checkRecalls(db,
            { brand: 'IBC', model: 'CX199', manufactureYear: 2021 }, NOW)).tier).toBe('none');
        expect((await checkRecalls(db,
            { brand: 'IBC', model: 'CX199' }, NOW)).tier).toBe('possible');
    });

    it('model family hits are possible in both prefix directions', async () => {
        await setState(NOW - DAY);
        await notice({ models: [{ normalized: 'JP3030DJ4BB' }] });
        const plateShorter = await checkRecalls(db, { brand: 'GE', model: 'JP3030' }, NOW);
        expect(plateShorter.tier).toBe('possible');
        expect(plateShorter.notices[0].match).toBe('model_family');

        await notice({ models: [{ normalized: 'WPGT9350' }] });
        const plateLonger = await checkRecalls(db, { brand: 'GE', model: 'WPGT9350E' }, NOW);
        expect(plateLonger.tier).toBe('possible');
        expect(plateLonger.notices[0].match).toBe('model_family');
    });

    it('a short exact model that merely prefixes the plate model is not a family hit', async () => {
        await setState(NOW - DAY);
        await notice({ models: [{ normalized: 'AB12' }], brands: ['acme'], types: ['washer'] });
        const result = await checkRecalls(db,
            { brand: 'Acme', model: 'AB12345', equipmentType: 'refrigerator' }, NOW);
        expect(result.tier).toBe('quiet');
        expect(result.notices[0].match).toBe('brand');
    });

    it('a notice-stated prefix counts as a family hit at any length', async () => {
        await setState(NOW - DAY);
        await notice({ models: [{ normalized: 'PB', kind: 'prefix' }] });
        const result = await checkRecalls(db, { brand: 'Amana', model: 'PB12345' }, NOW);
        expect(result.tier).toBe('possible');
        expect(result.notices[0].match).toBe('model_family');
    });

    it('brand-only is possible on the same equipment type and quiet off it', async () => {
        await setState(NOW - DAY);
        await notice({ brands: ['friedrich'], types: ['air_conditioner'] });
        const same = await checkRecalls(db,
            { brand: 'Friedrich', model: 'UNKNOWN1', equipmentType: 'AC' }, NOW);
        expect(same.tier).toBe('possible');
        const off = await checkRecalls(db,
            { brand: 'Friedrich', model: 'UNKNOWN1', equipmentType: 'refrigerator' }, NOW);
        expect(off.tier).toBe('quiet');
        const untyped = await checkRecalls(db, { brand: 'Friedrich', model: 'UNKNOWN1' }, NOW);
        expect(untyped.tier).toBe('quiet');
    });

    it('brand-only freezer and oven hits are possible on their own type', async () => {
        await setState(NOW - DAY);
        await notice({ brands: ['acme'], types: ['freezer'] });
        await notice({ brands: ['acme'], types: ['oven'] });
        const freezer = await checkRecalls(db,
            { brand: 'Acme', model: 'UNKNOWN1', equipmentType: 'freezer' }, NOW);
        expect(freezer.tier).toBe('possible');
        const oven = await checkRecalls(db,
            { brand: 'Acme', model: 'UNKNOWN1', equipmentType: 'oven' }, NOW);
        expect(oven.tier).toBe('possible');
        const fridge = await checkRecalls(db,
            { brand: 'Acme', model: 'UNKNOWN1', equipmentType: 'refrigerator' }, NOW);
        expect(fridge.tier).toBe('quiet');
    });

    it('a range-narrowed summary prefix does not confirm an out-of-range serial', async () => {
        await setState(NOW - DAY);
        // The extracted shape for a summary prefix narrowed to ranges:
        // LT is gone from prefixes, ranges remain, scope marked unparsed.
        await notice({
            models: [{ normalized: 'JP3030DJ4BB' }], brands: ['ge'], types: ['range'],
            scope: {
                serialPrefixes: ['MT', 'RT', 'ST'],
                serialRanges: [{ from: 'LT081195Q', to: 'LT081286Q' }],
                unparsedSerialScope: true,
            },
        });
        const inside = await checkRecalls(db,
            { brand: 'GE', model: 'JP3030DJ4BB', serial: 'LT081200Q' }, NOW);
        // In the parsed range, but part of the restriction is unparsed:
        // that remainder could still exclude this unit, so not definite.
        expect(inside.tier).toBe('possible');
        const outside = await checkRecalls(db,
            { brand: 'GE', model: 'JP3030DJ4BB', serial: 'LT000001Q' }, NOW);
        expect(outside.tier).toBe('possible');
    });

    it('malformed stored notice JSON reads possible, never crashes or reads quiet', async () => {
        await setState(NOW - DAY);
        await notice({ models: [{ normalized: 'ABC1234' }], rawScopeJson: 'null' });
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'ABC1234', serial: 'LT1500' }, NOW)).tier).toBe('possible');
        await notice({ brands: ['acme'], rawProductsJson: 'not json' });
        // The stored products cannot be read, so the equipment type is
        // undecidable: possible, not the quiet off-type reading.
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'UNKNOWN1', equipmentType: 'refrigerator' }, NOW)).tier)
            .toBe('possible');
    });

    it('no hits is none, with the data date attached', async () => {
        await setState(NOW - DAY);
        await notice({ models: [{ normalized: 'ABC1234' }], brands: ['acme'] });
        const result = await checkRecalls(db, { brand: 'Other', model: 'ZZZ999' }, NOW);
        expect(result.tier).toBe('none');
        expect(result.dataAsOf).not.toBeNull();
        expect(result.notices).toHaveLength(0);
    });

    it('never synced is unavailable with no data date, however good the fixture', async () => {
        await notice({ models: [{ normalized: 'ABC1234' }] });
        const noState = await checkRecalls(db, { brand: 'Acme', model: 'ABC1234' }, NOW);
        expect(noState).toEqual({
            tier: 'unavailable', dataAsOf: null, stale: false, notices: [],
            sources: {
                cpsc: { available: false, dataAsOf: null },
                healthCanada: { available: false, dataAsOf: null },
            },
            attribution: null,
        });

        await setState(null);
        const neverSynced = await checkRecalls(db, { brand: 'Acme', model: 'ABC1234' }, NOW);
        expect(neverSynced.tier).toBe('unavailable');
        expect(neverSynced.dataAsOf).toBeNull();
    });

    it('stale data still reports recall, flagged stale', async () => {
        await setState(NOW - 4 * DAY);
        await notice({ models: [{ normalized: 'ABC1234' }] });
        const result = await checkRecalls(db, { brand: 'Acme', model: 'ABC1234' }, NOW);
        expect(result.tier).toBe('recall');
        expect(result.stale).toBe(true);
    });

    it('withdrawn notices never match', async () => {
        await setState(NOW - DAY);
        await notice({ models: [{ normalized: 'ABC1234' }], isWithdrawn: true });
        const result = await checkRecalls(db, { brand: 'Acme', model: 'ABC1234' }, NOW);
        expect(result.tier).toBe('none');
    });

    it('an older exact match is not truncated behind newer brand notices', async () => {
        await setState(NOW - DAY);
        // Fifty newer brand-only notices fill the candidate cap; the
        // exact-model notice is older than all of them. Truncating the
        // merged candidates by date would drop it before classification
        // and downgrade the verdict to a brand-level possible.
        for (let i = 0; i < 50; i++) {
            await notice({ brands: ['acme'], types: ['refrigerator'] });
        }
        const exactId = await notice({
            models: [{ normalized: 'ABC1234' }], brands: ['acme'], types: ['refrigerator'],
        });
        const result = await checkRecalls(db,
            { brand: 'Acme', model: 'ABC1234', equipmentType: 'refrigerator' }, NOW);
        expect(result.tier).toBe('recall');
        expect(result.notices[0].id).toBe(exactId);
        expect(result.notices[0].match).toBe('model');
    });

    it('notices are capped at 10, recall tier first', async () => {
        await setState(NOW - DAY);
        for (let i = 0; i < 12; i++) {
            await notice({ brands: ['acme'], types: ['refrigerator'] });
        }
        await notice({ models: [{ normalized: 'ABC1234' }], brands: ['acme'] });
        const result = await checkRecalls(db,
            { brand: 'Acme', model: 'ABC1234', equipmentType: 'refrigerator' }, NOW);
        expect(result.tier).toBe('recall');
        expect(result.notices).toHaveLength(10);
        expect(result.notices[0].match).toBe('model');
    });
    it('serial in range but manufacture window undecidable is possible, not definite', async () => {
        await setState(NOW - DAY);
        await notice({
            models: [{ normalized: 'ABC1234' }],
            scope: {
                serialRanges: [{ from: 'LT1000', to: 'LT2000' }],
                manufactureFrom: '2020-01-01', manufactureTo: '2021-12-31',
            },
        });
        const noYear = await checkRecalls(db,
            { brand: 'Acme', model: 'ABC1234', serial: 'LT1500' }, NOW);
        expect(noYear.tier).toBe('possible');
        const inYear = await checkRecalls(db,
            { brand: 'Acme', model: 'ABC1234', serial: 'LT1500', manufactureYear: 2020 }, NOW);
        expect(inYear.tier).toBe('recall');
    });

    it('an unparsed serial restriction never yields a definite recall', async () => {
        await setState(NOW - DAY);
        await notice({
            models: [{ normalized: 'ABC1234' }],
            scope: {
                serialPrefixes: ['LT'],
                unparsedSerialScope: true,
            },
        });
        const result = await checkRecalls(db,
            { brand: 'Acme', model: 'ABC1234', serial: 'LT1500' }, NOW);
        expect(result.tier).toBe('possible');
    });

    it('serial scope dimensions must agree before a recall is definite', async () => {
        await setState(NOW - DAY);
        await notice({
            models: [{ normalized: 'ABC1234' }],
            scope: {
                serialRanges: [{ from: 'LT1000', to: 'LT2000' }],
                serialPrefixes: ['MT'],
            },
        });
        // Inside the range but outside the stated prefix: the parsed
        // dimensions disagree, so neither a definite recall nor an
        // exclusion may rest on one of them alone.
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'ABC1234', serial: 'LT1500' }, NOW)).tier).toBe('possible');
        // Outside the range but inside the stated prefix: same
        // disagreement from the other side.
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'ABC1234', serial: 'MT1500' }, NOW)).tier).toBe('possible');
        // Outside every parsed dimension: excluded.
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'ABC1234', serial: 'ZZ9000' }, NOW)).tier).toBe('none');

        await notice({
            models: [{ normalized: 'DEF5678' }],
            scope: {
                serialRanges: [{ from: 'MT1000P', to: 'MT2000P' }],
                serialPrefixes: ['MT'],
                serialSuffixes: ['P'],
            },
        });
        // Every parsed dimension includes the unit: definite.
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'DEF5678', serial: 'MT1500P' }, NOW)).tier).toBe('recall');
        // Range and prefix include it, the stated ending does not:
        // possible, not definite and not excluded.
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'DEF5678', serial: 'MT1500X' }, NOW)).tier).toBe('possible');
    });

    it('conflicting scope evidence stays possible against an excluding dimension', async () => {
        await setState(NOW - DAY);
        await notice({
            models: [{ normalized: 'ABC1234' }],
            scope: {
                serialRanges: [{ from: 'LT1000', to: 'LT2000' }],
                serialPrefixes: ['MT'],
                manufactureFrom: '2020-01-01', manufactureTo: '2020-12-31',
            },
        });
        // The serial dimensions conflict (inside the range, outside
        // the prefix) while the manufacture year is outside its
        // window: the positive serial evidence keeps the notice
        // possible instead of the year excluding it outright.
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'ABC1234', serial: 'LT1500', manufactureYear: 2019 }, NOW)).tier)
            .toBe('possible');
        // No serial to test is missing evidence, not conflicting
        // evidence: the outside year still excludes.
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'ABC1234', manufactureYear: 2019 }, NOW)).tier).toBe('none');

        await notice({
            models: [{ normalized: 'DEF5678' }],
            scope: {
                serialRanges: [{ from: 'LT1000', to: 'LT2000' }],
                manufactureFrom: '2021-08-10', manufactureTo: '2021-12-01',
            },
        });
        // The manufacture year partly overlaps its window while the
        // serial is outside its range: partial positive evidence
        // likewise keeps the notice possible.
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'DEF5678', serial: 'ZZ9000', manufactureYear: 2021 }, NOW)).tier)
            .toBe('possible');

        await notice({
            models: [{ normalized: 'GHI9012' }],
            scope: {
                serialRanges: [{ from: 'LT1000', to: 'LT2000' }],
                unparsedSerialScope: true,
                manufactureFrom: '2020-01-01', manufactureTo: '2020-12-31',
            },
        });
        // A partly unparsed restriction whose parsed range includes
        // the serial is positive evidence too: the outside year must
        // not exclude the notice, and the unparsed remainder keeps it
        // from definite.
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'GHI9012', serial: 'LT1500', manufactureYear: 2019 }, NOW)).tier)
            .toBe('possible');
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'GHI9012', serial: 'LT1500', manufactureYear: 2020 }, NOW)).tier)
            .toBe('possible');
        // No positive parsed evidence: the outside year still excludes.
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'GHI9012', serial: 'ZZ9000', manufactureYear: 2019 }, NOW)).tier)
            .toBe('none');
    });

    it('a malformed stored serial scope is possible, never definite or excluded', async () => {
        await setState(NOW - DAY);
        await notice({
            models: [{ normalized: 'ABC1234' }],
            scope: { serialRanges: [{ from: 'LT2000', to: 'LT1000' }] },
        });
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'ABC1234', serial: 'LT1500' }, NOW)).tier).toBe('possible');
        await notice({
            models: [{ normalized: 'DEF5678' }],
            scope: { serialPrefixes: [''] },
        });
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'DEF5678', serial: 'LT1500' }, NOW)).tier).toBe('possible');
        await notice({
            models: [{ normalized: 'GHI9012' }],
            scope: { serialPrefixRanges: [{ from: '16324', to: '16304' }] },
        });
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'GHI9012', serial: '163100001' }, NOW)).tier).toBe('possible');
    });

    it('a manufacture year only decides when the window covers or misses the whole year', async () => {
        await setState(NOW - DAY);
        await notice({
            models: [{ normalized: 'PARTIAL1' }],
            scope: { manufactureFrom: '2021-08-10', manufactureTo: '2021-12-01' },
        });
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'PARTIAL1', manufactureYear: 2021 }, NOW)).tier).toBe('possible');
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'PARTIAL1', manufactureYear: 2020 }, NOW)).tier).toBe('none');
        await notice({
            models: [{ normalized: 'FULLYEAR1' }],
            scope: { manufactureFrom: '2020-06-01', manufactureTo: '2022-06-30' },
        });
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'FULLYEAR1', manufactureYear: 2021 }, NOW)).tier).toBe('recall');
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'FULLYEAR1', manufactureYear: 2020 }, NOW)).tier).toBe('possible');
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'FULLYEAR1', manufactureYear: 2022 }, NOW)).tier).toBe('possible');
    });

    it('a malformed stored manufacture window is possible, never an exclusion', async () => {
        await setState(NOW - DAY);
        await notice({
            models: [{ normalized: 'ABC1234' }],
            scope: { manufactureFrom: '2021-12-31', manufactureTo: '2021-01-01' },
        });
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'ABC1234', manufactureYear: 2021 }, NOW)).tier).toBe('possible');
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'ABC1234', manufactureYear: 2019 }, NOW)).tier).toBe('possible');
        await notice({
            models: [{ normalized: 'DEF5678' }],
            scope: {
                manufactureWindows: [
                    { from: '2020-01-01', to: '2020-12-31' },
                    { from: '2022-12-31', to: '2022-01-01' },
                ],
            },
        });
        // One window covers the year, but the stored scope as a whole
        // is malformed: possible, not definite.
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'DEF5678', manufactureYear: 2020 }, NOW)).tier).toBe('possible');
        await notice({
            models: [{ normalized: 'GHI9012' }],
            scope: { manufactureFrom: '2021-01-01', manufactureTo: null },
        });
        // Half a window is a partial restriction, not no restriction.
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'GHI9012', manufactureYear: 2021 }, NOW)).tier).toBe('possible');
        await notice({
            models: [{ normalized: 'JKL3456' }],
            scope: { manufactureFrom: '2021-02-32', manufactureTo: '2021-12-31' },
        });
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'JKL3456', manufactureYear: 2021 }, NOW)).tier).toBe('possible');
    });

    it('a notice-stated prefix equal to the plate model is a family hit', async () => {
        await setState(NOW - DAY);
        await notice({ models: [{ normalized: 'WBVH5', kind: 'prefix' }] });
        const result = await checkRecalls(db, { brand: 'GE', model: 'WBVH5' }, NOW);
        expect(result.tier).toBe('possible');
        expect(result.notices[0].match).toBe('model_family');
        await notice({ models: [{ normalized: 'PB', kind: 'prefix' }] });
        const short = await checkRecalls(db, { brand: 'Amana', model: 'PB' }, NOW);
        expect(short.tier).toBe('possible');
        expect(short.notices[0].match).toBe('model_family');
    });

    it('withdrawn notices cannot crowd active brand hits out of the candidate cap', async () => {
        await setState(NOW - DAY);
        for (let i = 0; i < 50; i++) {
            await notice({ brands: ['acme'], types: ['refrigerator'], isWithdrawn: true });
        }
        const activeId = await notice({ brands: ['acme'], types: ['refrigerator'] });
        const result = await checkRecalls(db,
            { brand: 'Acme', model: 'UNKNOWN1', equipmentType: 'refrigerator' }, NOW);
        expect(result.tier).toBe('possible');
        expect(result.notices.map((n) => n.id)).toContain(activeId);
    });

    it('off-type brand notices cannot crowd a same-type brand hit out of the cap', async () => {
        await setState(NOW - DAY);
        // Fifty brand notices for other equipment types fill the brand
        // candidate cap; the one notice for this equipment type is the
        // possible-tier hit and must claim a slot first.
        for (let i = 0; i < 50; i++) {
            await notice({ brands: ['acme'], types: ['washer'] });
        }
        const sameTypeId = await notice({
            brands: ['acme'], types: ['refrigerator'], recallDateMs: NOW,
        });
        const result = await checkRecalls(db,
            { brand: 'Acme', model: 'UNKNOWN1', equipmentType: 'refrigerator' }, NOW);
        expect(result.tier).toBe('possible');
        expect(result.notices.map((n) => n.id)).toContain(sameTypeId);
    });

    it('withdrawn notices cannot crowd an active exact model out of the candidate cap', async () => {
        await setState(NOW - DAY);
        for (let i = 0; i < 50; i++) {
            await notice({ models: [{ normalized: 'ABC1234' }], isWithdrawn: true });
        }
        const activeId = await notice({ models: [{ normalized: 'ABC1234' }] });
        const result = await checkRecalls(db, { brand: 'Acme', model: 'ABC1234' }, NOW);
        expect(result.tier).toBe('recall');
        expect(result.notices.map((n) => n.id)).toContain(activeId);
    });

    it('a very long plate model still matches a stored prefix', async () => {
        await setState(NOW - DAY);
        // The request schema accepts models up to 120 characters; the
        // stored-prefix lookup must stay within the database parameter
        // limit however long the plate model is.
        const prefix = `WBVH5${'X'.repeat(95)}`;
        await notice({ models: [{ normalized: prefix, kind: 'prefix' }] });
        const result = await checkWithinParameterBudget(
            { brand: 'GE', model: `${prefix}EXTRA12345` });
        expect(result.tier).toBe('possible');
        expect(result.notices[0].match).toBe('model_family');
    });

    it('short stored prefixes cannot crowd the full-length prefix out of the cap', async () => {
        await setState(NOW - DAY);
        // Fifty active notices on a two-character prefix fill the
        // candidate cap on their own. The notice stating the whole
        // plate model as its prefix is the most specific family hit
        // and must still be a candidate, however long the model is.
        for (let i = 0; i < 50; i++) {
            await notice({ models: [{ normalized: 'WB', kind: 'prefix' }] });
        }
        const model = `WBVH5${'X'.repeat(95)}`;
        const fullId = await notice({
            models: [{ normalized: model, kind: 'prefix' }],
            recallDateMs: NOW,
        });
        const result = await checkWithinParameterBudget({ brand: 'GE', model });
        expect(result.tier).toBe('possible');
        expect(result.notices.map((n) => n.id)).toContain(fullId);
        expect(result.notices.find((n) => n.id === fullId)?.match).toBe('model_family');
    });

    it('short exact models cannot crowd a stored prefix out of the cap', async () => {
        await setState(NOW - DAY);
        // A short exact model that merely prefixes the plate model is
        // not a family hit; fifty of them must not spend the candidate
        // cap ahead of a notice-stated prefix that is one.
        for (let i = 0; i < 50; i++) {
            await notice({ models: [{ normalized: 'AB12' }] });
        }
        const familyId = await notice({
            models: [{ normalized: 'AB123', kind: 'prefix' }],
            recallDateMs: NOW,
        });
        const result = await checkRecalls(db, { brand: 'Acme', model: 'AB12345' }, NOW);
        expect(result.tier).toBe('possible');
        expect(result.notices.map((n) => n.id)).toContain(familyId);
    });

    it('equal exact models cannot crowd a stored prefix out of the cap', async () => {
        await setState(NOW - DAY);
        // Fifty exact-model notices whose serial scopes exclude this
        // unit: the exact lookup already selects them, so they must
        // not also spend the stored-prefix cap ahead of a stated
        // prefix family hit.
        for (let i = 0; i < 50; i++) {
            await notice({
                models: [{ normalized: 'ABC12345' }],
                scope: { serialRanges: [{ from: 'LT1000', to: 'LT2000' }] },
            });
        }
        const familyId = await notice({
            models: [{ normalized: 'AB', kind: 'prefix' }],
            recallDateMs: NOW,
        });
        const result = await checkRecalls(db,
            { brand: 'Acme', model: 'ABC12345', serial: 'ZZ9000' }, NOW);
        expect(result.tier).toBe('possible');
        expect(result.notices.map((n) => n.id)).toContain(familyId);
    });

    it('a candidate union over one hundred notices stays within the parameter limit', async () => {
        await setState(NOW - DAY);
        for (let i = 0; i < 50; i++) {
            await notice({ models: [{ normalized: 'PB', kind: 'prefix' }], types: ['washer'] });
        }
        let newestId = '';
        for (let i = 0; i < 50; i++) {
            // The last candidate lands in the second fetch chunk; dating
            // it newest proves global date order is restored across
            // chunks, or it would fall out of the capped results.
            newestId = await notice({
                brands: ['acme'], types: ['refrigerator'],
                ...(i === 49 ? { recallDateMs: NOW } : {}),
            });
        }
        const result = await checkWithinParameterBudget(
            { brand: 'Acme', model: 'PB', equipmentType: 'refrigerator' });
        expect(result.tier).toBe('possible');
        expect(result.notices).toHaveLength(10);
        expect(result.notices[0].id).toBe(newestId);
        const dates = result.notices.map((n) => n.date);
        expect(dates).toEqual([...dates].sort().reverse());
    });

    it('duplicate stored-prefix rows for a few notices cannot fill the candidate cap', async () => {
        await setState(NOW - DAY);
        // Five notices each carry ten model rows the stored-prefix
        // lookup matches (stated prefixes of the plate model plus
        // exact models that prefix it): fifty rows, five notices.
        // The cap counts notices, so later candidates still fit.
        const rows: Array<{ normalized: string; kind: 'exact' | 'prefix' }> = [
            { normalized: 'AB', kind: 'prefix' },
            { normalized: 'ABC', kind: 'prefix' },
            { normalized: 'ABC1', kind: 'prefix' },
            { normalized: 'ABC12', kind: 'prefix' },
            { normalized: 'ABC123', kind: 'prefix' },
            { normalized: 'ABC1234', kind: 'prefix' },
            { normalized: 'ABC12345', kind: 'prefix' },
            { normalized: 'ABC12', kind: 'exact' },
            { normalized: 'ABC123', kind: 'exact' },
            { normalized: 'ABC1234', kind: 'exact' },
        ];
        for (let i = 0; i < 5; i++) {
            await notice({ models: rows });
        }
        for (let i = 0; i < 10; i++) {
            await notice({ models: [{ normalized: 'AB', kind: 'prefix' }] });
        }
        const targetId = await notice({
            models: [{ normalized: 'AB', kind: 'prefix' }],
            recallDateMs: NOW,
        });
        const result = await checkRecalls(db, { brand: 'Other', model: 'ABC12345' }, NOW);
        expect(result.tier).toBe('possible');
        expect(result.notices.map((n) => n.id)).toContain(targetId);
    });

    it('duplicate brand alias rows for a few notices cannot fill the candidate cap', async () => {
        await setState(NOW - DAY);
        // Five same-type notices each carry ten manufacturer rows
        // matching the plate brand: fifty rows, five notices. The
        // cap counts notices, so the later same-type hit still fits.
        for (let i = 0; i < 5; i++) {
            const id = await notice({ brands: ['acme'], types: ['refrigerator'] });
            for (let dup = 0; dup < 9; dup++) {
                await db.insert(recallManufacturers).values({
                    id: `${id}:acme:alias-${dup}`,
                    recallId: id, manufacturerNormalized: 'acme',
                });
            }
        }
        const targetId = await notice({
            brands: ['acme'], types: ['refrigerator'], recallDateMs: NOW,
        });
        const result = await checkRecalls(db,
            { brand: 'Acme', model: 'UNKNOWN1', equipmentType: 'refrigerator' }, NOW);
        expect(result.tier).toBe('possible');
        expect(result.notices.map((n) => n.id)).toContain(targetId);
    });

    it('duplicate family and exact rows for a few notices cannot fill their caps', async () => {
        await setState(NOW - DAY);
        // Family lookup: five notices each carry ten stored models
        // extending the plate model — fifty rows, five notices.
        for (let i = 0; i < 5; i++) {
            await notice({
                models: Array.from({ length: 10 }, (_, suffix) => ({
                    normalized: `ABC12X${suffix}`,
                })),
            });
        }
        const familyId = await notice({
            models: [{ normalized: 'ABC12ZZ' }], recallDateMs: NOW,
        });
        const family = await checkRecalls(db, { brand: 'Other', model: 'ABC12' }, NOW);
        expect(family.tier).toBe('possible');
        expect(family.notices.map((n) => n.id)).toContain(familyId);

        // Exact lookup: five notices each carry ten exact rows for
        // the plate model — fifty rows, five notices.
        for (let i = 0; i < 5; i++) {
            const id = await notice({ models: [{ normalized: 'DEF5678' }] });
            for (let dup = 0; dup < 9; dup++) {
                await db.insert(recallModels).values({
                    id: `${id}:exact:DEF5678:alias-${dup}`,
                    recallId: id, modelNormalized: 'DEF5678',
                    modelRaw: 'DEF5678', matchKind: 'exact',
                });
            }
        }
        const exactId = await notice({
            models: [{ normalized: 'DEF5678' }], recallDateMs: NOW,
        });
        const exact = await checkRecalls(db, { brand: 'Other', model: 'DEF5678' }, NOW);
        expect(exact.tier).toBe('recall');
        expect(exact.notices.map((n) => n.id)).toContain(exactId);
    });

    it('multiple manufacture windows with a serial restriction read possible, not definite', async () => {
        await setState(NOW - DAY);
        // Stored scope keeps the manufacture windows and the serial
        // restriction as separate lists with no pairing between
        // them. A notice stating grouped (serial, date) pairs could
        // pair this serial range with the other window, so a serial
        // inside the range plus a year inside one window does not
        // prove the unit is in the group either restriction came
        // from.
        await notice({
            models: [{ normalized: 'ABC1234' }],
            scope: {
                serialRanges: [{ from: 'LT1000', to: 'LT2000' }],
                manufactureFrom: '2020-01-01', manufactureTo: '2022-12-31',
                manufactureWindows: [
                    { from: '2020-01-01', to: '2020-12-31' },
                    { from: '2022-01-01', to: '2022-12-31' },
                ],
            },
        });
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'ABC1234', serial: 'LT1500', manufactureYear: 2022 }, NOW)).tier)
            .toBe('possible');

        // The single-window equivalent has no pairing to lose: the
        // same serial and year confirm the recall.
        await notice({
            models: [{ normalized: 'DEF5678' }],
            scope: {
                serialRanges: [{ from: 'LT1000', to: 'LT2000' }],
                manufactureFrom: '2022-01-01', manufactureTo: '2022-12-31',
                manufactureWindows: [
                    { from: '2022-01-01', to: '2022-12-31' },
                ],
            },
        });
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'DEF5678', serial: 'LT1500', manufactureYear: 2022 }, NOW)).tier)
            .toBe('recall');

        // Multiple windows without a serial restriction are
        // unchanged: a year inside one window still confirms.
        await notice({
            models: [{ normalized: 'GHI9012' }],
            scope: {
                manufactureFrom: '2020-01-01', manufactureTo: '2022-12-31',
                manufactureWindows: [
                    { from: '2020-01-01', to: '2020-12-31' },
                    { from: '2022-01-01', to: '2022-12-31' },
                ],
            },
        });
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'GHI9012', manufactureYear: 2022 }, NOW)).tier)
            .toBe('recall');
    });

    it('adjacent manufacture windows merged into one span with a serial restriction read possible, not definite', async () => {
        await setState(NOW - DAY);
        // Two adjacent stated windows merge into one stored span for
        // date coverage. The stated count survives extraction, so the
        // pairing guard still sees several windows beside the serial
        // restriction: a serial inside the range plus a year inside
        // the merged span can be a cross-group combination.
        const scope = extractSerialScope(
            'Units with serial numbers LT1000-LT2000 are included. '
            + 'Boilers manufactured between January 2020 and December 2020 are included. '
            + 'Boilers manufactured between January 2021 and December 2021 are also included.',
        );
        expect(scope.manufactureWindows).toBeUndefined();
        await notice({ models: [{ normalized: 'ABC1234' }], scope });
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'ABC1234', serial: 'LT1500', manufactureYear: 2021 }, NOW)).tier)
            .toBe('possible');

        // The single stated window equivalent has no pairing to lose.
        await notice({
            models: [{ normalized: 'DEF5678' }],
            scope: {
                serialRanges: [{ from: 'LT1000', to: 'LT2000' }],
                manufactureFrom: '2020-01-01', manufactureTo: '2021-12-31',
                statedManufactureWindowCount: 1,
            },
        });
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'DEF5678', serial: 'LT1500', manufactureYear: 2021 }, NOW)).tier)
            .toBe('recall');

        // A legacy stored scope without the count keeps its previous
        // behaviour: one stored span beside a serial restriction
        // still confirms.
        await notice({
            models: [{ normalized: 'GHI9012' }],
            scope: {
                serialRanges: [{ from: 'LT1000', to: 'LT2000' }],
                manufactureFrom: '2020-01-01', manufactureTo: '2021-12-31',
            },
        });
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'GHI9012', serial: 'LT1500', manufactureYear: 2021 }, NOW)).tier)
            .toBe('recall');

        // Several stated windows without a serial restriction are
        // unchanged: a year inside the merged span still confirms.
        await notice({
            models: [{ normalized: 'JKL3456' }],
            scope: {
                manufactureFrom: '2020-01-01', manufactureTo: '2021-12-31',
                statedManufactureWindowCount: 2,
            },
        });
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'JKL3456', manufactureYear: 2021 }, NOW)).tier)
            .toBe('recall');

        // A malformed stored count is undecidable, never a definite
        // recall on a scope that cannot be trusted whole.
        for (const [model, count] of [
            ['MNO7890', '2'], ['PQR1234', 0], ['STU5678', 1.5],
        ] as const) {
            await notice({
                models: [{ normalized: model }],
                rawScopeJson: JSON.stringify({
                    ...emptyScope,
                    serialRanges: [{ from: 'LT1000', to: 'LT2000' }],
                    manufactureFrom: '2020-01-01', manufactureTo: '2021-12-31',
                    statedManufactureWindowCount: count,
                }),
            });
            expect((await checkRecalls(db,
                { brand: 'Acme', model, serial: 'LT1500', manufactureYear: 2021 }, NOW)).tier)
                .toBe('possible');
        }
    });

    it('a serial range at a different width than the serial is undecidable', async () => {
        await setState(NOW - DAY);
        // String order matches serial order only at equal width:
        // ABC500 sits between ABC100 and ABC1000 as a serial, but
        // string comparison reads it outside that range.
        await notice({
            models: [{ normalized: 'ABC1234' }],
            scope: { serialRanges: [{ from: 'ABC100', to: 'ABC1000' }] },
        });
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'ABC1234', serial: 'ABC500' }, NOW)).tier)
            .toBe('possible');
        // A shorter serial string-compares inside LT1000-LT2000;
        // that must not confirm a definite recall either.
        await notice({
            models: [{ normalized: 'DEF5678' }],
            scope: { serialRanges: [{ from: 'LT1000', to: 'LT2000' }] },
        });
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'DEF5678', serial: 'LT15' }, NOW)).tier)
            .toBe('possible');
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'DEF5678', serial: 'LT15000' }, NOW)).tier)
            .toBe('possible');
        // Equal-width serials still decide both ways.
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'DEF5678', serial: 'LT1500' }, NOW)).tier)
            .toBe('recall');
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'DEF5678', serial: 'ZZ9000' }, NOW)).tier)
            .toBe('none');
        // Ranges are alternatives: a hit in one comparable range
        // confirms the serial dimension however wide a sibling
        // range is.
        await notice({
            models: [{ normalized: 'GHI9012' }],
            scope: {
                serialRanges: [
                    { from: 'LT1000', to: 'LT2000' },
                    { from: 'ABC100', to: 'ABC1000' },
                ],
            },
        });
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'GHI9012', serial: 'LT1500' }, NOW)).tier)
            .toBe('recall');
    });

    it('a malformed sibling window does not discard a valid covering window', async () => {
        await setState(NOW - DAY);
        await notice({
            models: [{ normalized: 'ABC1234' }],
            scope: {
                serialRanges: [{ from: 'LT1000', to: 'LT2000' }],
                manufactureWindows: [
                    { from: '2020-01-01', to: '2020-12-31' },
                    { from: '2022-12-31', to: '2022-01-01' },
                ],
            },
        });
        // The valid window covers the manufacture year: that is
        // positive evidence the malformed sibling cannot erase, so
        // an outside serial keeps the notice possible instead of
        // excluding it. It still never confirms a definite recall.
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'ABC1234', serial: 'ZZ9000', manufactureYear: 2020 }, NOW)).tier)
            .toBe('possible');
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'ABC1234', serial: 'LT1500', manufactureYear: 2020 }, NOW)).tier)
            .toBe('possible');
    });

    it('fuel excludes a notice naming another fuel, with the reason shown', async () => {
        await setState(NOW - DAY);
        await notice({
            models: [{ normalized: 'WH50' }], brands: ['acme'], types: ['water_heater'],
            title: 'Acme Electric Water Heaters Recalled',
            productName: 'Electric water heater',
        });
        const gas = await checkRecalls(db,
            { brand: 'Acme', model: 'WH50', fuel: 'Natural Gas' }, NOW);
        expect(gas.tier).toBe('none');
        expect(gas.notices[0]).toMatchObject({ level: 'quiet', reason: 'fuel_mismatch' });
        const electric = await checkRecalls(db,
            { brand: 'Acme', model: 'WH50', fuel: 'Electric' }, NOW);
        expect(electric.tier).toBe('recall');
        // No recorded fuel cannot exclude.
        const unknown = await checkRecalls(db, { brand: 'Acme', model: 'WH50' }, NOW);
        expect(unknown.tier).toBe('recall');
    });

    it('a generic gas plate matches a natural-gas notice but not an electric one', async () => {
        await setState(NOW - DAY);
        await notice({
            models: [{ normalized: 'WH60' }], brands: ['acme'], types: ['water_heater'],
            title: 'Acme Natural Gas Water Heaters Recalled',
        });
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'WH60', fuel: 'Gas' }, NOW)).tier).toBe('recall');
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'WH60', fuel: 'Propane' }, NOW)).tier).toBe('none');
    });

    it('LPG and diesel notices name their fuel like the plate does', async () => {
        await setState(NOW - DAY);
        await notice({
            models: [{ normalized: 'WH61' }], brands: ['acme'], types: ['water_heater'],
            title: 'Acme LPG Water Heaters Recalled',
        });
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'WH61', fuel: 'Propane' }, NOW)).tier).toBe('recall');
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'WH61', fuel: 'Natural Gas' }, NOW)).tier).toBe('none');
        await notice({
            models: [{ normalized: 'WH62' }], brands: ['acme'], types: ['water_heater'],
            title: 'Acme Diesel Water Heaters Recalled',
        });
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'WH62', fuel: 'Oil' }, NOW)).tier).toBe('recall');
        expect((await checkRecalls(db,
            { brand: 'Acme', model: 'WH62', fuel: 'Electric' }, NOW)).tier).toBe('none');
    });

    it('possible notices name the missing evidence and the scope end year', async () => {
        await setState(NOW - DAY);
        await notice({
            models: [{ normalized: 'WH70' }], brands: ['acme'], types: ['water_heater'],
            scope: { manufactureFrom: '2019-01-01', manufactureTo: '2021-12-31' },
        });
        const noYear = await checkRecalls(db, { brand: 'Acme', model: 'WH70' }, NOW);
        expect(noYear.tier).toBe('possible');
        expect(noYear.notices[0]).toMatchObject({
            level: 'possible', reason: 'manufacture_year_unknown', scopeEndYear: 2021,
        });
        const madeAfter = await checkRecalls(db,
            { brand: 'Acme', model: 'WH70', manufactureYear: 2023 }, NOW);
        expect(madeAfter.tier).toBe('none');
        expect(madeAfter.notices[0]).toMatchObject({
            level: 'quiet', reason: 'made_after_notice', scopeEndYear: 2021,
        });
        const madeBefore = await checkRecalls(db,
            { brand: 'Acme', model: 'WH70', manufactureYear: 2015 }, NOW);
        expect(madeBefore.notices[0]).toMatchObject({
            level: 'quiet', reason: 'made_before_notice',
        });
    });

    it('brand-only quiet notices say whether the type is unknown or different', async () => {
        await setState(NOW - DAY);
        await notice({ brands: ['friedrich'], types: ['air_conditioner'] });
        const untyped = await checkRecalls(db,
            { brand: 'Friedrich', model: 'UNKNOWN1' }, NOW);
        expect(untyped.tier).toBe('quiet');
        expect(untyped.notices[0]).toMatchObject({
            level: 'quiet', reason: 'equipment_type_unknown',
        });
        const offType = await checkRecalls(db,
            { brand: 'Friedrich', model: 'UNKNOWN1', equipmentType: 'refrigerator' }, NOW);
        expect(offType.notices[0]).toMatchObject({
            level: 'quiet', reason: 'type_mismatch',
        });
        const sameType = await checkRecalls(db,
            { brand: 'Friedrich', model: 'UNKNOWN1', equipmentType: 'AC' }, NOW);
        expect(sameType.notices[0]).toMatchObject({
            level: 'possible', reason: 'brand_same_type',
        });
    });
});
