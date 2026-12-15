/**
 * A late offline create replay must not resurrect a deleted inspection.
 *
 * The policy is refusal, not resurrection and not a deleted-state answer: a
 * create that names the id of an inspection this company deleted is refused
 * with 409 INSPECTION_ID_DELETED before anything is written, so the client
 * keeps its data and stops retrying. The delete cascade records the id in
 * `inspection_tombstones`; `assertCanCreate` is the create route's check.
 * The end-to-end path (real DELETE, then replay) is covered in
 * tests/workers/native/delete-then-create.spec.ts; this spec pins the check
 * itself, with a positive control beside every refusal.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import type { Context } from 'hono';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import * as schema from '../../../server/lib/db/schema';
import { assertCanCreate } from '../../../server/api/inspections/create-support';
import type { HonoConfig } from '../../../server/types/hono';
import { createTestDb, setupSchema } from '../db';
import { lazyD1 } from '../helpers/d1-binding';

const testD1 = lazyD1();
const TENANT = '00000000-0000-0000-0000-000000000001';
const OTHER = '00000000-0000-0000-0000-000000000002';
let db: BetterSQLite3Database<typeof schema>;

function contextFor(tenantId: string): Context<HonoConfig> {
    testD1.use(db);
    return {
        env: { DB: testD1.binding },
        get: (key: string) => (key === 'tenantId' ? tenantId : undefined),
    } as unknown as Context<HonoConfig>;
}

async function tombstone(tenantId: string, inspectionId: string): Promise<void> {
    await db.insert(schema.inspectionTombstones).values({ tenantId, inspectionId, deletedAt: new Date() });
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
});

describe('assertCanCreate: a create naming a deleted inspection id', () => {
    it('refuses with 409 INSPECTION_ID_DELETED (control: a fresh id is allowed)', async () => {
        await tombstone(TENANT, 'gone-1');
        await expect(assertCanCreate(contextFor(TENANT), { id: 'gone-1' }))
            .rejects.toMatchObject({ status: 409, code: 'INSPECTION_ID_DELETED', details: { inspectionId: 'gone-1' } });
        await expect(assertCanCreate(contextFor(TENANT), { id: 'fresh-1' })).resolves.toBeUndefined();
    });

    it('refuses before contacts are considered, so a replay naming a client writes nothing', async () => {
        await tombstone(TENANT, 'gone-2');
        await expect(assertCanCreate(contextFor(TENANT), { id: 'gone-2', client: { name: 'Jane Client' } }))
            .rejects.toMatchObject({ status: 409, code: 'INSPECTION_ID_DELETED' });
    });

    it('does not refuse while the inspection row still exists: that replay is the idempotent answer', async () => {
        await tombstone(TENANT, 'half-deleted-1');
        await db.insert(schema.inspections).values({
            id: 'half-deleted-1', tenantId: TENANT, propertyAddress: '1 St', date: '2099-01-01',
            status: 'requested', paymentStatus: 'unpaid', price: 0,
            agreementRequired: false, paymentRequired: false, createdAt: new Date(),
        });
        await expect(assertCanCreate(contextFor(TENANT), { id: 'half-deleted-1' })).resolves.toBeUndefined();
    });

    it("another company's deleted id does not block this company", async () => {
        await tombstone(OTHER, 'shared-id-1');
        await expect(assertCanCreate(contextFor(TENANT), { id: 'shared-id-1' })).resolves.toBeUndefined();
        // Control: the company that deleted it is refused.
        await expect(assertCanCreate(contextFor(OTHER), { id: 'shared-id-1' }))
            .rejects.toMatchObject({ status: 409, code: 'INSPECTION_ID_DELETED' });
    });
});
