/**
 * Trial Sample-Data Mode (2026-05-20 spec) — starter content seeding tests.
 *
 * Pattern mirrors tests/unit/admin.service.spec.ts: in-memory better-sqlite3
 * with the real migration set applied. The `drizzle-orm/d1` module is mocked
 * so the production code's `drizzle(db as any)` call returns the better-sqlite3
 * Drizzle instance instead of a real D1 binding.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import * as schema from '../../../server/lib/db/schema';
import { createTestDb, setupSchema } from '../db';

import { lazyD1 } from '../helpers/d1-binding';
const testD1 = lazyD1();
import { seedStarterContent, INSPECTION_TEMPLATES } from '../../../server/services/starter-content.service';
import { seedInspectionTemplates } from '../../../server/services/starter-content/seed-inspection-templates';
import { CONTRACTOR_TYPES } from '../../../server/services/starter-content/fixtures/contractor-types';
import { DEFECT_TRADES } from '@core/field-ui/shared/defect-fields.types';
import residentialSeed from '../../../server/data/seed-templates/residential.json';

describe('seedStarterContent', () => {
    let testDb: BetterSQLite3Database<typeof schema>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let sqlite: any;
    const tenantId = 'tenant-test-1';

    beforeEach(async () => {
        const setup = createTestDb();
        testDb = setup.db;
        sqlite = setup.sqlite;
        await setupSchema(sqlite);

        testD1.use(testDb);

        // Seed a tenant row to satisfy FKs.
        await testDb.insert(schema.tenants).values({
            id:        tenantId,
            slug: 'test',
            createdAt: new Date(),
        });
    });

    afterEach(() => {
        sqlite.close();
        vi.clearAllMocks();
    });

    it('seeds expected counts of each starter-content type', async () => {
        const result = await seedStarterContent(testD1.binding, tenantId);

        expect(result.inspectionTemplatesSeeded).toBe(7);
        expect(result.agreementTemplatesSeeded).toBe(1);
        expect(result.cannedCommentsSeeded).toBe(254);
        // 7 since the two event-type seed lists were merged: the three main
        // visits plus the radon pair, mold and water tests that the seeded
        // service catalogue references.
        expect(result.eventTypesSeeded).toBe(7);
        expect(result.tagsSeeded).toBe(4);
        expect(result.recommendationsSeeded).toBeGreaterThan(0);
        expect(result.ratingSystemsSeeded).toBeGreaterThan(0);
        expect(result.marketplaceLibrariesSeeded).toBeGreaterThan(0);
        // Derived, not a literal: the seed is computed from `DEFECT_TRADES` now,
        // so a hard-coded count would have to be edited every time the trade
        // vocabulary grows — which is the coupling this change removed.
        expect(result.contractorTypesSeeded).toBe(CONTRACTOR_TYPES.length);
    });

    it('is idempotent — calling twice does not duplicate rows', async () => {
        await seedStarterContent(testD1.binding, tenantId);
        const second = await seedStarterContent(testD1.binding, tenantId);

        // Second call inserts nothing — every fixture row was already present.
        expect(second.inspectionTemplatesSeeded).toBe(0);
        expect(second.inspectionTemplatesUpgraded).toBe(0);
        expect(second.agreementTemplatesSeeded).toBe(0);
        expect(second.cannedCommentsSeeded).toBe(0);
        expect(second.eventTypesSeeded).toBe(0);
        expect(second.tagsSeeded).toBe(0);
        expect(second.recommendationsSeeded).toBe(0);
        expect(second.ratingSystemsSeeded).toBe(0);
        expect(second.marketplaceLibrariesSeeded).toBe(0);
        expect(second.contractorTypesSeeded).toBe(0);
    });

    it('agreement template content starts with the bolded disclaimer, in HTML', async () => {
        // F46 — this assertion used to pin the MARKDOWN form (`**…**`). The
        // signing page renders the stored content through an HTML sanitizer, so
        // those asterisks were shown to the customer verbatim. The requirement is
        // unchanged — the disclaimer leads the document and is emphasised — only
        // the markup that can express it is. Emphasis is asserted as a TAG now,
        // so a silent slide back to Markdown fails here as well as in
        // tests/unit/agreements/starter-agreement-markup.spec.ts.
        await seedStarterContent(testD1.binding, tenantId);
        const row = await testDb.select({ content: schema.agreements.content })
            .from(schema.agreements)
            .where(eq(schema.agreements.tenantId, tenantId))
            .get();
        expect(row).toBeDefined();
        expect(row!.content.startsWith('<p><strong>⚠️ Review before sending to real customers.</strong>')).toBe(true);
        expect(row!.content).toContain('<strong>not legal advice</strong>');
        expect(row!.content).not.toContain('**');
    });

    it('event_types align with inspection-template names', async () => {
        await seedStarterContent(testD1.binding, tenantId);
        const rows = await testDb.select({ name: schema.eventTypes.name })
            .from(schema.eventTypes)
            .where(eq(schema.eventTypes.tenantId, tenantId))
            .all();
        const names = rows.map(r => r.name as string);
        expect(names).toContain('Standard Home Inspection');
        expect(names).toContain('Pre-Listing Inspection');
        expect(names).toContain('Sewer Scope');
    });

    it('tags use the expected colors', async () => {
        await seedStarterContent(testD1.binding, tenantId);
        const rows = await testDb.select({ name: schema.tags.name, color: schema.tags.color })
            .from(schema.tags)
            .where(eq(schema.tags.tenantId, tenantId))
            .all();
        const colorByName: Record<string, string | null> = {};
        for (const r of rows) colorByName[r.name as string] = (r.color as string | null);

        expect(colorByName['Safety concern']).toBe('red');
        expect(colorByName['Needs maintenance']).toBe('yellow');
        expect(colorByName['Cosmetic']).toBe('gray');
        expect(colorByName['Follow-up needed']).toBe('blue');
    });

    it('seeds a contractor type per canonical trade, carrying its slug', async () => {
        // Was ten hand-written names in a literal here. The seed is DERIVED from
        // `DEFECT_TRADES` now (#277), so pinning the names again would recreate
        // exactly the copy the derivation removed — assert the DERIVATION held
        // instead. The fixture's own shape is covered in
        // starter-content-contractor-types.spec.ts.
        await seedStarterContent(testD1.binding, tenantId);
        const rows = await testDb.select({
            name: schema.contractorTypes.name,
            sortOrder: schema.contractorTypes.sortOrder,
            tradeSlug: schema.contractorTypes.tradeSlug,
        })
            .from(schema.contractorTypes)
            .where(eq(schema.contractorTypes.tenantId, tenantId))
            .all();
        const ordered = rows.sort((a, b) => (a.sortOrder as number) - (b.sortOrder as number));

        expect(ordered).toEqual(CONTRACTOR_TYPES.map((c) => ({
            name: c.name, sortOrder: c.sortOrder, tradeSlug: c.tradeSlug,
        })));
        // The slug is what survives a rename, so its ABSENCE on a canonical row
        // is the failure that matters — a null here silently un-maps a trade.
        expect(ordered.filter((r) => r.tradeSlug !== null)).toHaveLength(DEFECT_TRADES.length);
    });

    it('does not re-seed a canonical type the tenant has RENAMED', async () => {
        // The reason the seed matches on slug rather than name. There is no
        // unique index on this table, so a name-keyed seed would insert a second
        // row for a trade the workspace already has and nothing would object.
        await seedStarterContent(testD1.binding, tenantId);
        await testDb.update(schema.contractorTypes)
            .set({ name: 'Our Sparky' })
            .where(eq(schema.contractorTypes.tradeSlug, 'licensed-electrician'))
            .run();

        await seedStarterContent(testD1.binding, tenantId);
        const electricians = await testDb.select({ name: schema.contractorTypes.name })
            .from(schema.contractorTypes)
            .where(eq(schema.contractorTypes.tradeSlug, 'licensed-electrician'))
            .all();
        expect(electricians).toHaveLength(1);
        expect(electricians[0]?.name).toBe('Our Sparky');
    });

    describe('pristine starter template upgrade', () => {
        type SeedSchema = typeof residentialSeed.schema;
        type SeedItem = { tabs?: { information: Array<{ id: string; comment: string; default: boolean }> } };
        const itemsOf = (schema: SeedSchema): SeedItem[] =>
            schema.sections.flatMap((section) => section.items) as SeedItem[];
        /** The residential schema as the previous seed shipped it: its 40
         *  Information assertions default-on again. */
        function previousResidentialSchema(): SeedSchema {
            const schema = structuredClone(residentialSeed.schema) as SeedSchema;
            let flipped = 0;
            for (const item of itemsOf(schema)) {
                for (const entry of item.tabs?.information ?? []) {
                    if (entry.id.endsWith('_ok') || entry.id === 'ri_cover_type' || entry.id === 'ri_cover_condition') {
                        entry.default = true;
                        flipped++;
                    }
                }
            }
            expect(flipped).toBe(40);
            return schema;
        }
        async function insertResidential(templateSchema: unknown) {
            await testDb.insert(schema.templates).values({
                id: 'tpl-residential', tenantId, name: residentialSeed.name,
                version: 1, schema: templateSchema as never, createdAt: new Date(),
            });
        }
        async function storedResidential() {
            const row = await testDb.select({ schema: schema.templates.schema, version: schema.templates.version })
                .from(schema.templates).where(eq(schema.templates.id, 'tpl-residential')).get();
            return row as { schema: SeedSchema & { ratingSystem?: unknown }; version: number };
        }
        function defaultInformationCount(schema: SeedSchema): number {
            return itemsOf(schema)
                .flatMap((i) => i.tabs?.information ?? [])
                .filter((e) => e.default).length;
        }

        it('upgrades an untouched copy to the current seed and is idempotent', async () => {
            await insertResidential(previousResidentialSchema());
            const result = await seedStarterContent(testD1.binding, tenantId);
            expect(result.inspectionTemplatesUpgraded).toBe(1);
            const stored = await storedResidential();
            expect(defaultInformationCount(stored.schema)).toBe(0);
            expect(stored.version).toBe(2);
            const second = await seedStarterContent(testD1.binding, tenantId);
            expect(second.inspectionTemplatesUpgraded).toBe(0);
        });

        it('upgrades a copy behind on both changes: defaults on, no rating system', async () => {
            // Seeded before either change: Information assertions
            // default-on and no embedded rating system. One upgrade
            // brings it to the current seed on both axes.
            const { ratingSystem: _embedded, ...oldest } =
                previousResidentialSchema() as SeedSchema & { ratingSystem?: unknown };
            await insertResidential(oldest);
            const result = await seedStarterContent(testD1.binding, tenantId);
            expect(result.inspectionTemplatesUpgraded).toBe(1);
            const stored = await storedResidential();
            expect(stored.schema).toEqual(residentialSeed.schema);
            expect(defaultInformationCount(stored.schema)).toBe(0);
            const second = await seedStarterContent(testD1.binding, tenantId);
            expect(second.inspectionTemplatesUpgraded).toBe(0);
        });

        it('never overwrites an edited copy', async () => {
            const edited = previousResidentialSchema();
            itemsOf(edited)[0]!.tabs!.information[0]!.comment = 'Our own words.';
            await insertResidential(edited);
            const result = await seedStarterContent(testD1.binding, tenantId);
            expect(result.inspectionTemplatesUpgraded).toBe(0);
            const stored = await storedResidential();
            expect(defaultInformationCount(stored.schema)).toBe(40);
            expect(itemsOf(stored.schema)[0]?.tabs?.information[0]?.comment).toBe('Our own words.');
        });

        it('never overwrites a concurrent edit that reuses the checked version', async () => {
            await insertResidential(previousResidentialSchema());
            // Overlapping saves each compute existing.version + 1, so the
            // edit landing between the pristine check and the upgrade write
            // can carry the very version that was checked. Simulate it by
            // committing the edit (same version) as the update is issued.
            const edited = previousResidentialSchema();
            itemsOf(edited)[0]!.tabs!.information[0]!.comment = 'Edited while the sweep ran.';
            let committed = false;
            const racingDb = new Proxy(testDb, {
                get(target, prop, receiver) {
                    if (prop === 'update' && !committed) {
                        committed = true;
                        sqlite.prepare('UPDATE templates SET schema = ? WHERE id = ?')
                            .run(JSON.stringify(edited), 'tpl-residential');
                    }
                    const value = Reflect.get(target, prop, receiver);
                    return typeof value === 'function' ? value.bind(target) : value;
                },
            });
            const result = await seedInspectionTemplates(
                racingDb, tenantId,
                [{ name: residentialSeed.name, description: residentialSeed.description, schema: residentialSeed.schema }],
            );
            expect(result.upgraded).toBe(0);
            const stored = await storedResidential();
            expect(itemsOf(stored.schema)[0]?.tabs?.information[0]?.comment)
                .toBe('Edited while the sweep ran.');
            expect(stored.version).toBe(1);
        });

        it('preserves an embedded rating system the copy already carries', async () => {
            const withStandard = {
                ...previousResidentialSchema(),
                ratingSystem: { levels: [{ id: 'S', label: 'Satisfactory', severity: 'good' }] },
            };
            await insertResidential(withStandard);
            const result = await seedStarterContent(testD1.binding, tenantId);
            expect(result.inspectionTemplatesUpgraded).toBe(1);
            const stored = await storedResidential();
            expect(stored.schema.ratingSystem).toEqual(withStandard.ratingSystem);
            expect(defaultInformationCount(stored.schema)).toBe(0);
        });
    });

    it('upgrades a pristine pre-rating-system starter copy, keeps an edited one, and is idempotent', async () => {
        // Two starter templates as an older release seeded them: the current
        // seed schema without the embedded rating system. One is untouched;
        // the other carries a workspace edit, so it is no longer provably
        // pristine and must not be overwritten.
        const [pristineSeed, editedSeed] = INSPECTION_TEMPLATES;
        const withoutRatingSystem = (seed: (typeof INSPECTION_TEMPLATES)[number]) => {
            const { ratingSystem: _embedded, ...rest } =
                seed.schema as Record<string, unknown>;
            return rest;
        };
        const editedSchema = {
            ...withoutRatingSystem(editedSeed!),
            description: 'Edited by the workspace',
        };
        const now = new Date();
        await testDb.insert(schema.templates).values([
            {
                id: 'tpl-pristine', tenantId, name: pristineSeed!.name, version: 1,
                schema: withoutRatingSystem(pristineSeed!), createdAt: now,
            },
            {
                id: 'tpl-edited', tenantId, name: editedSeed!.name, version: 3,
                schema: editedSchema, createdAt: now,
            },
        ]);

        const first = await seedStarterContent(testD1.binding, tenantId);
        expect(first.inspectionTemplatesUpgraded).toBe(1);
        // The other five starter templates were missing and inserted.
        expect(first.inspectionTemplatesSeeded).toBe(INSPECTION_TEMPLATES.length - 2);

        const rows = await testDb.select({
            id: schema.templates.id, version: schema.templates.version,
            schema: schema.templates.schema,
        }).from(schema.templates).where(eq(schema.templates.tenantId, tenantId)).all();
        const pristine = rows.find(r => r.id === 'tpl-pristine');
        const edited = rows.find(r => r.id === 'tpl-edited');
        // Pristine copy now carries the seed's embedded rating system, in
        // place (same row), with the version moved like any template update.
        expect(pristine?.schema).toEqual(pristineSeed!.schema);
        expect((pristine?.schema as Record<string, unknown>).ratingSystem).toBeDefined();
        expect(pristine?.version).toBe(2);
        // Edited copy is byte-for-byte what the workspace had.
        expect(edited?.schema).toEqual(editedSchema);
        expect(edited?.version).toBe(3);

        // Sweep idempotence: a second run upgrades nothing and changes
        // neither row — the upgraded copy is current, the edited copy is
        // still not provably pristine.
        const second = await seedStarterContent(testD1.binding, tenantId);
        expect(second.inspectionTemplatesUpgraded).toBe(0);
        expect(second.inspectionTemplatesSeeded).toBe(0);
        const after = await testDb.select({
            id: schema.templates.id, version: schema.templates.version,
            schema: schema.templates.schema,
        }).from(schema.templates).where(eq(schema.templates.tenantId, tenantId)).all();
        expect(after.find(r => r.id === 'tpl-pristine')).toEqual(pristine);
        expect(after.find(r => r.id === 'tpl-edited')).toEqual(edited);
    });

    it('upgrades the pristine copy even when an edited duplicate shares its name', async () => {
        // Duplicate template names are allowed. The edited duplicate must
        // not shadow the pristine original from the upgrade check.
        const [seed] = INSPECTION_TEMPLATES;
        const { ratingSystem: _embedded, ...oldSchema } =
            seed!.schema as Record<string, unknown>;
        const now = new Date();
        await testDb.insert(schema.templates).values([
            {
                id: 'tpl-dup-edited', tenantId, name: seed!.name, version: 2,
                schema: { ...oldSchema, description: 'Edited duplicate' }, createdAt: now,
            },
            {
                id: 'tpl-dup-pristine', tenantId, name: seed!.name, version: 1,
                schema: oldSchema, createdAt: now,
            },
        ]);

        const result = await seedStarterContent(testD1.binding, tenantId);
        expect(result.inspectionTemplatesUpgraded).toBe(1);
        const rows = await testDb.select({
            id: schema.templates.id, schema: schema.templates.schema,
        }).from(schema.templates).where(eq(schema.templates.tenantId, tenantId)).all();
        expect(rows.find(r => r.id === 'tpl-dup-pristine')?.schema).toEqual(seed!.schema);
        expect(rows.find(r => r.id === 'tpl-dup-edited')?.schema)
            .toEqual({ ...oldSchema, description: 'Edited duplicate' });
    });

    it('does not upgrade a pristine copy the workspace chose a rating system for', async () => {
        const [seed] = INSPECTION_TEMPLATES;
        const { ratingSystem: _embedded, ...oldSchema } =
            seed!.schema as Record<string, unknown>;
        await testDb.insert(schema.templates).values({
            id: 'tpl-chosen', tenantId, name: seed!.name, version: 1,
            schema: oldSchema, ratingSystemId: 'workspace-rating-system',
            createdAt: new Date(),
        });

        const result = await seedStarterContent(testD1.binding, tenantId);
        expect(result.inspectionTemplatesUpgraded).toBe(0);
        const row = await testDb.select({ schema: schema.templates.schema })
            .from(schema.templates).where(eq(schema.templates.id, 'tpl-chosen')).get();
        expect(row?.schema).toEqual(oldSchema);
    });
});
