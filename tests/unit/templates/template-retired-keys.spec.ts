/**
 * Retired template settings (#523) are stripped at ingress, not refused.
 *
 * Section applicability, section/item icons, a section identifier and an
 * author-written item display number were deleted from the types, the
 * validator and every serializer. The only place they can still arrive is
 * an older template document a workspace kept. Before this, the `.strict()`
 * template schema answered such a document with 400 `unrecognized_keys` —
 * refusing settings the product itself used to write, on the exact path
 * (re-importing an old export) where they are expected.
 *
 * The contract pinned here, per ingress surface (template create/update —
 * object and JSON-string shapes — and the migration bundle):
 *   - exactly the retired keys are removed, and the removal is COUNTED and
 *     surfaced (response field / bundle warning), never silent;
 *   - every other unrecognised key still fails strict validation;
 *   - live keys that share a retired name elsewhere (`options.min` beside a
 *     numeric item, an attribute of type `number`) are untouched.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { OpenAPIHono } from '@hono/zod-openapi';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type { HonoConfig } from '../../../server/types/hono';
import { createTestDb, setupSchema } from '../db';
import * as schema from '../../../server/lib/db/schema';
import {
    CreateTemplateSchema,
    UpdateTemplateSchema,
} from '../../../server/lib/validations/template.schema';
import {
    countRetiredTemplateKeys,
    stripRetiredTemplateKeys,
} from '../../../server/lib/validations/template-retired-keys';
import { parseMigrationBundle } from '../../../server/lib/validations/migration-bundle.schema';

import { lazyD1 } from '../helpers/d1-binding';
const testD1 = lazyD1();
import templatesRoutes from '../../../server/api/inspections/templates';
import { TemplateService } from '../../../server/services/template.service';
import { AppError } from '../../../server/lib/errors';

const TENANT = '00000000-0000-0000-0000-0000000000f2';

/** A pre-deletion document carrying every retired key, twice over. */
function legacyDocument() {
    return {
        schemaVersion: 2,
        sections: [
            {
                id: 'sec-roof',
                title: 'Roof',
                applicableTo: ['single-family'],
                defaultScope: 'common',
                identifier: 'roof',
                icon: 'home',
                items: [
                    { id: 'item-1', label: 'Covering', type: 'boolean', icon: 'layers', number: '1.1' },
                    { id: 'item-2', label: 'Age', type: 'number', number: '1.2', options: { min: 0, unit: 'yr' } },
                ],
            },
            {
                id: 'sec-attic',
                title: 'Attic',
                icon: 'box',
                items: [{ id: 'item-3', label: 'Insulation', type: 'boolean', number: '2.1' }],
            },
        ],
    };
}

const RETIRED_COUNT = 9; // first section 4 + its items 3, second section 1 + its item 1

describe('stripRetiredTemplateKeys', () => {
    it('removes exactly the retired keys and counts each removal', () => {
        const { value, removed } = stripRetiredTemplateKeys(legacyDocument());
        expect(removed).toBe(RETIRED_COUNT);
        const doc = value as ReturnType<typeof legacyDocument>;
        expect(doc.sections[0]).toEqual({
            id: 'sec-roof',
            title: 'Roof',
            items: [
                { id: 'item-1', label: 'Covering', type: 'boolean' },
                { id: 'item-2', label: 'Age', type: 'number', options: { min: 0, unit: 'yr' } },
            ],
        });
        expect(doc.sections[1]).toEqual({
            id: 'sec-attic',
            title: 'Attic',
            items: [{ id: 'item-3', label: 'Insulation', type: 'boolean' }],
        });
    });

    it('does not mutate the input document', () => {
        const input = legacyDocument();
        stripRetiredTemplateKeys(input);
        expect(input.sections[0]).toHaveProperty('applicableTo');
        expect(input.sections[0].items[0]).toHaveProperty('number');
    });

    it('leaves a current document untouched, by reference', () => {
        const current = { schemaVersion: 2, sections: [{ id: 's', title: 'Roof', items: [] }] };
        const { value, removed } = stripRetiredTemplateKeys(current);
        expect(removed).toBe(0);
        expect(value).toBe(current);
    });

    it('passes non-template shapes through for the validator to refuse', () => {
        for (const input of [null, 'text', 42, [], { sections: 'nope' }]) {
            expect(stripRetiredTemplateKeys(input)).toEqual({ value: input, removed: 0 });
        }
    });

    it('counts in both the object and JSON-string shapes', () => {
        expect(countRetiredTemplateKeys(legacyDocument())).toBe(RETIRED_COUNT);
        expect(countRetiredTemplateKeys(JSON.stringify(legacyDocument()))).toBe(RETIRED_COUNT);
        expect(countRetiredTemplateKeys('{not json')).toBe(0);
        expect(countRetiredTemplateKeys(undefined)).toBe(0);
    });
});

describe('template create/update ingress', () => {
    it('accepts a legacy document as an object and stores none of the retired keys', () => {
        const result = CreateTemplateSchema.safeParse({ name: 'Legacy', schema: legacyDocument() });
        expect(result.success).toBe(true);
        if (result.success) {
            expect(JSON.stringify(result.data.schema)).not.toMatch(/applicableTo|defaultScope|identifier|"icon"|"number":/);
        }
    });

    it('accepts a legacy document as a JSON string (the re-import shape)', () => {
        const result = CreateTemplateSchema.safeParse({
            name: 'Legacy',
            schema: JSON.stringify(legacyDocument()),
        });
        expect(result.success).toBe(true);
    });

    it('accepts a legacy document on update, and an update with no schema at all', () => {
        expect(UpdateTemplateSchema.safeParse({ schema: legacyDocument() }).success).toBe(true);
        expect(UpdateTemplateSchema.safeParse({ name: 'Renamed' }).success).toBe(true);
    });

    it('still refuses an unrecognised key that is not retired', () => {
        const doc = legacyDocument() as Record<string, unknown>;
        (doc.sections as Record<string, unknown>[])[0].bogusSetting = true;
        const result = CreateTemplateSchema.safeParse({ name: 'Legacy', schema: doc });
        expect(result.success).toBe(false);
        if (!result.success) {
            expect(result.error.issues.some((i) => i.code === 'unrecognized_keys')).toBe(true);
        }
    });

    it('still refuses a retired name at a level where it was never a setting', () => {
        // `icon` at the document root was never a template setting; only the
        // section and item levels are stripped.
        const result = CreateTemplateSchema.safeParse({
            name: 'Legacy',
            schema: { ...legacyDocument(), icon: 'home' },
        });
        expect(result.success).toBe(false);
    });
});

describe('migration bundle ingress', () => {
    function bundleWithTemplate(schemaDoc: unknown) {
        const counts = (emitted: number) => ({ readFromSource: emitted, emitted, dropped: [] });
        return {
            formatVersion: 1,
            manifest: {
                source: { vendor: 'csv_generic' },
                adapter: { name: 'csv-generic', version: '1' },
                counts: { template: counts(1), contact: counts(0), member: counts(0) },
                warnings: [],
            },
            templates: [{
                name: 'Legacy',
                schema: schemaDoc,
                stats: { sections: 2, items: 3, information: 0, limitations: 0, defects: 0, unknownCommentTypes: [] },
            }],
            contacts: [],
            members: [],
        };
    }

    it('strips retired keys, counts them, and warns on the manifest', () => {
        const result = parseMigrationBundle(bundleWithTemplate(legacyDocument()));
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.retiredSettingsRemoved).toBe(RETIRED_COUNT);
        expect(JSON.stringify(result.bundle.templates[0].schema))
            .not.toMatch(/applicableTo|defaultScope|identifier|"icon"|"number":/);
        const warning = result.bundle.manifest.warnings.find(
            (w) => w.code === 'retired-template-settings-removed',
        );
        expect(warning?.message).toContain(`${RETIRED_COUNT} retired template settings were removed`);
    });

    it('adds no warning when nothing was removed', () => {
        const result = parseMigrationBundle(bundleWithTemplate({ schemaVersion: 2, sections: [] }));
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.retiredSettingsRemoved).toBe(0);
        expect(result.bundle.manifest.warnings).toEqual([]);
    });

    it('still refuses a bundle whose template carries an unrecognised key', () => {
        const doc = legacyDocument() as Record<string, unknown>;
        (doc.sections as Record<string, unknown>[])[0].bogusSetting = true;
        expect(parseMigrationBundle(bundleWithTemplate(doc)).ok).toBe(false);
    });
});

describe('template routes surface the count', () => {
    let db: BetterSQLite3Database<typeof schema>;
    const ENV = { DB: testD1.binding } as unknown as HonoConfig['Bindings'];

    function buildApp() {
        const app = new OpenAPIHono<HonoConfig>();
        app.use('*', async (c, next) => {
            c.set('userRole', 'owner');
            c.set('tenantId', TENANT);
            c.set('services', {
                template: new TemplateService(testD1.binding),
            } as unknown as HonoConfig['Variables']['services']);
            await next();
        });
        app.route('/api/inspections', templatesRoutes);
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
        await db.insert(schema.tenants).values({ id: TENANT, slug: 'f2', createdAt: new Date() });
    });

    it('POST creates from a legacy JSON document and reports what was removed', async () => {
        const res = await buildApp().request('/api/inspections/templates', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ name: 'Legacy import', schema: JSON.stringify(legacyDocument()) }),
        }, ENV);
        expect(res.status).toBe(201);
        const body = await res.json() as {
            data: { template: { id: string; schema: unknown }; retiredSettingsRemoved: number };
        };
        expect(body.data.retiredSettingsRemoved).toBe(RETIRED_COUNT);
        expect(JSON.stringify(body.data.template.schema))
            .not.toMatch(/applicableTo|defaultScope|identifier|"icon"|"number":/);
    });

    it('PUT round-tripping a legacy document reports the count; a clean PUT reports 0', async () => {
        const app = buildApp();
        const created = await app.request('/api/inspections/templates', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ name: 'Plain', schema: { schemaVersion: 2, sections: [] } }),
        }, ENV);
        expect(created.status).toBe(201);
        const createdBody = await created.json() as {
            data: { template: { id: string }; retiredSettingsRemoved: number };
        };
        expect(createdBody.data.retiredSettingsRemoved).toBe(0);

        const updated = await app.request(`/api/inspections/templates/${createdBody.data.template.id}`, {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ schema: legacyDocument() }),
        }, ENV);
        expect(updated.status).toBe(200);
        const updatedBody = await updated.json() as { data: { retiredSettingsRemoved: number } };
        expect(updatedBody.data.retiredSettingsRemoved).toBe(RETIRED_COUNT);
    });

    it('POST with an unrecognised non-retired key is still a 400', async () => {
        const doc = legacyDocument() as Record<string, unknown>;
        (doc.sections as Record<string, unknown>[])[0].bogusSetting = true;
        const res = await buildApp().request('/api/inspections/templates', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ name: 'Bogus', schema: doc }),
        }, ENV);
        expect(res.status).toBe(400);
    });
});
