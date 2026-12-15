/**
 * The recycle bin (#610): deleting an inspection bins it for the retention
 * window instead of erasing it, a restore brings it back untouched, and the
 * purge after the window runs the hard-delete cascade.
 *
 * Pinned here, each with its live control beside it:
 *   - binning stamps the row, keeps children and files, writes the tombstone,
 *     and makes the inspection invisible to the visibility definition for
 *     every scope and to the portal-token resolver (public links dead);
 *   - a create replay naming a binned id is refused 409 INSPECTION_ID_DELETED;
 *   - restoring clears the stamp and the tombstone, and the same replay is
 *     the idempotent answer again;
 *   - the purge takes only inspections past the window, and takes their
 *     children and stored files with them;
 *   - the bin list narrows to the inspections a lead-only caller leads.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import type { Context } from 'hono';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { eq } from 'drizzle-orm';
import * as schema from '../../../server/lib/db/schema';
import { createTestDb, setupSchema } from '../db';
import { lazyD1 } from '../helpers/d1-binding';
import {
    binInspection, restoreInspection, listTrashedInspections, purgeExpiredTrash,
    hasDueTrashPurge, TRASH_RETENTION_DAYS,
} from '../../../server/services/inspection/inspection-trash';
import {
    ALL_INSPECTIONS, visibleInspectionsCondition, requireVisibleInspection,
} from '../../../server/lib/inspection/visibility';
import { assertCanCreate } from '../../../server/api/inspections/create-support';
import { PortalAccessService } from '../../../server/services/portal-access.service';
import { hashToken } from '../../../server/lib/token-hash';
import type { HonoConfig } from '../../../server/types/hono';

const TENANT = '00000000-0000-0000-0000-000000000001';
const OTHER = '00000000-0000-0000-0000-000000000002';
const OWNER = 'owner-1';
const LEAD = 'lead-1';
const DAY = 24 * 60 * 60 * 1000;

const testD1 = lazyD1();
let db: BetterSQLite3Database<typeof schema>;
const asD1 = () => db as unknown as DrizzleD1Database;

async function seedInspection(id: string, tenantId = TENANT, inspectorId: string | null = LEAD) {
    await db.insert(schema.inspections).values({
        id, tenantId, propertyAddress: `${id} Road`, date: '2026-06-01', status: 'scheduled',
        paymentStatus: 'unpaid', price: 0, agreementRequired: false, paymentRequired: false,
        inspectorId, createdAt: new Date(),
    });
    await db.insert(schema.inspectionInspectors).values({
        inspectionId: id, userId: LEAD, tenantId, role: 'lead', createdAt: new Date(),
    });
    await db.insert(schema.inspectionResults).values({
        id: `res-${id}`, tenantId, inspectionId: id, data: '{}', lastSyncedAt: new Date(), createdAt: new Date(),
    } as never);
}

function contextFor(tenantId: string): Context<HonoConfig> {
    testD1.use(db);
    return {
        env: { DB: testD1.binding },
        get: (key: string) => (key === 'tenantId' ? tenantId : undefined),
    } as unknown as Context<HonoConfig>;
}

beforeEach(async () => {
    const fix = createTestDb();
    db = fix.db;
    await setupSchema(fix.sqlite);
    testD1.use(db);
    for (const [id, slug] of [[TENANT, 'acme'], [OTHER, 'other']] as const) {
        await db.insert(schema.tenants).values({
            id, slug, status: 'active', deploymentMode: 'shared', tier: 'free', createdAt: new Date(),
        });
    }
    await db.insert(schema.users).values([
        { id: OWNER, tenantId: TENANT, email: 'owner@test.com', name: 'Olivia Owner', role: 'owner', passwordHash: 'x', createdAt: new Date() },
        { id: LEAD, tenantId: TENANT, email: 'lead@test.com', name: 'Leo Lead', role: 'inspector', passwordHash: 'x', createdAt: new Date() },
    ] as never);
});

describe('recycle bin', () => {
    it('binning keeps the inspection and its children, and hides it from every scope', async () => {
        await seedInspection('live-1');
        await seedInspection('binned-1');
        expect(await binInspection(asD1(), TENANT, 'binned-1', OWNER)).toBe(true);
        // Already binned: a second bin is not a second delete.
        expect(await binInspection(asD1(), TENANT, 'binned-1', OWNER)).toBe(false);

        const row = await db.select().from(schema.inspections).where(eq(schema.inspections.id, 'binned-1')).get();
        expect(row?.deletedAt).toBeInstanceOf(Date);
        expect(row?.deletedBy).toBe(OWNER);
        expect(await db.select().from(schema.inspectionResults).all()).toHaveLength(2);
        expect(await db.select().from(schema.inspectionTombstones).all()).toHaveLength(1);

        const visible = await db.select({ id: schema.inspections.id }).from(schema.inspections)
            .where(visibleInspectionsCondition(asD1(), ALL_INSPECTIONS, TENANT)).all();
        expect(visible.map((r) => r.id)).toEqual(['live-1']);
        await expect(requireVisibleInspection(asD1(), ALL_INSPECTIONS, TENANT, 'binned-1'))
            .rejects.toMatchObject({ status: 404 });
        // Control: the live inspection is visible to the same scope.
        await expect(requireVisibleInspection(asD1(), ALL_INSPECTIONS, TENANT, 'live-1')).resolves.toBeUndefined();
    });

    it('a binned inspection\'s portal link stops resolving, and revives on restore', async () => {
        await seedInspection('binned-1');
        await db.insert(schema.inspectionAccessTokens).values({
            id: 'tok-1', tenantId: TENANT, inspectionId: 'binned-1', recipientEmail: 'jane@test.com',
            role: 'client', tokenHash: await hashToken('portal-secret'), createdAt: new Date(),
        } as never);
        const svc = new PortalAccessService(testD1.binding as never);
        // Control: the link resolves while the inspection is live.
        expect((await svc.resolveToken('portal-secret'))?.inspectionId).toBe('binned-1');

        await binInspection(asD1(), TENANT, 'binned-1', OWNER);
        expect(await svc.resolveToken('portal-secret')).toBeNull();
        expect(await svc.resolveByEmailAndInspection('jane@test.com', 'binned-1')).toBeNull();

        expect(await restoreInspection(asD1(), TENANT, 'binned-1')).toBe(true);
        expect((await svc.resolveToken('portal-secret'))?.inspectionId).toBe('binned-1');
    });

    it('a create replay naming a binned id is refused; after restore it is the idempotent answer', async () => {
        await seedInspection('binned-1');
        await binInspection(asD1(), TENANT, 'binned-1', OWNER);
        await expect(assertCanCreate(contextFor(TENANT), { id: 'binned-1' }))
            .rejects.toMatchObject({ status: 409, code: 'INSPECTION_ID_DELETED', details: { inspectionId: 'binned-1' } });

        expect(await restoreInspection(asD1(), TENANT, 'binned-1')).toBe(true);
        expect(await db.select().from(schema.inspectionTombstones).all()).toHaveLength(0);
        await expect(assertCanCreate(contextFor(TENANT), { id: 'binned-1' })).resolves.toBeUndefined();
        // Restoring a live inspection is not a thing.
        expect(await restoreInspection(asD1(), TENANT, 'binned-1')).toBe(false);
    });

    it('the bin list shows who deleted it and when it purges, narrowed for a lead-only caller', async () => {
        await seedInspection('mine-1', TENANT, LEAD);
        await seedInspection('theirs-1', TENANT, OWNER);
        // theirs-1 is led by someone else: move its roster lead.
        await db.update(schema.inspectionInspectors).set({ userId: 'someone-else' })
            .where(eq(schema.inspectionInspectors.inspectionId, 'theirs-1'));
        const now = new Date('2026-06-01T12:00:00Z');
        await binInspection(asD1(), TENANT, 'mine-1', OWNER, now);
        await binInspection(asD1(), TENANT, 'theirs-1', OWNER, now);

        const whole = await listTrashedInspections(asD1(), TENANT, null);
        expect(whole.map((r) => r.id).sort()).toEqual(['mine-1', 'theirs-1']);
        expect(whole[0]?.deletedByName).toBe('Olivia Owner');
        expect(whole[0]?.purgeAt).toBe(new Date(now.getTime() + TRASH_RETENTION_DAYS * DAY).toISOString());

        const mine = await listTrashedInspections(asD1(), TENANT, LEAD);
        expect(mine.map((r) => r.id)).toEqual(['mine-1']);
        // Another company's bin is not this company's.
        expect(await listTrashedInspections(asD1(), OTHER, null)).toEqual([]);
    });

    it('the purge takes only inspections past the window, with their children and files', async () => {
        await seedInspection('old-1');
        await seedInspection('recent-1');
        const now = new Date('2026-07-15T12:00:00Z');
        await binInspection(asD1(), TENANT, 'old-1', OWNER, new Date(now.getTime() - (TRASH_RETENTION_DAYS + 1) * DAY));
        await binInspection(asD1(), TENANT, 'recent-1', OWNER, new Date(now.getTime() - 1 * DAY));

        expect(await hasDueTrashPurge(asD1(), now)).toBe(true);
        const deletedKeys: string[] = [];
        const r2 = {
            list: async (opts?: { prefix?: string }) => ({
                objects: opts?.prefix === `${TENANT}/inspections/old-1/` ? [{ key: `${TENANT}/inspections/old-1/photos/p.jpg` }] : [],
                truncated: false, cursor: undefined,
            }),
            delete: async (keys: string[]) => { deletedKeys.push(...keys); },
        } as unknown as R2Bucket;

        expect(await purgeExpiredTrash(asD1(), r2, now)).toBe(1);
        const left = await db.select({ id: schema.inspections.id }).from(schema.inspections).all();
        expect(left.map((r) => r.id)).toEqual(['recent-1']);
        const results = await db.select({ id: schema.inspectionResults.id }).from(schema.inspectionResults).all();
        expect(results.map((r) => r.id)).toEqual(['res-recent-1']);
        expect(deletedKeys).toEqual([`${TENANT}/inspections/old-1/photos/p.jpg`]);
        // The tombstone outlives the purge, so the id still cannot come back.
        const tombs = await db.select().from(schema.inspectionTombstones).all();
        expect(tombs.map((t) => t.inspectionId).sort()).toEqual(['old-1', 'recent-1']);
        expect(await hasDueTrashPurge(asD1(), now)).toBe(false);
    });
});
