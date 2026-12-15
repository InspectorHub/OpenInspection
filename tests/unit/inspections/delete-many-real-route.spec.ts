/**
 * The list's batch delete, run against the REAL route (in-memory SQLite, real
 * middleware and JWT, no mock of the API seam). Only the client object is an
 * adapter: its `$delete` / `$get` issue the same request the typed client
 * would, straight into the application.
 *
 * Deleting moves an inspection to the recycle bin (#610): the row and its
 * children stay, stamped deleted, until the retention window purges them.
 *
 * Pinned here:
 *   - several inspections (with children) are binned in ONE call,
 *   - the batch is capped (a single request may not carry an unbounded number
 *     of deletes in one Worker invocation),
 *   - repeating a delete is a success for every role, including a lead
 *     inspector: a binned inspection answers 404, which the client counts as
 *     deleted.
 */
import { describe, it, expect } from 'vitest';
import { eq, isNotNull, isNull } from 'drizzle-orm';
import { app } from '../../../server/index';
import { makeExecutionContext } from '../helpers/exec-ctx';
import * as schema from '../../../server/lib/db/schema';
import { buildKeyring, signJwt } from '../../../server/lib/jwt-keyring';
import { createHarness, TENANT_ID, OWNER_ID, INSPECTOR_ID } from '../helpers/tenant-email-harness';
import { deleteInspectionsViaApi, MAX_DELETE_BATCH } from '../../../app/lib/inspection-delete.server';

const ids = (n: number) => Array.from({ length: n }, (_, i) => `55555555-0000-4000-8000-${String(i + 1).padStart(12, '0')}`);

async function setup(count: number, lead: string) {
    const h = await createHarness('standalone');
    const now = new Date();
    (h.env as unknown as Record<string, unknown>).PHOTOS = { list: async () => ({ objects: [], truncated: false }), delete: async () => undefined };
    const all = ids(count);
    await h.db.insert(schema.inspections).values(all.map((id) => ({
        id, tenantId: TENANT_ID, propertyAddress: `${id.slice(-2)} Real Road`, date: '2026-06-01', status: 'scheduled',
        paymentStatus: 'unpaid', price: 0, agreementRequired: false, paymentRequired: false, inspectorId: lead, createdAt: now,
    })) as never);
    await h.db.insert(schema.inspectionInspectors).values(all.map((id) => ({ inspectionId: id, userId: lead, tenantId: TENANT_ID, role: 'lead' as const, createdAt: now })));
    await h.db.insert(schema.inspectionResults).values(all.map((id) => ({ id: `res-${id}`, tenantId: TENANT_ID, inspectionId: id, data: '{}', lastSyncedAt: now, createdAt: now })) as never);
    const keyring = await buildKeyring(h.env as unknown as Record<string, string | undefined>);
    const iat = Math.floor(Date.now() / 1000);
    const tokenFor = (sub: string, role: string) => signJwt({ sub, 'custom:tenantId': TENANT_ID, 'custom:userRole': role, iat, exp: iat + 3600 }, keyring);
    const call = (token: string) => async (method: string, id: string) => {
        const exec = makeExecutionContext({ label: method });
        const res = await app.request(`/api/inspections/${id}`, { method, headers: { authorization: `Bearer ${token}` } }, h.env, exec.ctx);
        await exec.settle();
        return res;
    };
    const apiFor = (token: string) => {
        const c = call(token);
        return { inspections: { ':id': { $delete: ({ param }: { param: { id: string } }) => c('DELETE', param.id), $get: ({ param }: { param: { id: string } }) => c('GET', param.id) } } } as never;
    };
    const remaining = async () => (await h.db.select({ id: schema.inspections.id }).from(schema.inspections).where(isNull(schema.inspections.deletedAt)).all()).length;
    const binned = async () => (await h.db.select({ id: schema.inspections.id }).from(schema.inspections).where(isNotNull(schema.inspections.deletedAt)).all()).length;
    const results = async () => (await h.db.select({ id: schema.inspectionResults.id }).from(schema.inspectionResults).all()).length;
    const raw = async (token: string, method: string, path: string) => {
        const exec = makeExecutionContext({ label: method });
        const res = await app.request(path, { method, headers: { authorization: `Bearer ${token}` } }, h.env, exec.ctx);
        await exec.settle();
        return res;
    };
    return { h, tokenFor, apiFor, raw, all, remaining, binned, results, db: h.db };
}

describe('batch delete through the real route', () => {
    it('bins four inspections in one call and keeps their children for a restore', async () => {
        const { h, tokenFor, apiFor, all, remaining, binned, results } = await setup(4, OWNER_ID);
        try {
            const out = await deleteInspectionsViaApi(apiFor(await tokenFor(OWNER_ID, 'owner')), all);
            expect(out).toMatchObject({ ok: true, deleted: all, failed: [] });
            expect(await remaining()).toBe(0);
            expect(await binned()).toBe(4);
            expect(await results()).toBe(4);
        } finally { h.close(); }
    });

    it('a batch past the cap is refused whole and deletes nothing', async () => {
        const { h, tokenFor, apiFor, all, remaining } = await setup(MAX_DELETE_BATCH + 1, OWNER_ID);
        try {
            const out = await deleteInspectionsViaApi(apiFor(await tokenFor(OWNER_ID, 'owner')), all);
            expect(out.ok).toBe(false);
            expect(out.deleted).toEqual([]);
            expect(out.tooMany).toBe(true);
            expect(await remaining()).toBe(all.length);
        } finally { h.close(); }
    });

    it('a batch at the cap goes through', async () => {
        const { h, tokenFor, apiFor, all, remaining } = await setup(MAX_DELETE_BATCH, OWNER_ID);
        try {
            expect((await deleteInspectionsViaApi(apiFor(await tokenFor(OWNER_ID, 'owner')), all)).ok).toBe(true);
            expect(await remaining()).toBe(0);
        } finally { h.close(); }
    });

    it('a lead inspector repeating a delete still gets a success (a binned inspection answers 404)', async () => {
        const { h, tokenFor, apiFor, all, remaining } = await setup(2, INSPECTOR_ID);
        try {
            const api = apiFor(await tokenFor(INSPECTOR_ID, 'inspector'));
            expect((await deleteInspectionsViaApi(api, all)).ok).toBe(true);
            expect(await remaining()).toBe(0);
            const again = await deleteInspectionsViaApi(api, all);
            expect(again).toMatchObject({ ok: true, deleted: all, failed: [] });
        } finally { h.close(); }
    });

    it('the bin list, restore and permanent delete dispatch through the real routes', async () => {
        const { h, tokenFor, apiFor, raw, all, remaining, binned } = await setup(2, OWNER_ID);
        try {
            const token = await tokenFor(OWNER_ID, 'owner');
            expect((await deleteInspectionsViaApi(apiFor(token), all)).ok).toBe(true);
            // The static `trash` segment must not be read as an inspection id.
            const list = await raw(token, 'GET', '/api/inspections/trash');
            expect(list.status).toBe(200);
            const body = await list.json() as { data: { inspections: Array<{ id: string }>; retentionDays: number } };
            expect(body.data.inspections.map((i) => i.id).sort()).toEqual([...all].sort());
            expect(body.data.retentionDays).toBe(30);
            // Restore one, permanently delete the other.
            expect((await raw(token, 'POST', `/api/inspections/trash/${all[0]}/restore`)).status).toBe(200);
            expect(await remaining()).toBe(1);
            expect((await raw(token, 'DELETE', `/api/inspections/trash/${all[1]}`)).status).toBe(200);
            expect(await binned()).toBe(0);
            // Neither answers again once it has left the bin.
            expect((await raw(token, 'POST', `/api/inspections/trash/${all[0]}/restore`)).status).toBe(404);
            expect((await raw(token, 'DELETE', `/api/inspections/trash/${all[1]}`)).status).toBe(404);
        } finally { h.close(); }
    });

    it('CONTROL: an inspector who does not lead the inspection is still refused, and it stays', async () => {
        const { h, tokenFor, apiFor, all, remaining } = await setup(1, OWNER_ID);
        try {
            const out = await deleteInspectionsViaApi(apiFor(await tokenFor(INSPECTOR_ID, 'inspector')), all);
            expect(out).toMatchObject({ ok: false, deleted: [] });
            expect(out.failed).toHaveLength(1);
            expect(await remaining()).toBe(1);
        } finally { h.close(); }
    });
});
