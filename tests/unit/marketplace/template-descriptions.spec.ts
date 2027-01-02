/**
 * Seed-template descriptions must reach every surface that renders one:
 * the marketplace card, the local template an import creates, and the
 * auto-seeded starter templates. They used to be dropped at every hop —
 * the seed files carry `description` beside `schema`, and each consumer
 * passed only `schema` through — so the ASHI pack's non-endorsement
 * statement and the statutory packs' provenance/unbound-blank notes
 * existed in the repository and nowhere a user could read them.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import * as schema from '../../../server/lib/db/schema';
import { createTestDb, setupSchema } from '../db';
import type { TestDb } from '../helpers/test-db';
import { lazyD1 } from '../helpers/d1-binding';
import { asD1DrizzleReturn } from '../helpers/test-db';
import { seedStarterContent } from '../../../server/services/starter-content.service';
import { MARKETPLACE_LIBRARIES } from '../../../server/services/starter-content/fixtures/marketplace';
import { MarketplaceService } from '../../../server/services/marketplace.service';
import residentialSeed from '../../../server/data/seed-templates/residential.json';

const testD1 = lazyD1();
const TENANT = 'tenant-descriptions-1';

describe('template descriptions reach the catalogue and the workspace', () => {
    let db: TestDb;
    let sqlite: ReturnType<typeof createTestDb>['sqlite'];

    beforeEach(async () => {
        const fixture = createTestDb();
        db = fixture.db;
        sqlite = fixture.sqlite;
        await setupSchema(sqlite);
        testD1.use(asD1DrizzleReturn(db));
        await db.insert(schema.tenants).values({
            id: TENANT, slug: 'descriptions', createdAt: new Date(),
        });
    });
    afterEach(() => { sqlite.close(); vi.clearAllMocks(); });

    it('every shipped catalogue entry carries a description, ASHI non-endorsement included', () => {
        for (const lib of MARKETPLACE_LIBRARIES) {
            expect(lib.description.trim().length, lib.name).toBeGreaterThan(0);
        }
        const ashi = MARKETPLACE_LIBRARIES.find((l) => l.name.includes('ASHI'));
        expect(ashi?.description).toContain('Not approved or endorsed by ASHI');
        // Statutory provenance and the unbound-blank counts ride along.
        const oir = MARKETPLACE_LIBRARIES.find((l) => l.name.includes('OIR-B1-1802'));
        expect(oir?.description).toContain('Seven of its 96 blanks are left unbound');
        const roof = MARKETPLACE_LIBRARIES.find((l) => l.name.includes('Roof Inspection'));
        expect(roof?.description).toContain('One of its 36 blanks is left unbound');
        // Statutory packs reproduce the authority's own form, so they carry
        // provenance plus a verify-the-revision line instead of a
        // non-endorsement statement.
        const statutory = MARKETPLACE_LIBRARIES.filter((l) => l.kind === 'statutory');
        expect(statutory).toHaveLength(4);
        for (const lib of statutory) {
            expect(lib.description, lib.name)
                .toContain('Verify the current form revision before filing.');
            expect(lib.description, lib.name).not.toContain('Not approved or endorsed');
        }
    });

    it('browse rows carry the description for every seeded entry', async () => {
        await seedStarterContent(testD1.binding, TENANT);
        const svc = new MarketplaceService(testD1.binding, TENANT);
        const { rows } = await svc.list({ page: 1, pageSize: 50 });
        expect(rows).toHaveLength(MARKETPLACE_LIBRARIES.length);
        for (const row of rows) {
            expect(row.description, row.name).toBeTruthy();
        }
        const ashi = rows.find((r) => r.name.includes('ASHI'));
        expect(ashi?.description).toContain('Not approved or endorsed by ASHI');
    });

    it('backfills a NULL description at the same semver without touching the schema', async () => {
        await seedStarterContent(testD1.binding, TENANT);
        const before = await db.select().from(schema.marketplaceLibraries)
            .where(eq(schema.marketplaceLibraries.kind, 'templates')).get();
        // A deployment seeded before the description column existed.
        await db.update(schema.marketplaceLibraries)
            .set({ description: null })
            .where(eq(schema.marketplaceLibraries.id, before!.id));

        const result = await seedStarterContent(testD1.binding, TENANT);

        const after = await db.select().from(schema.marketplaceLibraries)
            .where(eq(schema.marketplaceLibraries.id, before!.id)).get();
        expect(after?.description).toContain('Not approved or endorsed by ASHI');
        expect(after?.semver).toBe(before!.semver);
        expect(after?.schema).toEqual(before!.schema);
        expect(result.marketplaceLibrariesSeeded).toBe(1);
        // Idempotent: a second sweep finds nothing drifted.
        const second = await seedStarterContent(testD1.binding, TENANT);
        expect(second.marketplaceLibrariesSeeded).toBe(0);
    });

    it('importing a pack copies its description onto the local template', async () => {
        await seedStarterContent(testD1.binding, TENANT);
        const entry = await db.select().from(schema.marketplaceLibraries)
            .where(eq(schema.marketplaceLibraries.kind, 'templates')).get();
        const svc = new MarketplaceService(testD1.binding, TENANT);
        const { localEntityId } = await svc.importCatalogEntry(entry!.id);
        const local = await db.select().from(schema.templates)
            .where(eq(schema.templates.id, localEntityId!)).get();
        expect(local?.description).toContain('Not approved or endorsed by ASHI');
    });

    it('backfills an installed copy whose description is NULL, through its import marker', async () => {
        await seedStarterContent(testD1.binding, TENANT);
        const entry = await db.select().from(schema.marketplaceLibraries)
            .where(eq(schema.marketplaceLibraries.kind, 'templates')).get();
        const svc = new MarketplaceService(testD1.binding, TENANT);
        const { localEntityId } = await svc.importCatalogEntry(entry!.id);
        // Installed before imports carried the description.
        await db.update(schema.templates).set({ description: null })
            .where(eq(schema.templates.id, localEntityId!));
        // A same-named template the workspace wrote itself must not be touched.
        await db.insert(schema.templates).values({
            id: 'own-copy', tenantId: TENANT, name: entry!.name, version: 1,
            schema: { sections: [] }, createdAt: new Date(),
        });

        await seedStarterContent(testD1.binding, TENANT);

        const local = await db.select().from(schema.templates)
            .where(eq(schema.templates.id, localEntityId!)).get();
        expect(local?.description).toContain('Not approved or endorsed by ASHI');
        const own = await db.select().from(schema.templates)
            .where(eq(schema.templates.id, 'own-copy')).get();
        expect(own?.description).toBeNull();
    });

    it('auto-seeded starter templates carry their seed description', async () => {
        await seedStarterContent(testD1.binding, TENANT);
        const residential = await db.select().from(schema.templates)
            .where(eq(schema.templates.name, residentialSeed.name)).get();
        expect(residential?.description).toBe(residentialSeed.description);
        expect(residential?.description).toContain('Not approved or endorsed by InterNACHI');
    });

    it('backfills a pristine starter copy, never relabels an edited one', async () => {
        await seedStarterContent(testD1.binding, TENANT);
        const pristine = await db.select().from(schema.templates)
            .where(eq(schema.templates.name, residentialSeed.name)).get();
        await db.update(schema.templates).set({ description: null })
            .where(eq(schema.templates.id, pristine!.id));
        // An edited duplicate: same name, different schema, no description.
        await db.insert(schema.templates).values({
            id: 'edited-copy', tenantId: TENANT, name: residentialSeed.name, version: 3,
            schema: { sections: [{ id: 'mine', title: 'Mine', items: [] }] },
            createdAt: new Date(),
        });

        await seedStarterContent(testD1.binding, TENANT);

        const after = await db.select().from(schema.templates)
            .where(eq(schema.templates.id, pristine!.id)).get();
        expect(after?.description).toBe(residentialSeed.description);
        const edited = await db.select().from(schema.templates)
            .where(eq(schema.templates.id, 'edited-copy')).get();
        expect(edited?.description).toBeNull();
    });

    it('refreshes the empty Starter Comment Pack row shipped at 1.0.0', async () => {
        const now = new Date();
        // The row a deployment seeded before the pack was derived: an empty
        // entries array under a key the importer does not read.
        await db.insert(schema.marketplaceLibraries).values({
            id: 'starter-empty', name: 'Starter Comment Pack', kind: 'comments',
            semver: '1.0.0', schema: { entries: [] }, authorId: 'system',
            changelog: 'Initial trial-onboarding starter library.',
            downloadCount: 0, featured: true, createdAt: now, updatedAt: now,
        });

        await seedStarterContent(testD1.binding, TENANT);

        const pack = await db.select().from(schema.marketplaceLibraries)
            .where(eq(schema.marketplaceLibraries.id, 'starter-empty')).get();
        expect(pack?.semver).toBe('1.0.1');
        const fixture = MARKETPLACE_LIBRARIES.find((l) => l.name === 'Starter Comment Pack');
        const comments = (pack?.schema as { comments?: unknown[] })?.comments;
        expect(comments).toHaveLength(
            (fixture?.schema as { comments: unknown[] }).comments.length);
        expect(comments?.length).toBeGreaterThan(0);
        expect(pack?.description).toBe(fixture?.description);
    });

    it('the description migration deletes unreferenced legacy rows and delists referenced ones', async () => {
        const now = new Date();
        const legacyTemplates = [
            'Commercial Property Inspection', 'Condominium Inspection',
            'Mold Inspection', 'New Construction Final Walkthrough',
            'New Construction Pre-Drywall Inspection', 'Pre-Listing Inspection',
            'Radon Measurement Report', 'Septic System Inspection',
            'Sewer Scope Inspection', 'Standard Residential Inspection',
            'Wind Mitigation Survey',
        ];
        const rows = [
            ...legacyTemplates.map((name, i) => ({
                id: `legacy-${i}`, name, kind: 'templates' as const,
            })),
            { id: 'legacy-comments', name: 'Standard Residential Comments', kind: 'comments' as const },
        ];
        for (const row of rows) {
            await db.insert(schema.marketplaceLibraries).values({
                ...row, semver: '1.0.0', schema: { sections: [] },
                authorId: 'system', changelog: 'Legacy.', downloadCount: 0,
                featured: false, createdAt: now, updatedAt: now,
            });
        }
        // Already delisted by an operator: its timestamp must survive.
        const alreadyDelisted = new Date('2025-09-01T00:00:00Z');
        await db.insert(schema.marketplaceLibraries).values({
            id: 'legacy-trec', name: 'TREC REI 7-6 Inspection Report',
            kind: 'templates', semver: '1.0.0', schema: { sections: [] },
            authorId: 'system', changelog: 'Legacy.', downloadCount: 0,
            featured: false, createdAt: now, updatedAt: now,
            delistedAt: alreadyDelisted,
        });
        // References keep a legacy row: import history on the
        // already-delisted TREC row, and a comments-pack install the
        // workspace actually used. The pack schema below is set on the
        // legacy-comments row after insertion.
        await db.update(schema.marketplaceLibraries)
            .set({ schema: { comments: [{ text: 'Pack A.' }, { text: 'Pack B.' }] } })
            .where(eq(schema.marketplaceLibraries.id, 'legacy-comments'));
        // Three installs of the legacy pack: one never touched, one
        // edited, one used from the drawer. Only the untouched install
        // is garbage the migration may remove.
        for (const tenant of ['tenant-unused', 'tenant-edited', 'tenant-used']) {
            await db.insert(schema.tenants).values({
                id: tenant, slug: tenant, createdAt: now,
            });
            await db.insert(schema.tenantLibraryImports).values({
                id: `marker-${tenant}`, tenantId: tenant,
                libraryId: 'legacy-comments', importedSemver: '1.0.0',
                importedAt: now, rowCount: 2,
            });
            await db.insert(schema.tenantMarketplaceImportHistory).values({
                id: `history-${tenant}`, tenantId: tenant,
                libraryId: 'legacy-comments', action: 'install',
                targetVersion: '1.0.0', rowsAffected: 2,
                createdAt: now, createdBy: 'system',
            });
            for (const [i, text] of ['Pack A.', 'Pack B.'].entries()) {
                await db.insert(schema.comments).values({
                    id: `comment-${tenant}-${i}`, tenantId: tenant, text,
                    libraryId: 'legacy-comments', createdAt: now,
                    editedAt: tenant === 'tenant-edited' && i === 0 ? now : null,
                });
            }
        }
        await db.insert(schema.commentUsage).values({
            tenantId: 'tenant-used', userId: 'user-1',
            commentId: 'comment-tenant-used-0', useCount: 1, lastUsedAt: now,
        });
        // A fourth install with no usage row but an inspection result
        // synced after the import: the drawer's touch is fire-and-forget,
        // so this workspace may have used the pack untracked and keeps it.
        await db.insert(schema.tenants).values({
            id: 'tenant-synced', slug: 'tenant-synced', createdAt: now,
        });
        await db.insert(schema.tenantLibraryImports).values({
            id: 'marker-tenant-synced', tenantId: 'tenant-synced',
            libraryId: 'legacy-comments', importedSemver: '1.0.0',
            importedAt: new Date(now.getTime() - 60_000), rowCount: 2,
        });
        for (const [i, text] of ['Pack A.', 'Pack B.'].entries()) {
            await db.insert(schema.comments).values({
                id: `comment-tenant-synced-${i}`, tenantId: 'tenant-synced',
                text, libraryId: 'legacy-comments', createdAt: now,
            });
        }
        await db.insert(schema.inspections).values({
            id: 'inspection-synced', tenantId: 'tenant-synced',
            propertyAddress: '1 Test Way', date: '2027-01-02',
            createdAt: now,
        });
        await db.insert(schema.inspectionResults).values({
            id: 'result-synced', tenantId: 'tenant-synced',
            inspectionId: 'inspection-synced', data: {},
            lastSyncedAt: now,
        });
        // A referenced row under a maintained fixture's name (legacy-1 is
        // Condominium Inspection) survives and stays listed, so the seeder
        // can refresh it to the fixture instead of hiding the replacement.
        await db.insert(schema.tenantLibraryImports).values({
            id: 'marker-legacy-condo', tenantId: TENANT,
            libraryId: 'legacy-1', importedSemver: '1.0.0',
            importedAt: now, rowCount: 1,
        });
        await db.insert(schema.tenantMarketplaceImportHistory).values({
            id: 'history-legacy-trec', tenantId: TENANT,
            libraryId: 'legacy-trec', action: 'install',
            targetVersion: '1.0.0', createdAt: now, createdBy: 'system',
        });
        // Control: a shipped fixture entry at the same semver stays listed.
        await db.insert(schema.marketplaceLibraries).values({
            id: 'control-fixture', name: 'ASHI Standard of Practice (2027)',
            kind: 'templates', semver: '1.0.0', schema: { sections: [] },
            authorId: 'system', changelog: 'Shipped.', downloadCount: 0,
            featured: false, createdAt: now, updatedAt: now,
        });

        // The test database already replayed the migration against an empty
        // catalogue; re-run its DELETE and UPDATE against the rows above.
        const file = readdirSync('migrations')
            .find((f) => f.endsWith('_marketplace_library_description.sql'))!;
        const sql = readFileSync(`migrations/${file}`, 'utf8');
        sqlite.exec(sql.slice(sql.indexOf('DELETE')));

        const all = await db.select().from(schema.marketplaceLibraries);
        // Unreferenced legacy templates are gone; the comments pack
        // survives delisted because two installs are real.
        for (const row of rows.filter((r) => r.kind === 'templates' && r.id !== 'legacy-1')) {
            expect(all.find((r) => r.id === row.id), row.name).toBeUndefined();
        }
        expect(all.find((r) => r.id === 'legacy-1')?.delistedAt).toBeNull();
        expect(all.find((r) => r.id === 'legacy-comments')?.delistedAt).toBeTruthy();
        // The untouched install is removed whole: comments, marker, and
        // history. The edited and used installs keep all three.
        const remainingComments = await db.select().from(schema.comments);
        expect(remainingComments.filter((c) => c.tenantId === 'tenant-unused'))
            .toHaveLength(0);
        expect(remainingComments.filter((c) => c.tenantId === 'tenant-edited'))
            .toHaveLength(2);
        expect(remainingComments.filter((c) => c.tenantId === 'tenant-used'))
            .toHaveLength(2);
        expect(remainingComments.filter((c) => c.tenantId === 'tenant-synced'))
            .toHaveLength(2);
        const markers = await db.select().from(schema.tenantLibraryImports);
        expect(markers.find((m) => m.id === 'marker-tenant-unused')).toBeUndefined();
        expect(markers.find((m) => m.id === 'marker-tenant-edited')).toBeTruthy();
        expect(markers.find((m) => m.id === 'marker-tenant-used')).toBeTruthy();
        expect(markers.find((m) => m.id === 'marker-tenant-synced')).toBeTruthy();
        const history = await db.select().from(schema.tenantMarketplaceImportHistory);
        expect(history.find((h) => h.id === 'history-tenant-unused')).toBeUndefined();
        expect(history.find((h) => h.id === 'history-tenant-edited')).toBeTruthy();
        expect(history.find((h) => h.id === 'history-tenant-used')).toBeTruthy();
        expect(all.find((r) => r.id === 'legacy-trec')?.delistedAt?.getTime())
            .toBe(alreadyDelisted.getTime());
        expect(all.find((r) => r.id === 'control-fixture')?.delistedAt).toBeNull();
    });

    it('the migration deletes the legacy comments pack when its only install is unused', async () => {
        const now = new Date();
        await db.insert(schema.marketplaceLibraries).values({
            id: 'legacy-comments', name: 'Standard Residential Comments',
            kind: 'comments', semver: '1.0.0',
            schema: { comments: [{ text: 'Pack A.' }] },
            authorId: 'system', changelog: 'Legacy.', downloadCount: 1,
            featured: true, createdAt: now, updatedAt: now,
        });
        await db.insert(schema.tenantLibraryImports).values({
            id: 'marker-unused', tenantId: TENANT,
            libraryId: 'legacy-comments', importedSemver: '1.0.0',
            importedAt: now, rowCount: 1,
        });
        await db.insert(schema.tenantMarketplaceImportHistory).values({
            id: 'history-unused', tenantId: TENANT,
            libraryId: 'legacy-comments', action: 'install',
            targetVersion: '1.0.0', rowsAffected: 1,
            createdAt: now, createdBy: 'system',
        });
        await db.insert(schema.comments).values({
            id: 'comment-unused', tenantId: TENANT, text: 'Pack A.',
            libraryId: 'legacy-comments', createdAt: now,
        });

        const file = readdirSync('migrations')
            .find((f) => f.endsWith('_marketplace_library_description.sql'))!;
        const sql = readFileSync(`migrations/${file}`, 'utf8');
        sqlite.exec(sql.slice(sql.indexOf('DELETE')));

        expect(await db.select().from(schema.marketplaceLibraries)).toHaveLength(0);
        expect(await db.select().from(schema.comments)).toHaveLength(0);
        expect(await db.select().from(schema.tenantLibraryImports)).toHaveLength(0);
        expect(await db.select().from(schema.tenantMarketplaceImportHistory))
            .toHaveLength(0);
    });

    it('browse falls back to a schema-embedded description on a legacy row', async () => {
        const now = new Date();
        await db.insert(schema.marketplaceLibraries).values({
            id: 'legacy-pack', name: 'Legacy Pack', kind: 'comments', semver: '1.0.0',
            schema: { description: 'Embedded before the column existed.', comments: [] },
            authorId: 'system', changelog: 'Old release note.', downloadCount: 0,
            featured: false, createdAt: now, updatedAt: now,
        });
        const svc = new MarketplaceService(testD1.binding, TENANT);
        const { rows } = await svc.list({ page: 1, pageSize: 50 });
        expect(rows.find((r) => r.id === 'legacy-pack')?.description)
            .toBe('Embedded before the column existed.');
    });
});
