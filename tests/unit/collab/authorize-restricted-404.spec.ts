/**
 * The shared collab authorization, as a caller who sees only their assigned inspections meets it.
 * An inspection they cannot open answers exactly as a missing one does (404), never 403, so the
 * status does not tell them it exists. An unrestricted caller who is simply not on the roster is
 * still refused with 403 (control), and an assigned inspection still passes.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { OpenAPIHono } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import { createTestDb, setupSchema } from '../db';
import { asScopedDbSource } from '../helpers/test-db';
import * as schema from '../../../server/lib/db/schema';
import { ScopedDB } from '../../../server/lib/db/scoped';
import { authorizeCollab } from '../../../server/lib/collab/authorize';
import { ensurePrimaryReportAndResults } from '../../../server/lib/inspection/primary-report';
import { seedVisibilityFixture, TENANT, USERS, INSP } from '../helpers/visibility-fixture';
import type { HonoConfig } from '../../../server/types/hono';

import { lazyD1 } from '../helpers/d1-binding';
const testD1 = lazyD1();

describe('authorizeCollab honours the scope', () => {
    let db: ReturnType<typeof createTestDb>['db'];

    beforeEach(async () => {
        const f = createTestDb(); db = f.db; await setupSchema(f.sqlite); await seedVisibilityFixture(db);
        testD1.use(db);
        for (const id of [INSP.own, INSP.other]) await ensurePrimaryReportAndResults(db as never, TENANT, id, null, new Date());
    });

    async function probe(userId: string, role: 'owner' | 'manager' | 'inspector', inspectionId: string, reportId?: string): Promise<{ status: number; reportId?: string }> {
        const outer = new OpenAPIHono<HonoConfig>();
        outer.use('*', async (c, next) => {
            c.set('userRole', role);
            c.set('user', { sub: userId, role, tenantId: TENANT } as never);
            c.set('tenantId', TENANT);
            c.set('sdb', new ScopedDB(asScopedDbSource(db), TENANT));
            c.set('services', {
                inspection: { getInspection: async (id: string) => {
                    const row = await db.select().from(schema.inspections).where(eq(schema.inspections.id, id)).get();
                    if (!row || row.tenantId !== TENANT) throw new Error('not found');
                    return { inspection: row };
                } },
            } as never);
            await next();
        });
        outer.get('/probe/:id', async (c) => {
            const r = await authorizeCollab(c, inspectionId, reportId);
            return r.ok ? c.json({ ok: true, reportId: r.reportId }) : r.response;
        });
        const res = await outer.request('/probe/x', {}, { DB: testD1.binding, INSPECTION_DOC: {} } as never);
        const body = res.status === 200 ? await res.json() as { reportId?: string } : {};
        return { status: res.status, reportId: body.reportId };
    }

    async function status(userId: string, role: 'owner' | 'manager' | 'inspector', inspectionId: string): Promise<number> {
        return (await probe(userId, role, inspectionId)).status;
    }

    it('an inspection outside the set answers 404, the same as one that does not exist', async () => {
        expect(await status(USERS.inspA, 'inspector', INSP.other)).toBe(404);
        expect(await status(USERS.inspA, 'inspector', 'no-such-id')).toBe(404);
    });
    it('a roster the stale column disagrees with is outside the set too', async () => {
        expect(await status(USERS.inspA, 'inspector', INSP.stale)).toBe(404);
    });
    it('an assigned inspection passes (control)', async () => {
        expect(await status(USERS.inspA, 'inspector', INSP.own)).toBe(200);
    });
    it('an unrestricted inspector who is not on the roster is still refused with 403 (control: the scope is what changed the status)', async () => {
        expect(await status(USERS.inspAll, 'inspector', INSP.other)).toBe(403);
    });
    it('a named ancillary report opens that report document, not the primary', async () => {
        await db.insert(schema.reports).values({
            id: 'rep-ancillary-own', tenantId: TENANT, inspectionId: INSP.own, kind: 'ancillary',
            title: 'Sewer report', status: 'in_progress', createdAt: new Date(),
        } as never);
        const named = await probe(USERS.inspA, 'inspector', INSP.own, 'rep-ancillary-own');
        expect(named.status).toBe(200);
        expect(named.reportId).toBe('rep-ancillary-own');
        // Unnamed still opens the primary report (control).
        const unnamed = await probe(USERS.inspA, 'inspector', INSP.own);
        expect(unnamed.status).toBe(200);
        expect(unnamed.reportId).not.toBe('rep-ancillary-own');
    });
    it('a named report that is not on this inspection answers 404, never the primary document', async () => {
        await db.insert(schema.reports).values({
            id: 'rep-ancillary-other', tenantId: TENANT, inspectionId: INSP.other, kind: 'ancillary',
            title: 'Sewer report', status: 'in_progress', createdAt: new Date(),
        } as never);
        expect((await probe(USERS.owner, 'owner', INSP.own, 'rep-ancillary-other')).status).toBe(404);
        expect((await probe(USERS.owner, 'owner', INSP.own, 'rep-missing')).status).toBe(404);
    });
    it('owner and manager pass for any inspection (control)', async () => {
        expect(await status(USERS.owner, 'owner', INSP.other)).toBe(200);
        expect(await status(USERS.manager, 'manager', INSP.other)).toBe(200);
    });
});
