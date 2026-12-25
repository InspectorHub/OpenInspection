/**
 * A statutory declaration is platform-supplied. A workspace can never write one,
 * and can never edit a template that carries one.
 *
 * Two different enforcements are asserted here, and they are not
 * interchangeable:
 *
 *  1. The tenant validation schema is `.strict()`, so a declaration cannot be
 *     SMUGGLED IN on a template a workspace authors. That is free, and already
 *     true — the test below locks it rather than adding it.
 *  2. A template that ALREADY carries one must refuse edits with a sentence a
 *     person can act on. Left to `.strict()` alone the refusal is zod's
 *     `unrecognized_keys`, which tells an inspector that the software does not
 *     recognise one of its own fields.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { OpenAPIHono } from '@hono/zod-openapi';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type { HonoConfig } from '../../../server/types/hono';
import { createTestDb, setupSchema } from '../db';
import * as schema from '../../../server/lib/db/schema';
import { TemplateSchemaV2Schema } from '../../../server/lib/validations/template.schema';

import { lazyD1 } from '../helpers/d1-binding';
const testD1 = lazyD1();
import templatesRoutes from '../../../server/api/inspections/templates';
import resultsRoutes from '../../../server/api/inspections/results';
import { TemplateService } from '../../../server/services/template.service';
import { AppError } from '../../../server/lib/errors';

const TENANT = '00000000-0000-0000-0000-0000000000f1';
const PLATFORM_TPL = 'tpl-statutory';
const ORDINARY_TPL = 'tpl-ordinary';

const DECLARATION = {
    formId: 'tx_trec_rei',
    bindings: { 'client.name': { from: 'inspection', field: 'client_name' } },
};

let db: BetterSQLite3Database<typeof schema>;

/** `auditFromContext` reads `c.env.DB`; drizzle itself is mocked to the test db,
 *  so the binding only has to exist. */
const ENV = { DB: testD1.binding } as unknown as HonoConfig['Bindings'];

function buildApp() {
    const app = new OpenAPIHono<HonoConfig>();
    app.use('*', async (c, next) => {
        c.set('userRole', 'owner');
        c.set('tenantId', TENANT);
        c.set('services', {
            template: new TemplateService(testD1.binding),
            // Only the one method these routes reach. A fuller stub would hide
            // which call the positive control actually depends on.
            inspection: { updateTemplateSnapshot: async () => undefined },
        } as unknown as HonoConfig['Variables']['services']);
        await next();
    });
    app.route('/api/inspections', templatesRoutes);
    app.route('/api/inspections', resultsRoutes);
    // The real app converts a thrown AppError into its status; a bare
    // OpenAPIHono turns it into a 500. Without this the assertions below would
    // read 500 for both a working guard and a broken one.
    app.onError((err, c) => {
        if (err instanceof AppError) {
            return c.json({ success: false, error: { code: err.code, message: err.message } }, err.status as 403);
        }
        throw err;
    });
    return app;
}

beforeEach(async () => {
    const fx = createTestDb();
    db = fx.db;
    await setupSchema(fx.sqlite);
    testD1.use(db);
    await db.insert(schema.tenants).values({ id: TENANT, slug: 'f1', createdAt: new Date() });
    await db.insert(schema.templates).values([
        {
            id: PLATFORM_TPL, tenantId: TENANT, name: 'Texas REI', version: 1,
            schema: JSON.stringify({ schemaVersion: 2, sections: [], statutoryForm: DECLARATION }),
            createdAt: new Date(),
        },
        {
            id: ORDINARY_TPL, tenantId: TENANT, name: 'Ordinary', version: 1,
            schema: JSON.stringify({ schemaVersion: 2, sections: [] }),
            createdAt: new Date(),
        },
    ]);
});

describe('the closed door on the tenant surface', () => {
    it('the tenant write schema REFUSES a statutory declaration today, with no change', () => {
        // NOT a red-to-green step. Top-level `.strict()` already does this; the
        // assertion exists so that a later "let us relax strict()" reads as
        // breaking a stated rule rather than as loosening a validator.
        const r = TemplateSchemaV2Schema.safeParse({
            schemaVersion: 2, sections: [], statutoryForm: DECLARATION,
        });
        expect(r.success).toBe(false);
        if (!r.success) {
            expect(r.error.issues.some((i) => i.code === 'unrecognized_keys')).toBe(true);
        }
    });
});

describe('editing a template that already carries a declaration', () => {
    it('refuses with a sentence about ownership, not about an unknown key', async () => {
        // The realistic client shape: fetch the template, change the name, PUT
        // it back. The declaration rides along in the body, so `.strict()` would
        // answer first and answer badly.
        const res = await buildApp().request(`/api/inspections/templates/${PLATFORM_TPL}`, {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                name: 'Texas REI (edited)',
                schema: { schemaVersion: 2, sections: [], statutoryForm: DECLARATION },
            }),
        }, ENV);
        expect(res.status).toBe(403);
        const body = await res.json() as { error?: { message?: string } };
        const message = JSON.stringify(body);
        expect(message).toMatch(/read-only/i);
        expect(message).not.toMatch(/unrecognized/i);
    });

    it('POSITIVE CONTROL — an ordinary template still updates', async () => {
        // Without this, a guard that refused every update would pass the test
        // above while breaking template editing for everybody.
        const res = await buildApp().request(`/api/inspections/templates/${ORDINARY_TPL}`, {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                name: 'Ordinary (edited)',
                schema: { schemaVersion: 2, sections: [] },
            }),
        }, ENV);
        expect(res.status).toBe(200);
    });
});

describe('the same rule on the inspection copy of the template', () => {
    const INSPECTION_STATUTORY = 'insp-statutory';
    const INSPECTION_ORDINARY = 'insp-ordinary';

    async function seedInspections() {
        const base = {
            tenantId: TENANT, propertyAddress: '1 Main St', date: '2026-05-01',
            createdAt: new Date(),
        };
        await db.insert(schema.inspections).values([
            {
                ...base, id: INSPECTION_STATUTORY,
                templateSnapshot: { schemaVersion: 2, sections: [], statutoryForm: DECLARATION },
            },
            {
                ...base, id: INSPECTION_ORDINARY,
                templateSnapshot: { schemaVersion: 2, sections: [] },
            },
        ] as never);
    }

    it('refuses a structural edit to a snapshot that declares a statutory form', async () => {
        // The editor strips runtime keys but not TOP-LEVEL keys, so the
        // declaration rides back in the PATCH body and `.strict()` would answer
        // `unrecognized_keys`. This asserts the sentence a person can act on.
        await seedInspections();
        const res = await buildApp().request(`/api/inspections/${INSPECTION_STATUTORY}/template-snapshot`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ snapshot: { schemaVersion: 2, sections: [] } }),
        }, ENV);
        expect(res.status).toBe(403);
        expect(JSON.stringify(await res.json())).toMatch(/read-only/i);
    });

    async function seedReports() {
        await db.insert(schema.reports).values([
            {
                id: 'rep-applied-statutory', tenantId: TENANT, inspectionId: INSPECTION_ORDINARY,
                kind: 'ancillary', title: 'Official form', status: 'in_progress', createdAt: new Date(),
                templateSnapshot: { schemaVersion: 2, sections: [], statutoryForm: DECLARATION },
            },
            {
                id: 'rep-applied-ordinary', tenantId: TENANT, inspectionId: INSPECTION_STATUTORY,
                kind: 'ancillary', title: 'Ordinary extra', status: 'in_progress', createdAt: new Date(),
                templateSnapshot: { schemaVersion: 2, sections: [] },
            },
            {
                // Service-generated ancillary reports carry no snapshot and
                // render the inspection's structure.
                id: 'rep-service-statutory-insp', tenantId: TENANT, inspectionId: INSPECTION_STATUTORY,
                kind: 'ancillary', title: 'Service extra', status: 'in_progress', createdAt: new Date(),
            },
            {
                id: 'rep-service-ordinary-insp', tenantId: TENANT, inspectionId: INSPECTION_ORDINARY,
                kind: 'ancillary', title: 'Service extra', status: 'in_progress', createdAt: new Date(),
            },
            {
                // No sections array: rendering falls back to the inspection
                // snapshot, exactly as for a null column.
                id: 'rep-unreadable-statutory-insp', tenantId: TENANT, inspectionId: INSPECTION_STATUTORY,
                kind: 'ancillary', title: 'Unreadable extra', status: 'in_progress', createdAt: new Date(),
                templateSnapshot: { schemaVersion: 2 },
            },
            {
                id: 'rep-primary-statutory-insp', tenantId: TENANT, inspectionId: INSPECTION_STATUTORY,
                kind: 'primary', title: 'Inspection report', status: 'in_progress', createdAt: new Date(),
            },
            {
                id: 'rep-primary-ordinary-insp', tenantId: TENANT, inspectionId: INSPECTION_ORDINARY,
                kind: 'primary', title: 'Inspection report', status: 'in_progress', createdAt: new Date(),
                // A forked primary copy: the primary structure is the
                // inspection snapshot, so this declaration decides nothing.
                templateSnapshot: { schemaVersion: 2, sections: [], statutoryForm: DECLARATION },
            },
        ] as never);
    }

    async function patchSnapshot(inspectionId: string, reportId?: string) {
        return buildApp().request(`/api/inspections/${inspectionId}/template-snapshot`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ snapshot: { schemaVersion: 2, sections: [] }, ...(reportId ? { reportId } : {}) }),
        }, ENV);
    }

    it('refuses editing a statutory applied report on an ordinary inspection', async () => {
        // The guard must check the report being replaced, not the
        // inspection copy: omitting statutoryForm from the body must not
        // acquire the right to replace the official form's structure.
        await seedInspections();
        await seedReports();
        const res = await patchSnapshot(INSPECTION_ORDINARY, 'rep-applied-statutory');
        expect(res.status).toBe(403);
        expect(JSON.stringify(await res.json())).toMatch(/read-only/i);
    });

    it('POSITIVE CONTROL — an ordinary applied report on a statutory inspection still PATCHes', async () => {
        await seedInspections();
        await seedReports();
        const res = await patchSnapshot(INSPECTION_STATUTORY, 'rep-applied-ordinary');
        expect(res.status).toBe(200);
    });

    it('an ancillary report with no structure of its own inherits the statutory protection', async () => {
        // A service-generated report renders the inspection snapshot, so
        // accepting an ordinary replacement here would swap the rendered
        // official form for a caller-supplied structure.
        await seedInspections();
        await seedReports();
        const res = await patchSnapshot(INSPECTION_STATUTORY, 'rep-service-statutory-insp');
        expect(res.status).toBe(403);
        expect(JSON.stringify(await res.json())).toMatch(/read-only/i);
        expect((await patchSnapshot(INSPECTION_STATUTORY, 'rep-unreadable-statutory-insp')).status).toBe(403);
    });

    it('POSITIVE CONTROL — a structure-less ancillary report on an ordinary inspection still PATCHes', async () => {
        await seedInspections();
        await seedReports();
        const res = await patchSnapshot(INSPECTION_ORDINARY, 'rep-service-ordinary-insp');
        expect(res.status).toBe(200);
    });

    it('naming the primary report is decided by the inspection snapshot', async () => {
        await seedInspections();
        await seedReports();
        expect((await patchSnapshot(INSPECTION_STATUTORY, 'rep-primary-statutory-insp')).status).toBe(403);
        expect((await patchSnapshot(INSPECTION_ORDINARY, 'rep-primary-ordinary-insp')).status).toBe(200);
    });

    it('POSITIVE CONTROL — an ordinary inspection snapshot still PATCHes', async () => {
        await seedInspections();
        const res = await buildApp().request(`/api/inspections/${INSPECTION_ORDINARY}/template-snapshot`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ snapshot: { schemaVersion: 2, sections: [] } }),
        }, ENV);
        expect(res.status).toBe(200);
    });
});
