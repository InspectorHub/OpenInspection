/**
 * Rating-model scheme v11.6 (§2, §6) — report-side resolution.
 *
 * Pins the flipped precedence (embedded snapshot first, frozen second, live
 * library row never consulted), the per-item resolution for custom items,
 * the orphan bucket rule in the report stats, and the results-row freeze
 * (snapshot standard or default five-level, never the library row).
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import {
    buildItemRatingLevels,
    buildReportSections,
    resolveItemReportLevels,
    resolveReportLevels,
} from '../../../server/services/inspection/inspection-report-sections';
import {
    computeReportStats,
    DEFAULT_FIVE_RATING_LEVELS,
    getItemRatingBucket,
    type RatingLevel,
} from '../../../server/lib/report-utils';
import { InspectionResultsService } from '../../../server/services/inspection/inspection-results.service';
import * as schema from '../../../server/lib/db/schema';
import { createTestDb, setupSchema } from '../db';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';

import { lazyD1 } from '../helpers/d1-binding';
const testD1 = lazyD1();

const STANDARD: RatingLevel[] = [
    { id: 'S', label: 'Satisfactory', abbreviation: 'SAT', color: '#22c55e', severity: 'good', isDefect: false },
    { id: 'M', label: 'Monitor', abbreviation: 'MON', color: '#f59e0b', severity: 'marginal', isDefect: false },
    { id: 'D', label: 'Defect', abbreviation: 'DEF', color: '#ef4444', severity: 'significant', isDefect: true },
    { id: 'NI', label: 'Not Inspected', abbreviation: 'NI', color: '#9ca3af', severity: 'minor', isDefect: false },
    { id: 'NP', label: 'Not Present', abbreviation: 'NP', color: '#6b7280', severity: 'minor', isDefect: false },
];

const LIBRARY_LEVELS = [
    { id: 'L1', label: 'Good', abbreviation: 'G', color: '#22c55e', severity: 'good', isDefect: false, order: 0 },
    { id: 'L2', label: 'Bad', abbreviation: 'B', color: '#ef4444', severity: 'significant', isDefect: true, order: 1 },
];

describe('resolveReportLevels — flipped precedence (§6)', () => {
    it('prefers the embedded snapshot standard over an old frozen library standard', () => {
        const levels = resolveReportLevels({
            resultsRow: { ratingSystemSnapshot: { id: 'lib', levels: LIBRARY_LEVELS } },
            inspectionSnapshot: { ratingSystem: { levels: STANDARD } },
            schemaData: { sections: [], ratingSystem: { levels: STANDARD } },
        });
        expect(levels.map((l) => l.id)).toEqual(['S', 'M', 'D', 'NI', 'NP']);
    });

    it('falls back to the frozen snapshot when the snapshot has no embedded standard', () => {
        const levels = resolveReportLevels({
            resultsRow: { ratingSystemSnapshot: { id: 'lib', levels: LIBRARY_LEVELS } },
            inspectionSnapshot: { sections: [] },
            schemaData: { sections: [] },
        });
        expect(levels.map((l) => l.id)).toEqual(['L1', 'L2']);
    });

    it('returns empty when neither the snapshot nor a freeze exists (caller applies the default five-level)', () => {
        const levels = resolveReportLevels({
            resultsRow: {},
            inspectionSnapshot: { sections: [] },
            schemaData: { sections: [] },
        });
        expect(levels).toEqual([]);
    });

    it('maps the legacy schemaData path instead of passing it through raw', () => {
        // A stored legacy level has no abbreviation / color / isDefect —
        // that is exactly what the mapper derives, so the fixture is raw
        // on purpose (production casts the same way at the legacy branch).
        const legacyLevels = [
            { id: 'X', label: 'Broken', severity: 'significant' },
        ] as unknown as RatingLevel[];
        const levels = resolveReportLevels({
            resultsRow: {},
            inspectionSnapshot: { sections: [] },
            schemaData: {
                sections: [],
                ratingSystem: {
                    levels: legacyLevels,
                },
            },
        });
        // Raw passthrough used to leave isDefect unset; the mapper derives it.
        expect(levels[0]).toMatchObject({ id: 'X', severity: 'significant', isDefect: true });
    });
});

describe('resolveItemReportLevels / buildItemRatingLevels (§2)', () => {
    const customItem = {
        id: 'roof',
        label: 'Roof',
        ratingOptions: ['Poor', 'Fair'],
        ratingCustom: { defectOptions: ['Poor'] },
    };
    const followItem = { id: 'gutter', label: 'Gutter', ratingOptions: ['Satisfactory', 'Defect'] };

    it('returns the standard unchanged for a follow item', () => {
        expect(resolveItemReportLevels(followItem, STANDARD)).toBe(STANDARD);
    });

    it('resolves a custom item against its own words', () => {
        const levels = resolveItemReportLevels(customItem, STANDARD);
        expect(levels.map((l) => l.id)).toEqual(['Poor', 'Fair']);
        expect(levels[0]).toMatchObject({ severity: 'significant', isDefect: true });
        expect(levels[1]).toMatchObject({ severity: 'marginal', isDefect: false });
    });

    it('buildItemRatingLevels only includes custom items, keyed by item id', () => {
        const map = buildItemRatingLevels(
            { sections: [{ id: 's1', title: 'Roof', items: [customItem, followItem] }] },
            STANDARD,
        );
        expect(Object.keys(map)).toEqual(['roof']);
        expect(map.roof!.map((l) => l.id)).toEqual(['Poor', 'Fair']);
    });
});

describe('getItemRatingBucket (§2 orphan rule)', () => {
    it('buckets a matched level by its severity', () => {
        expect(getItemRatingBucket('D', STANDARD)).toBe('defect');
        expect(getItemRatingBucket('S', STANDARD)).toBe('satisfactory');
        expect(getItemRatingBucket('NI', STANDARD)).toBe('other');
    });

    it('counts an orphan defect-keyword value as a defect, a non-defect orphan as other', () => {
        expect(getItemRatingBucket('Poor', STANDARD)).toBe('defect');
        expect(getItemRatingBucket('Fair', STANDARD)).toBe('other');
        expect(getItemRatingBucket(null, STANDARD)).toBe('other');
    });
});

describe('computeReportStats — per-item levels (§2)', () => {
    it('buckets custom and orphan ratings per item, not against the single standard', () => {
        const sections = [
            {
                id: 's1',
                title: 'Roof',
                items: [
                    { id: 'follow', label: 'Follow', ratingOptions: ['Satisfactory', 'Defect'] },
                    { id: 'custom', label: 'Custom', ratingOptions: ['Poor', 'Fair'], ratingCustom: { defectOptions: ['Poor'] } },
                    { id: 'orphan-defect', label: 'Orphan defect', ratingOptions: ['Satisfactory', 'Defect'] },
                    { id: 'orphan-neutral', label: 'Orphan neutral', ratingOptions: ['Satisfactory', 'Defect'] },
                ],
            },
        ];
        const results = {
            follow: { rating: 'D' },
            custom: { rating: 'Poor' },
            'orphan-defect': { rating: 'Poor' },
            'orphan-neutral': { rating: 'Fair' },
        };
        const stats = computeReportStats(
            sections as never,
            results as never,
            STANDARD,
            (_sectionId, item) => resolveItemReportLevels(item as never, STANDARD),
        );
        expect(stats.defect).toBe(3);
        expect(stats.other).toBe(1);
        expect(stats.satisfactory).toBe(0);
        expect(stats.sectionDefects).toEqual({ s1: 3 });
    });
});

describe('DEFAULT_FIVE_RATING_LEVELS (§2)', () => {
    it('is the five-level preset with Not Present', () => {
        expect(DEFAULT_FIVE_RATING_LEVELS.map((l) => l.id)).toEqual([
            'Satisfactory',
            'Monitor',
            'Defect',
            'Not Inspected',
            'Not Present',
        ]);
        expect(DEFAULT_FIVE_RATING_LEVELS[2]).toMatchObject({ severity: 'significant', isDefect: true });
    });
});

const TENANT = '00000000-0000-0000-0000-000000000001';
const USER_ID = '00000000-0000-0000-0000-000000000300';
const INSP_ID = '00000000-0000-0000-0000-000000000010';

describe('updateResults freeze (§2)', () => {
    let db: BetterSQLite3Database<typeof schema>;
    let svc: InspectionResultsService;

    async function seedInspection(templateSnapshot: unknown, templateId?: string) {
        await db.insert(schema.inspections).values({
            id: INSP_ID, tenantId: TENANT,
            inspectorId: USER_ID,
            propertyAddress: '1 Main St',
            date: '2026-06-01', status: 'completed',
            paymentStatus: 'unpaid', price: 50000,
            agreementRequired: false, paymentRequired: false,
            templateId: templateId ?? null,
            templateSnapshot: templateSnapshot as never,
            createdAt: new Date(),
        });
    }

    beforeEach(async () => {
        const fixture = createTestDb();
        db = fixture.db;
        await setupSchema(fixture.sqlite);
        await db.insert(schema.tenants).values({
            id: TENANT, slug: 's', status: 'active',
            deploymentMode: 'shared', tier: 'free', createdAt: new Date(),
        });
        await db.insert(schema.users).values({
            id: USER_ID, tenantId: TENANT, email: 'i@x', passwordHash: 'x',
            role: 'inspector', createdAt: new Date(),
        });
        testD1.use(db);
        svc = new InspectionResultsService(testD1.binding);
    });

    async function frozenSnapshot() {
        const row = await db.select().from(schema.inspectionResults)
            .where(eq(schema.inspectionResults.inspectionId, INSP_ID)).get();
        return row?.ratingSystemSnapshot as { name?: string; levels?: Array<{ id: string }> } | null;
    }

    it('freezes the snapshot embedded standard on first results write', async () => {
        await seedInspection({
            schemaVersion: 2,
            sections: [],
            ratingSystem: { name: 'Custom', levels: STANDARD },
        });
        await svc.updateResults(INSP_ID, TENANT, {});
        const snap = await frozenSnapshot();
        expect(snap?.name).toBe('Custom');
        expect(snap?.levels?.map((l) => l.id)).toEqual(['S', 'M', 'D', 'NI', 'NP']);
        const row = await db.select().from(schema.inspectionResults)
            .where(eq(schema.inspectionResults.inspectionId, INSP_ID)).get();
        expect(row?.ratingSystemId).toBeNull();
    });

    it('freezes the default five-level when the snapshot has no standard', async () => {
        await seedInspection({ schemaVersion: 2, sections: [] });
        await svc.updateResults(INSP_ID, TENANT, {});
        const snap = await frozenSnapshot();
        expect(snap?.levels?.map((l) => l.id)).toEqual([
            'Satisfactory', 'Monitor', 'Defect', 'Not Inspected', 'Not Present',
        ]);
    });

    it('never freezes from the library row, even when the template binds one', async () => {
        const sysId = '00000000-0000-0000-0000-000000000020';
        await db.insert(schema.ratingSystems).values({
            id: sysId, tenantId: TENANT, name: 'Library', slug: 'library',
            description: null, levels: LIBRARY_LEVELS as never,
            isDefault: false, isSeed: false, createdAt: new Date(), updatedAt: new Date(),
        });
        const tplId = '00000000-0000-0000-0000-000000000021';
        await db.insert(schema.templates).values({
            id: tplId, tenantId: TENANT, name: 'T',
            schema: { schemaVersion: 2, sections: [] },
            version: 1, createdAt: new Date(),
            ratingSystemId: sysId,
        });
        await seedInspection({ schemaVersion: 2, sections: [] }, tplId);
        await svc.updateResults(INSP_ID, TENANT, {});
        const snap = await frozenSnapshot();
        expect(snap?.levels?.map((l) => l.id)).toEqual([
            'Satisfactory', 'Monitor', 'Defect', 'Not Inspected', 'Not Present',
        ]);
    });
});

describe('buildReportSections — ratingCustom passthrough (§2)', () => {
    it('carries the per-item override marker so the editor can resolve per-item levels', () => {
        const sections = [
            {
                id: 's1',
                title: 'Roof',
                items: [
                    { id: 'custom', label: 'Custom', type: 'rich', ratingOptions: ['Good', 'Poor'], ratingCustom: { defectOptions: ['Poor'] }, tabs: { information: [], limitations: [], defects: [] } },
                    { id: 'follow', label: 'Follow', type: 'rich', ratingOptions: ['Satisfactory', 'Defect'], tabs: { information: [], limitations: [], defects: [] } },
                ],
            },
        ];
        const stats = computeReportStats(
            sections as never,
            {} as never,
            STANDARD,
            (_sectionId, item) => resolveItemReportLevels(item as never, STANDARD),
        );
        const out = buildReportSections({
            schemaData: { sections } as never,
            resultData: {} as never,
            levels: STANDARD,
            stats,
            makePhotoUrl: (key: string) => key,
            defectCategories: [],
        });
        const items = out[0]?.items as Array<{ id: string; ratingCustom?: unknown }>;
        // The loader overlays the editor's sections with these report
        // sections: a marker dropped here never reaches the editor, so the
        // custom badge and the per-item levels silently vanish.
        expect(items.find((i) => i.id === 'custom')?.ratingCustom).toEqual({ defectOptions: ['Poor'] });
        expect(items.find((i) => i.id === 'follow')?.ratingCustom).toBeNull();
    });
});

describe('buildReportSections — default comment scope', () => {
    const sections = [{
        id: 's1', title: 'Roof',
        items: [{
            id: 'covering', label: 'Covering', type: 'rich',
            tabs: {
                information: [
                    { id: 'cond', title: 'Condition', comment: 'No visible defects.', default: true, defaultWhen: 'when-satisfactory' },
                    { id: 'scope', title: 'Scope', comment: 'Visual only.', default: true },
                ],
                limitations: [],
                defects: [
                    { id: 'd1', title: 'Cracked', category: 'safety', location: '', comment: 'Crack.', photos: [], default: true, defaultWhen: 'when-satisfactory' },
                ],
            },
        }],
    }];
    function includedFor(result: Record<string, unknown>) {
        const stats = computeReportStats(sections as never, {} as never, STANDARD,
            (_sectionId, item) => resolveItemReportLevels(item as never, STANDARD));
        const out = buildReportSections({
            schemaData: { sections } as never,
            resultData: { '_default:s1:covering': result } as never,
            levels: STANDARD, stats, makePhotoUrl: (key: string) => key, defectCategories: [],
        });
        const item = out[0]?.items[0] as unknown as {
            resolvedTabs: { information: Array<{ id: string; included: boolean }>; defects: Array<{ id: string; included: boolean }> };
        };
        return {
            information: Object.fromEntries(item.resolvedTabs.information.map((e) => [e.id, e.included])),
            defects: Object.fromEntries(item.resolvedTabs.defects.map((e) => [e.id, e.included])),
        };
    }

    it('unrated and defect-rated items exclude when-satisfactory defaults; always defaults stay', () => {
        expect(includedFor({})).toEqual({ information: { cond: false, scope: true }, defects: { d1: false } });
        expect(includedFor({ rating: 'D' }).information.cond).toBe(false);
        expect(includedFor({ rating: 'NI' }).information.cond).toBe(false);
        expect(includedFor({ rating: 'NP' }).information.cond).toBe(false);
    });

    it('a satisfactory rating includes when-satisfactory defaults', () => {
        expect(includedFor({ rating: 'S' })).toEqual({ information: { cond: true, scope: true }, defects: { d1: true } });
    });

    it('an explicit switch wins over the scope in both directions', () => {
        const off = includedFor({ rating: 'S', tabs: { information: [{ cannedId: 'cond', included: false }] } });
        expect(off.information.cond).toBe(false);
        const on = includedFor({ tabs: { information: [{ cannedId: 'cond', included: true }] } });
        expect(on.information.cond).toBe(true);
    });
});
