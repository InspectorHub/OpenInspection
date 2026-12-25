/**
 * #519 — a report applied from template B to an inspection created from
 * template A must render B's checklist. The report carries B's frozen
 * snapshot (`reports.template_snapshot`); rendering prefers it over the
 * inspection's, except for a pinned published version, which renders what
 * it froze when it was delivered.
 */
import { describe, it, expect, beforeEach } from 'vitest';

import { lazyD1, toD1Binding } from '../helpers/d1-binding';
import { drizzle } from 'drizzle-orm/d1';
const testD1 = lazyD1();
import { createTestDb, setupSchema } from '../db';
import * as schema from '../../../server/lib/db/schema';
import { InspectionReportService } from '../../../server/services/inspection/inspection-report.service';
import { preferReportTemplateSnapshot } from '../../../server/services/inspection/report-grain';
import { createReportFromTemplate } from '../../../server/lib/inspection/apply-template';
import { InspectionResultsService } from '../../../server/services/inspection/inspection-results.service';
import { eq } from 'drizzle-orm';

const TENANT = 't-snap';
const INSPECTION = 'insp-snap';
const PRIMARY = 'rep-primary';
const APPLIED = 'rep-applied';

const SCHEMA_A = {
    schemaVersion: 2,
    sections: [{ id: 'roof', title: 'Roof', items: [{ id: 'covering', label: 'Roof covering', type: 'rich' }] }],
};
const SCHEMA_B = {
    schemaVersion: 2,
    sections: [{ id: 'radon', title: 'Radon', items: [{ id: 'level', label: 'Radon level', type: 'rich' }] }],
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let db: any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let sqlite: any;
let service: InspectionReportService;

beforeEach(async () => {
    const created = createTestDb();
    await setupSchema(created.sqlite);
    db = created.db;
    sqlite = created.sqlite;
    testD1.use(db);

    await db.insert(schema.tenants).values({
        id: TENANT, slug: 'snap-tenant', status: 'active',
        deploymentMode: 'shared', tier: 'free', createdAt: new Date(),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    await db.insert(schema.templates).values([
        { id: 'tpl-a', tenantId: TENANT, name: 'Template A', schema: SCHEMA_A, createdAt: new Date(), updatedAt: new Date() },
        { id: 'tpl-b', tenantId: TENANT, name: 'Template B', schema: SCHEMA_B, createdAt: new Date(), updatedAt: new Date() },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ] as any);
    await db.insert(schema.inspections).values({
        id: INSPECTION, tenantId: TENANT, templateId: 'tpl-a',
        templateSnapshot: SCHEMA_A, propertyAddress: '1 Snap Row', date: '2026-08-24',
        status: 'completed', createdAt: new Date(), updatedAt: new Date(),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    await db.insert(schema.reports).values([
        {
            id: PRIMARY, tenantId: TENANT, inspectionId: INSPECTION, kind: 'primary',
            templateId: 'tpl-a', title: 'Inspection report', status: 'in_progress', createdAt: new Date(),
        },
        {
            id: APPLIED, tenantId: TENANT, inspectionId: INSPECTION, kind: 'ancillary',
            templateId: 'tpl-b', title: 'Template B', status: 'in_progress', createdAt: new Date(),
            templateSnapshot: SCHEMA_B,
        },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ] as any);
    await db.insert(schema.inspectionResults).values([
        { id: 'res-primary', tenantId: TENANT, inspectionId: INSPECTION, reportId: PRIMARY, data: {}, lastSyncedAt: new Date() },
        { id: 'res-applied', tenantId: TENANT, inspectionId: INSPECTION, reportId: APPLIED, data: {}, lastSyncedAt: new Date() },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ] as any);

    service = new InspectionReportService(testD1.binding);
});

describe('preferReportTemplateSnapshot', () => {
    it('prefers the report snapshot over the inspection snapshot', () => {
        expect(preferReportTemplateSnapshot({
            pinned: false, reportSnapshot: SCHEMA_B, inspectionSnapshot: SCHEMA_A,
        })).toBe(SCHEMA_B);
    });

    it('parses a stored JSON string snapshot', () => {
        expect(preferReportTemplateSnapshot({
            pinned: false, reportSnapshot: JSON.stringify(SCHEMA_B), inspectionSnapshot: SCHEMA_A,
        })).toEqual(SCHEMA_B);
    });

    it('keeps the frozen inspection snapshot for a pinned version', () => {
        expect(preferReportTemplateSnapshot({
            pinned: true, reportSnapshot: SCHEMA_B, inspectionSnapshot: SCHEMA_A,
        })).toBe(SCHEMA_A);
    });

    it('falls back when the report carries no readable snapshot', () => {
        for (const reportSnapshot of [null, undefined, 'not json', { sections: 'no' }, []]) {
            expect(preferReportTemplateSnapshot({
                pinned: false, reportSnapshot, inspectionSnapshot: SCHEMA_A,
            })).toBe(SCHEMA_A);
        }
    });
});

describe('getReportData with an applied-template report (#519)', () => {
    it('renders the applied template structure for that report', async () => {
        const data = await service.getReportData(INSPECTION, TENANT, (k) => k, undefined, undefined, APPLIED);
        expect(data.sections.map((s) => s.title)).toEqual(['Radon']);
        expect(data.sections[0].items.map((i) => i.label)).toEqual(['Radon level']);
        // The editor loader reads the structure off this payload.
        expect((data.inspection as { templateSnapshot?: unknown }).templateSnapshot).toEqual(SCHEMA_B);
    });

    it('leaves the primary report on the inspection template', async () => {
        const data = await service.getReportData(INSPECTION, TENANT, (k) => k, undefined, undefined, PRIMARY);
        expect(data.sections.map((s) => s.title)).toEqual(['Roof']);
        const implicit = await service.getReportData(INSPECTION, TENANT, (k) => k);
        expect(implicit.sections.map((s) => s.title)).toEqual(['Roof']);
    });

    it('refuses a report id that is not on this inspection', async () => {
        await expect(
            service.getReportData(INSPECTION, TENANT, (k) => k, undefined, undefined, 'rep-elsewhere'),
        ).rejects.toThrow(/not found/i);
    });
});

describe('createReportFromTemplate (#519)', () => {
    it('freezes the saved template schema onto the new ancillary report', async () => {
        const reportId = await createReportFromTemplate(drizzle(toD1Binding(sqlite)), {
            tenantId: TENANT, inspectionId: INSPECTION, templateId: 'tpl-b', title: 'Template B',
            embedStandard: async (_t, _tpl, schema) => ({
                ...(schema as object),
                ratingSystem: { name: 'Embedded', levels: [{ id: 'S', label: 'Satisfactory' }] },
            }),
        });
        expect(reportId).toBeTruthy();
        const row = await db.select().from(schema.reports)
            .where(eq(schema.reports.id, reportId as string)).get();
        expect(row).toMatchObject({ kind: 'ancillary', templateId: 'tpl-b', title: 'Template B' });
        expect(row.templateSnapshot).toEqual({
            ...SCHEMA_B,
            ratingSystem: { name: 'Embedded', levels: [{ id: 'S', label: 'Satisfactory' }] },
        });
        // Its own empty findings row, so it never reads the primary's.
        const results = await db.select().from(schema.inspectionResults)
            .where(eq(schema.inspectionResults.reportId, reportId as string)).all();
        expect(results).toHaveLength(1);
        expect(results[0].data).toEqual({});
    });

    it('orders the applied report after the existing ones', async () => {
        await db.update(schema.reports).set({ sortOrder: 2 })
            .where(eq(schema.reports.id, APPLIED));
        const reportId = await createReportFromTemplate(drizzle(toD1Binding(sqlite)), {
            tenantId: TENANT, inspectionId: INSPECTION, templateId: 'tpl-b',
            embedStandard: async (_t, _tpl, schema) => schema,
        });
        const row = await db.select().from(schema.reports)
            .where(eq(schema.reports.id, reportId as string)).get();
        expect(row.sortOrder).toBe(3);
    });

    it('strips retired settings from the frozen snapshot copy', async () => {
        await db.insert(schema.templates).values({
            id: 'tpl-legacy', tenantId: TENANT, name: 'Legacy',
            schema: {
                schemaVersion: 2,
                sections: [{
                    id: 'roof', title: 'Roof', icon: 'home', identifier: 'R',
                    items: [{ id: 'covering', label: 'Covering', type: 'rich', icon: 'x', number: '1' }],
                }],
            },
            createdAt: new Date(), updatedAt: new Date(),
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any);
        const reportId = await createReportFromTemplate(drizzle(toD1Binding(sqlite)), {
            tenantId: TENANT, inspectionId: INSPECTION, templateId: 'tpl-legacy',
            embedStandard: async (_t, _tpl, schema) => schema,
        });
        const row = await db.select().from(schema.reports)
            .where(eq(schema.reports.id, reportId as string)).get();
        expect(row.templateSnapshot).toEqual({
            schemaVersion: 2,
            sections: [{ id: 'roof', title: 'Roof', items: [{ id: 'covering', label: 'Covering', type: 'rich' }] }],
        });
    });

    it('leaves no report behind when the results row cannot be created', async () => {
        sqlite.exec(`CREATE TRIGGER fail_results_insert
            BEFORE INSERT ON inspection_results
            BEGIN SELECT RAISE(ABORT, 'forced failure'); END;`);
        const before = await db.select().from(schema.reports).all();
        await expect(createReportFromTemplate(drizzle(toD1Binding(sqlite)), {
            tenantId: TENANT, inspectionId: INSPECTION, templateId: 'tpl-b',
            embedStandard: async (_t, _tpl, schema) => schema,
        })).rejects.toThrow();
        expect(await db.select().from(schema.reports).all()).toHaveLength(before.length);
    });

    it('answers null for a template outside the workspace and writes nothing', async () => {
        const before = await db.select().from(schema.reports).all();
        const reportId = await createReportFromTemplate(drizzle(toD1Binding(sqlite)), {
            tenantId: TENANT, inspectionId: INSPECTION, templateId: 'tpl-elsewhere',
            embedStandard: async (_t, _tpl, schema) => schema,
        });
        expect(reportId).toBeNull();
        expect(await db.select().from(schema.reports).all()).toHaveLength(before.length);
    });
});

describe('updateTemplateSnapshot naming the primary report (#519)', () => {
    const SCHEMA_C = {
        schemaVersion: 2,
        sections: [{ id: 'attic', title: 'Attic', items: [{ id: 'insulation', label: 'Insulation', type: 'rich' }] }],
    };

    it('writes the inspection snapshot, not a fork on the primary row', async () => {
        // A forked primary copy from an earlier named edit.
        await db.update(schema.reports).set({ templateSnapshot: SCHEMA_B })
            .where(eq(schema.reports.id, PRIMARY));
        await new InspectionResultsService(testD1.binding)
            .updateTemplateSnapshot(INSPECTION, TENANT, SCHEMA_C, PRIMARY);
        const insp = await db.select().from(schema.inspections)
            .where(eq(schema.inspections.id, INSPECTION)).get();
        expect(insp.templateSnapshot).toEqual(SCHEMA_C);
        const primary = await db.select().from(schema.reports)
            .where(eq(schema.reports.id, PRIMARY)).get();
        expect(primary.templateSnapshot).toBeNull();
        // Named and unnamed renders agree on the edited structure.
        for (const reportId of [PRIMARY, undefined]) {
            const data = await service.getReportData(INSPECTION, TENANT, (k) => k, undefined, undefined, reportId);
            expect(data.sections.map((sec) => sec.title)).toEqual(['Attic']);
        }
    });

    it('an ordinary edit after a forked named edit changes the rendered report', async () => {
        await db.update(schema.reports).set({ templateSnapshot: SCHEMA_B })
            .where(eq(schema.reports.id, PRIMARY));
        // Even before any healing write, the primary copy must not win.
        const forked = await service.getReportData(INSPECTION, TENANT, (k) => k);
        expect(forked.sections.map((sec) => sec.title)).toEqual(['Roof']);
        await new InspectionResultsService(testD1.binding)
            .updateTemplateSnapshot(INSPECTION, TENANT, SCHEMA_C);
        const data = await service.getReportData(INSPECTION, TENANT, (k) => k);
        expect(data.sections.map((sec) => sec.title)).toEqual(['Attic']);
        const primary = await db.select().from(schema.reports)
            .where(eq(schema.reports.id, PRIMARY)).get();
        expect(primary.templateSnapshot).toBeNull();
    });

    it('CONTROL - naming the ancillary report still writes only its snapshot', async () => {
        await new InspectionResultsService(testD1.binding)
            .updateTemplateSnapshot(INSPECTION, TENANT, SCHEMA_C, APPLIED);
        const applied = await db.select().from(schema.reports)
            .where(eq(schema.reports.id, APPLIED)).get();
        expect(applied.templateSnapshot).toEqual(SCHEMA_C);
        const insp = await db.select().from(schema.inspections)
            .where(eq(schema.inspections.id, INSPECTION)).get();
        expect(insp.templateSnapshot).toEqual(SCHEMA_A);
    });
});
