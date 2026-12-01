/**
 * Rating-model scheme v11.6, §2 — creation-time standard resolution and the
 * client-carried offline snapshot.
 *
 * A new inspection's snapshot embeds the resolved standard (embedded →
 * library row → tenant default → default five-level), so the inspection is
 * frozen from birth. An offline create may carry the whole cached template
 * snapshot; the server uses it verbatim and a snapshot that fails validation
 * fails the replay instead of falling back to the live template.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { RatingSystemService } from '../../../server/services/rating-system.service';
import { createRequestScope } from '../../../server/lib/request-scope';
import { InspectionCoreService } from '../../../server/services/inspection/inspection-core.service';
import { InspectionRequestService } from '../../../server/services/inspection-request.service';
import * as schema from '../../../server/lib/db/schema';
import { createTestDb, setupSchema } from '../db';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { ScopedDB } from '../../../server/lib/db/scoped';
import { asScopedDbSource } from '../helpers/test-db';

import { lazyD1 } from '../helpers/d1-binding';
const testD1 = lazyD1();

const TENANT = '00000000-0000-0000-0000-000000000001';
const USER_ID = '00000000-0000-0000-0000-000000000300';

const LIBRARY_LEVELS = [
    { id: 'L1', label: 'Good', abbreviation: 'G', color: '#22c55e', severity: 'good', isDefect: false, order: 0 },
    { id: 'L2', label: 'Bad', abbreviation: 'B', color: '#ef4444', severity: 'significant', isDefect: true, order: 1 },
];
const EMBEDDED_LEVELS = [
    { id: 'E1', label: 'Pass', abbreviation: 'P', color: '#22c55e', severity: 'good' as const, isDefect: false },
    { id: 'E2', label: 'Fail', abbreviation: 'F', color: '#ef4444', severity: 'significant' as const, isDefect: true },
];

const LIBRARY_ID = '00000000-0000-0000-0000-000000000020';
const DEFAULT_ID = '00000000-0000-0000-0000-000000000021';
const LEGACY_TPL = '00000000-0000-0000-0000-000000000022';
const EMBEDDED_TPL = '00000000-0000-0000-0000-000000000023';
const PLAIN_TPL = '00000000-0000-0000-0000-000000000024';

describe('resolveCreationStandard / embedCreationStandard (§2)', () => {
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
            {
                id: LIBRARY_ID, tenantId: TENANT, name: 'Library', slug: 'library',
                description: null, levels: LIBRARY_LEVELS as never,
                isDefault: false, isSeed: false, createdAt: new Date(), updatedAt: new Date(),
            },
            {
                id: DEFAULT_ID, tenantId: TENANT, name: 'Default', slug: 'default',
                description: null, levels: EMBEDDED_LEVELS as never,
                isDefault: true, isSeed: false, createdAt: new Date(), updatedAt: new Date(),
            },
        ]);
        await db.insert(schema.templates).values([
            {
                id: LEGACY_TPL, tenantId: TENANT, name: 'Legacy',
                schema: { schemaVersion: 2, sections: [] },
                version: 3, createdAt: new Date(), ratingSystemId: LIBRARY_ID,
            },
            {
                id: EMBEDDED_TPL, tenantId: TENANT, name: 'Embedded',
                schema: { schemaVersion: 2, sections: [], ratingSystem: { name: 'Embedded', levels: EMBEDDED_LEVELS } },
                version: 1, createdAt: new Date(), ratingSystemId: null,
            },
            {
                id: PLAIN_TPL, tenantId: TENANT, name: 'Plain',
                schema: { schemaVersion: 2, sections: [] },
                version: 1, createdAt: new Date(), ratingSystemId: null,
            },
        ]);
        testD1.use(db);
        svc = new RatingSystemService(testD1.binding);
    });

    it('resolves the bound library row for a legacy template', async () => {
        const standard = await svc.resolveCreationStandard(TENANT, LEGACY_TPL);
        expect(standard.name).toBe('Library');
        expect(standard.levels.map((l) => l.id)).toEqual(['L1', 'L2']);
        expect(standard.levels[1]).toMatchObject({ severity: 'significant', isDefect: true });
    });

    it('falls back to the tenant default when the template binds no row', async () => {
        const standard = await svc.resolveCreationStandard(TENANT, PLAIN_TPL);
        expect(standard.name).toBe('Default');
        expect(standard.levels.map((l) => l.id)).toEqual(['E1', 'E2']);
    });

    it('falls back to the default five-level when there is no default row', async () => {
        await db.delete(schema.ratingSystems).where(eq(schema.ratingSystems.id, DEFAULT_ID));
        const standard = await svc.resolveCreationStandard(TENANT, PLAIN_TPL);
        expect(standard.name).toBe('Standard 5-Level');
        expect(standard.levels.map((l) => l.id)).toEqual([
            'Satisfactory', 'Monitor', 'Defect', 'Not Inspected', 'Not Present',
        ]);
    });

    it('leaves a snapshot with an embedded standard untouched', async () => {
        const snapshot = { schemaVersion: 2, sections: [], ratingSystem: { name: 'Embedded', levels: EMBEDDED_LEVELS } };
        await expect(svc.embedCreationStandard(TENANT, LEGACY_TPL, snapshot)).resolves.toBe(snapshot);
    });

    it('embeds the resolved standard into a snapshot without one', async () => {
        const snapshot = { schemaVersion: 2, sections: [{ id: 's1', title: 'Roof', items: [] }] };
        const embedded = await svc.embedCreationStandard(TENANT, LEGACY_TPL, snapshot) as {
            sections: unknown[]; ratingSystem: { name: string; levels: Array<{ id: string }> };
        };
        expect(embedded.sections).toEqual(snapshot.sections);
        expect(embedded.ratingSystem.name).toBe('Library');
        expect(embedded.ratingSystem.levels.map((l) => l.id)).toEqual(['L1', 'L2']);
    });

    it('getDefault prefers the default over an earlier seed, and falls back to the seed without one', async () => {
        await db.insert(schema.ratingSystems).values({
            id: '00000000-0000-0000-0000-000000000025', tenantId: TENANT, name: 'Seed', slug: 'seed',
            description: null, levels: LIBRARY_LEVELS as never,
            isDefault: false, isSeed: true, createdAt: new Date('2020-01-01'), updatedAt: new Date(),
        });
        expect((await svc.getDefault(TENANT))?.name).toBe('Default');
        await db.delete(schema.ratingSystems).where(eq(schema.ratingSystems.id, DEFAULT_ID));
        expect((await svc.getDefault(TENANT))?.name).toBe('Seed');
        await db.delete(schema.ratingSystems).where(eq(schema.ratingSystems.isSeed, true));
        expect(await svc.getDefault(TENANT)).toBeNull();
    });

    it('a read scope shares one resolution across creates and re-resolves with a fresh scope', async () => {
        const scoped = new RatingSystemService(testD1.binding, createRequestScope());
        expect((await scoped.resolveCreationStandard(TENANT, PLAIN_TPL)).name).toBe('Default');
        // The default row is gone, but the scope still serves the resolution it already made.
        await db.delete(schema.ratingSystems).where(eq(schema.ratingSystems.id, DEFAULT_ID));
        expect((await scoped.resolveCreationStandard(TENANT, PLAIN_TPL)).name).toBe('Default');
        // A fresh scope (the next import) sees the live library: no default, no seed.
        const fresh = new RatingSystemService(testD1.binding, createRequestScope());
        expect((await fresh.resolveCreationStandard(TENANT, PLAIN_TPL)).name).toBe('Standard 5-Level');
    });
});

describe('createInspectionOnce — client-carried snapshot (§2)', () => {
    let db: BetterSQLite3Database<typeof schema>;
    let core: InspectionCoreService;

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
        await db.insert(schema.ratingSystems).values({
            id: LIBRARY_ID, tenantId: TENANT, name: 'Library', slug: 'library',
            description: null, levels: LIBRARY_LEVELS as never,
            isDefault: false, isSeed: false, createdAt: new Date(), updatedAt: new Date(),
        });
        // The live template has DIFFERENT sections from the client snapshot,
        // so a verbatim snapshot is distinguishable from a live copy.
        await db.insert(schema.templates).values({
            id: LEGACY_TPL, tenantId: TENANT, name: 'Legacy',
            schema: { schemaVersion: 2, sections: [{ id: 'live', title: 'Live', items: [] }] },
            version: 7, createdAt: new Date(), ratingSystemId: LIBRARY_ID,
        });
        testD1.use(db);
        core = new InspectionCoreService(
            testD1.binding, undefined, new ScopedDB(asScopedDbSource(db), TENANT),
        );
    });

    const base = {
        propertyAddress: '1 Main St',
        clientName: 'Jane',
        templateId: LEGACY_TPL,
    };

    it('uses a client-carried snapshot verbatim and never reads the live template', async () => {
        const clientSnapshot = {
            schemaVersion: 2 as const,
            sections: [{ id: 'cached', title: 'Cached', items: [] }],
            ratingSystem: { name: 'Cached', levels: EMBEDDED_LEVELS },
        };
        const { inspection } = await core.createInspectionOnce(TENANT, {
            ...base, templateSnapshot: clientSnapshot, templateSnapshotVersion: 4,
        });
        expect(inspection.templateSnapshotVersion).toBe(4);
        const snap = inspection.templateSnapshot as { sections: Array<{ id: string }>; ratingSystem: { name: string } };
        expect(snap.sections.map((s) => s.id)).toEqual(['cached']);
        expect(snap.ratingSystem.name).toBe('Cached');
    });

    it('rejects an invalid client snapshot instead of falling back to the live template', async () => {
        await expect(core.createInspectionOnce(TENANT, {
            ...base, templateSnapshot: { schemaVersion: 2 } as never,
        })).rejects.toThrow(/Invalid templateSnapshot/);
        const rows = await db.select().from(schema.inspections).where(eq(schema.inspections.tenantId, TENANT)).all();
        expect(rows).toHaveLength(0);
    });

    it('embeds the resolved library standard when no snapshot is carried', async () => {
        const { inspection } = await core.createInspectionOnce(TENANT, base);
        expect(inspection.templateSnapshotVersion).toBe(7);
        const snap = inspection.templateSnapshot as { ratingSystem: { name: string; levels: Array<{ id: string }> } };
        expect(snap.ratingSystem.name).toBe('Library');
        expect(snap.ratingSystem.levels.map((l) => l.id)).toEqual(['L1', 'L2']);
    });
});

describe('InspectionRequestService.create — embedded standard (§2)', () => {
    let db: BetterSQLite3Database<typeof schema>;
    let svc: InspectionRequestService;

    beforeEach(async () => {
        const fixture = createTestDb();
        db = fixture.db;
        await setupSchema(fixture.sqlite);
        await db.insert(schema.tenants).values({
            id: TENANT, slug: 's', status: 'active',
            deploymentMode: 'shared', tier: 'free', createdAt: new Date(),
        });
        await db.insert(schema.ratingSystems).values({
            id: LIBRARY_ID, tenantId: TENANT, name: 'Library', slug: 'library',
            description: null, levels: LIBRARY_LEVELS as never,
            isDefault: false, isSeed: false, createdAt: new Date(), updatedAt: new Date(),
        });
        await db.insert(schema.templates).values({
            id: LEGACY_TPL, tenantId: TENANT, name: 'Legacy',
            schema: { schemaVersion: 2, sections: [] },
            version: 3, createdAt: new Date(), ratingSystemId: LIBRARY_ID,
        });
        testD1.use(db);
        svc = new InspectionRequestService(testD1.binding);
    });

    it('embeds the bound library standard into each child snapshot', async () => {
        const detail = await svc.create(TENANT, {
            clientName: 'Jane', propertyAddress: '1 Main St', scheduledAt: '2026-06-15T09:00:00Z',
        }, [{ templateId: LEGACY_TPL }]);
        const row = await db.select().from(schema.inspections)
            .where(eq(schema.inspections.requestId, detail.id)).get();
        const snap = row?.templateSnapshot as { ratingSystem: { name: string } };
        expect(snap.ratingSystem.name).toBe('Library');
    });
});
