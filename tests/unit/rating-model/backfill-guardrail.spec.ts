/**
 * Rating-model scheme v11.6, §5/§6/§9 — bulk apply (dry-run + apply),
 * one-click backfill, and the library guardrail (dependents, save confirm,
 * delete block).
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { RatingSystemService } from '../../../server/services/rating-system.service';
import * as schema from '../../../server/lib/db/schema';
import { createTestDb, setupSchema } from '../db';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';

import { lazyD1 } from '../helpers/d1-binding';
const testD1 = lazyD1();

const TENANT = '00000000-0000-0000-0000-000000000001';

const LIB_LEVELS = [
    { id: 'L1', label: 'Good', abbreviation: 'G', color: '#22c55e', severity: 'good', isDefect: false, order: 0 },
    { id: 'L2', label: 'Bad', abbreviation: 'B', color: '#ef4444', severity: 'significant', isDefect: true, order: 1 },
];
const NEW_LEVELS = [
    { id: 'N1', label: 'OK', abbreviation: 'OK', color: '#22c55e', severity: 'good', isDefect: false, order: 0 },
    { id: 'N2', label: 'Watch', abbreviation: 'W', color: '#f59e0b', severity: 'marginal', isDefect: false, order: 1 },
    { id: 'N3', label: 'Fix', abbreviation: 'F', color: '#ef4444', severity: 'significant', isDefect: true, order: 2 },
];
const DEFAULT_LEVELS = [
    { id: 'D1', label: 'Pass', abbreviation: 'P', color: '#22c55e', severity: 'good', isDefect: false, order: 0 },
    { id: 'D2', label: 'Fail', abbreviation: 'F', color: '#ef4444', severity: 'significant', isDefect: true, order: 1 },
];

const LIB_ID = '00000000-0000-0000-0000-000000000020';
const NEW_ID = '00000000-0000-0000-0000-000000000021';
const DEFAULT_ID = '00000000-0000-0000-0000-000000000022';
const T_BOUND = '00000000-0000-0000-0000-000000000023';
const T_DEFAULT = '00000000-0000-0000-0000-000000000024';
const T_BACKFILLED = '00000000-0000-0000-0000-000000000025';
const T_OTHER = '00000000-0000-0000-0000-000000000026';
const T_MIXED = '00000000-0000-0000-0000-000000000027';

function rich(id: string, label: string, words: string[]) {
    return { id, label, type: 'rich', ratingOptions: words, tabs: { defects: [], information: [], limitations: [] } };
}
function tplSchema(items: unknown[], embedded?: unknown) {
    return {
        schemaVersion: 2,
        sections: [{ id: 's1', title: 'S', items }],
        ...(embedded ? { ratingSystem: embedded } : {}),
    };
}

describe('library guardrail — dependentTemplates (§6)', () => {
    let db: BetterSQLite3Database<typeof schema>;
    let svc: RatingSystemService;

    beforeEach(async () => {
        const fixture = createTestDb();
        db = fixture.db;
        await setupSchema(fixture.sqlite);
        await db.insert(schema.tenants).values({
            id: TENANT, slug: 's', status: 'active',
            deploymentMode: 'shared', tier: 'free', createdAt: new Date(),
        });
        await db.insert(schema.ratingSystems).values([
            { id: LIB_ID, tenantId: TENANT, name: 'Library', slug: 'library', description: null, levels: LIB_LEVELS as never, isDefault: false, isSeed: false, createdAt: new Date(), updatedAt: new Date() },
            { id: NEW_ID, tenantId: TENANT, name: 'New', slug: 'new', description: null, levels: NEW_LEVELS as never, isDefault: false, isSeed: false, createdAt: new Date(), updatedAt: new Date() },
            { id: DEFAULT_ID, tenantId: TENANT, name: 'Default', slug: 'default', description: null, levels: DEFAULT_LEVELS as never, isDefault: true, isSeed: false, createdAt: new Date(), updatedAt: new Date() },
        ]);
        await db.insert(schema.templates).values([
            { id: T_BOUND, tenantId: TENANT, name: 'Bound', schema: tplSchema([rich('i1', 'Follow', ['Good', 'Bad']), rich('i2', 'Custom', ['Poor', 'Fair'])]), version: 1, createdAt: new Date(), ratingSystemId: LIB_ID },
            { id: T_DEFAULT, tenantId: TENANT, name: 'ViaDefault', schema: tplSchema([rich('i1', 'Follow', ['Pass', 'Fail'])]), version: 1, createdAt: new Date(), ratingSystemId: null },
            { id: T_BACKFILLED, tenantId: TENANT, name: 'Backfilled', schema: tplSchema([rich('i1', 'Follow', ['Good', 'Bad'])], { name: 'Library', levels: LIB_LEVELS }), version: 1, createdAt: new Date(), ratingSystemId: LIB_ID },
            { id: T_OTHER, tenantId: TENANT, name: 'Other', schema: tplSchema([rich('i1', 'Follow', ['OK', 'Watch', 'Fix'])]), version: 1, createdAt: new Date(), ratingSystemId: NEW_ID },
            { id: T_MIXED, tenantId: TENANT, name: 'Mixed', schema: tplSchema([rich('i1', 'Follow', ['Pass', 'Fail']), rich('i2', 'Custom', ['Poor', 'Good'])]), version: 1, createdAt: new Date(), ratingSystemId: null },
        ]);
        testD1.use(db);
        svc = new RatingSystemService(testD1.binding);
    });

    async function readTemplate(id: string) {
        const row = await db.select().from(schema.templates).where(eq(schema.templates.id, id)).get();
        return row?.schema as { sections: Array<{ items: Array<{ id: string; ratingOptions?: string[]; ratingCustom?: Record<string, unknown> }> }>; ratingSystem?: { name: string }; ratingBackfillPendingConfirm?: boolean };
    }

    it('lists bound un-backfilled templates, not backfilled ones or other rows', async () => {
        const deps = await svc.dependentTemplates(LIB_ID, TENANT);
        expect(deps).toEqual([{ id: T_BOUND, name: 'Bound', via: 'bound' }]);
    });

    it('lists default-fallback templates for the default row', async () => {
        const deps = await svc.dependentTemplates(DEFAULT_ID, TENANT);
        expect(deps.map((d) => `${d.id}:${d.via}`).sort()).toEqual([
            `${T_DEFAULT}:default`,
            `${T_MIXED}:default`,
        ]);
    });

    it('one-click backfill marks custom items, embeds the standard, sets the flag', async () => {
        const result = await svc.backfillTemplate(TENANT, T_BOUND);
        expect(result).toMatchObject({ changed: true, custom: 1, guessed: 1, orderDeviating: 1, pendingConfirm: true });
        const after = await readTemplate(T_BOUND);
        const items = after.sections[0]!.items;
        expect(items[0]!.ratingCustom).toBeUndefined();
        expect(items[1]!.ratingCustom).toMatchObject({ defectOptions: ['Poor'], pendingDefectReview: ['Poor'] });
        expect(after.ratingSystem?.name).toBe('Library');
        expect(after.ratingBackfillPendingConfirm).toBe(true);
        const row = await db.select().from(schema.templates).where(eq(schema.templates.id, T_BOUND)).get();
        expect(row?.version).toBe(2);
        // Backfilled templates leave the guardrail list.
        expect(await svc.dependentTemplates(LIB_ID, TENANT)).toEqual([]);
    });

    it('one-click backfill is idempotent — second run writes nothing', async () => {
        await svc.backfillTemplate(TENANT, T_BOUND);
        const second = await svc.backfillTemplate(TENANT, T_BOUND);
        expect(second.changed).toBe(false);
        const row = await db.select().from(schema.templates).where(eq(schema.templates.id, T_BOUND)).get();
        expect(row?.version).toBe(2);
    });

    it('dry-run reports N/C/K per template without writing', async () => {
        const trials = await svc.dryRunBulkApply(TENANT, NEW_ID, [T_MIXED, T_DEFAULT]);
        expect(trials).toEqual([
            { templateId: T_MIXED, name: 'Mixed', follow: 1, custom: 1, orderDeviating: 1, guessed: 1 },
            { templateId: T_DEFAULT, name: 'ViaDefault', follow: 1, custom: 0, orderDeviating: 0, guessed: 0 },
        ]);
        const row = await db.select().from(schema.templates).where(eq(schema.templates.id, T_MIXED)).get();
        expect(row?.version).toBe(1);
        expect((row?.schema as { ratingSystem?: unknown }).ratingSystem).toBeUndefined();
    });

    it('apply writes the new standard and re-derives follow items, keeping custom words', async () => {
        const results = await svc.applyBulkApply(TENANT, NEW_ID, [T_MIXED]);
        expect(results[0]).toMatchObject({ templateId: T_MIXED, follow: 1, custom: 1, orderDeviating: 1, guessed: 1, applied: true });
        const after = await readTemplate(T_MIXED);
        expect(after.ratingSystem?.name).toBe('New');
        const items = after.sections[0]!.items;
        // Follow item re-derived to the new standard's labels.
        expect(items[0]!.ratingOptions).toEqual(['OK', 'Watch', 'Fix']);
        expect(items[0]!.ratingCustom).toBeUndefined();
        // Custom item keeps its words and marker.
        expect(items[1]!.ratingOptions).toEqual(['Poor', 'Good']);
        expect(items[1]!.ratingCustom).toMatchObject({ defectOptions: ['Poor'], pendingDefectReview: ['Poor'] });
        // Flag recomputed against the NEW standard: the guessed word is still
        // unreviewed, so it stays set.
        expect(after.ratingBackfillPendingConfirm).toBe(true);
        const row = await db.select().from(schema.templates).where(eq(schema.templates.id, T_MIXED)).get();
        expect(row?.version).toBe(2);
    });

    it('saving a levels rewrite with dependents needs an explicit confirm', async () => {
        const levels = [
            { abbreviation: 'G', label: 'Good', color: '#22c55e', severity: 'good' },
            { abbreviation: 'B', label: 'Bad', color: '#ef4444', severity: 'significant', isDefect: true },
        ] as never;
        await expect(svc.update(LIB_ID, TENANT, { levels })).rejects.toThrow(/still resolve through/);
        await expect(svc.update(LIB_ID, TENANT, { levels, confirmUnbackfilledDependents: true })).resolves.toMatchObject({ id: LIB_ID });
        // A name-only save needs no confirm.
        await expect(svc.update(LIB_ID, TENANT, { name: 'Library 2' })).resolves.toMatchObject({ name: 'Library 2' });
    });

    it('deleting with dependents is blocked (bound and default-fallback alike)', async () => {
        await expect(svc.delete(LIB_ID, TENANT)).rejects.toThrow(/template/);
        await expect(svc.delete(DEFAULT_ID, TENANT)).rejects.toThrow(/template/);
        await svc.backfillTemplate(TENANT, T_BOUND);
        await expect(svc.delete(LIB_ID, TENANT)).resolves.toEqual({ deleted: true });
    });
});
