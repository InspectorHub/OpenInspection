/**
 * Findings editing is addressed to ONE report of an inspection.
 *
 * An inspection delivering a standard report and a sewer report has one
 * `inspection_results` row per report. The findings read/write paths used to
 * select that row by inspection alone (`.get()` — whichever row came first)
 * and the batch write updated by inspection, which wrote one report's
 * findings into every report row. These tests pin the addressed grain:
 * writing the ancillary report leaves the primary (and a second ancillary)
 * untouched, writing the primary leaves the ancillary untouched, and a
 * named report that is not on the inspection is refused rather than
 * answered with the primary.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb, setupSchema } from '../db';
import * as schema from '../../../server/lib/db/schema';
import {
    resolveAddressedReport,
    resolveAddressedResultsRow,
    resolveAddressedTemplateSnapshot,
} from '../../../server/lib/inspection/reports';
import { applyResultsBatch } from '../../../server/services/inspection-results.service';

const TENANT = 't-addressed';
const INSPECTION = 'insp-addressed';
const PRIMARY = 'rep-primary';
const SEWER = 'rep-sewer';
const RADON = 'rep-radon';

const finding = (notes: string) => ({ '_default:roof:covering': { rating: 'Defect', notes } });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let db: any;

async function seedReports() {
    await db.insert(schema.reports).values([
        { id: PRIMARY, tenantId: TENANT, inspectionId: INSPECTION, kind: 'primary', title: 'Inspection report', status: 'in_progress', createdAt: new Date() },
        { id: SEWER, tenantId: TENANT, inspectionId: INSPECTION, kind: 'ancillary', title: 'Sewer report', status: 'in_progress', createdAt: new Date(), templateSnapshot: { schemaVersion: 2, sections: [{ id: 'sewer-section', items: [] }] } },
        { id: RADON, tenantId: TENANT, inspectionId: INSPECTION, kind: 'ancillary', title: 'Radon report', status: 'in_progress', createdAt: new Date() },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ] as any);
    await db.insert(schema.inspectionResults).values([
        { id: 'res-primary', tenantId: TENANT, inspectionId: INSPECTION, reportId: PRIMARY, data: finding('Primary.'), lastSyncedAt: new Date() },
        { id: 'res-sewer', tenantId: TENANT, inspectionId: INSPECTION, reportId: SEWER, data: finding('Sewer.'), lastSyncedAt: new Date() },
        { id: 'res-radon', tenantId: TENANT, inspectionId: INSPECTION, reportId: RADON, data: finding('Radon.'), lastSyncedAt: new Date() },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ] as any);
}

async function notesByReport(): Promise<Record<string, string>> {
    const rows = await db.select().from(schema.inspectionResults)
        .where(eq(schema.inspectionResults.inspectionId, INSPECTION)).all();
    const out: Record<string, string> = {};
    for (const row of rows) {
        const data = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
        out[row.reportId ?? 'legacy'] = data['_default:roof:covering']?.notes;
    }
    return out;
}

beforeEach(async () => {
    const created = createTestDb();
    await setupSchema(created.sqlite);
    db = created.db;
    await db.insert(schema.tenants).values({
        id: TENANT, slug: 'addressed-tenant', status: 'active',
        deploymentMode: 'shared', tier: 'free', createdAt: new Date(),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    await db.insert(schema.inspections).values({
        id: INSPECTION, tenantId: TENANT, propertyAddress: '1 Addressed Way', date: '2026-12-25',
        templateSnapshot: { schemaVersion: 2, sections: [{ id: 'roof', items: [] }] },
        createdAt: new Date(), updatedAt: new Date(),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
});

describe('addressed report resolution', () => {
    it('resolves the named report, and the primary when none is named', async () => {
        await seedReports();
        expect(await resolveAddressedReport(db, TENANT, INSPECTION, SEWER)).toEqual({ id: SEWER, kind: 'ancillary' });
        expect(await resolveAddressedReport(db, TENANT, INSPECTION)).toEqual({ id: PRIMARY, kind: 'primary' });
        expect(await resolveAddressedReport(db, TENANT, INSPECTION, PRIMARY)).toEqual({ id: PRIMARY, kind: 'primary' });
    });

    it('answers null for a report that is not on this inspection, never a sibling', async () => {
        await seedReports();
        expect(await resolveAddressedReport(db, TENANT, INSPECTION, 'rep-elsewhere')).toBeNull();
        expect(await resolveAddressedReport(db, 'other-tenant', INSPECTION, SEWER)).toBeNull();
    });

    it('reads each report its own results row', async () => {
        await seedReports();
        expect((await resolveAddressedResultsRow(db, TENANT, INSPECTION, SEWER)).row?.id).toBe('res-sewer');
        expect((await resolveAddressedResultsRow(db, TENANT, INSPECTION)).row?.id).toBe('res-primary');
        expect((await resolveAddressedResultsRow(db, TENANT, INSPECTION, RADON)).row?.id).toBe('res-radon');
    });

    it('refuses a named report that is not on this inspection instead of reading the primary', async () => {
        await seedReports();
        await expect(resolveAddressedResultsRow(db, TENANT, INSPECTION, 'rep-elsewhere'))
            .rejects.toMatchObject({ status: 404 });
    });

    it('the legacy unscoped row is the primary report\'s, never an ancillary report\'s', async () => {
        await db.insert(schema.reports).values([
            { id: PRIMARY, tenantId: TENANT, inspectionId: INSPECTION, kind: 'primary', title: 'Inspection report', status: 'in_progress', createdAt: new Date() },
            { id: SEWER, tenantId: TENANT, inspectionId: INSPECTION, kind: 'ancillary', title: 'Sewer report', status: 'in_progress', createdAt: new Date() },
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ] as any);
        await db.insert(schema.inspectionResults).values({
            id: 'res-legacy', tenantId: TENANT, inspectionId: INSPECTION, reportId: null,
            data: finding('Legacy primary.'), lastSyncedAt: new Date(),
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any);
        expect((await resolveAddressedResultsRow(db, TENANT, INSPECTION)).row?.id).toBe('res-legacy');
        expect((await resolveAddressedResultsRow(db, TENANT, INSPECTION, SEWER)).row).toBeUndefined();
    });

    it('the addressed snapshot is the ancillary report\'s own, and the inspection\'s for the primary', async () => {
        await seedReports();
        const sewer = await resolveAddressedTemplateSnapshot(db, TENANT, INSPECTION, SEWER) as { sections: Array<{ id: string }> };
        expect(sewer.sections[0]?.id).toBe('sewer-section');
        const primary = await resolveAddressedTemplateSnapshot(db, TENANT, INSPECTION, PRIMARY) as { sections: Array<{ id: string }> };
        expect(primary.sections[0]?.id).toBe('roof');
        // A structure-less ancillary report inherits the inspection structure.
        const radon = await resolveAddressedTemplateSnapshot(db, TENANT, INSPECTION, RADON) as { sections: Array<{ id: string }> };
        expect(radon.sections[0]?.id).toBe('roof');
    });
});

describe('results batch writes one report only', () => {
    const patch = (notes: string) => [{ itemId: 'covering', sectionId: 'roof', field: 'notes' as const, value: notes }];

    it('writing the ancillary report leaves the primary and the other ancillary untouched', async () => {
        await seedReports();
        const out = await applyResultsBatch(db, INSPECTION, patch('Sewer edited.'), { tenantId: TENANT, reportId: SEWER });
        expect(out.applied).toBe(1);
        expect(await notesByReport()).toEqual({
            [PRIMARY]: 'Primary.',
            [SEWER]: 'Sewer edited.',
            [RADON]: 'Radon.',
        });
    });

    it('writing the primary (unnamed) leaves the ancillary reports untouched', async () => {
        await seedReports();
        await applyResultsBatch(db, INSPECTION, patch('Primary edited.'), { tenantId: TENANT });
        expect(await notesByReport()).toEqual({
            [PRIMARY]: 'Primary edited.',
            [SEWER]: 'Sewer.',
            [RADON]: 'Radon.',
        });
    });

    it('naming the primary explicitly writes the primary only', async () => {
        await seedReports();
        await applyResultsBatch(db, INSPECTION, patch('Primary named.'), { tenantId: TENANT, reportId: PRIMARY });
        expect(await notesByReport()).toEqual({
            [PRIMARY]: 'Primary named.',
            [SEWER]: 'Sewer.',
            [RADON]: 'Radon.',
        });
    });

    it('a named report that is not on this inspection is refused and writes nothing', async () => {
        await seedReports();
        await expect(applyResultsBatch(db, INSPECTION, patch('Nope.'), { tenantId: TENANT, reportId: 'rep-elsewhere' }))
            .rejects.toMatchObject({ status: 404 });
        expect(await notesByReport()).toEqual({
            [PRIMARY]: 'Primary.',
            [SEWER]: 'Sewer.',
            [RADON]: 'Radon.',
        });
    });

    it('creates the addressed report\'s row when it has none, keyed to that report', async () => {
        await db.insert(schema.reports).values([
            { id: PRIMARY, tenantId: TENANT, inspectionId: INSPECTION, kind: 'primary', title: 'Inspection report', status: 'in_progress', createdAt: new Date() },
            { id: SEWER, tenantId: TENANT, inspectionId: INSPECTION, kind: 'ancillary', title: 'Sewer report', status: 'in_progress', createdAt: new Date() },
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ] as any);
        await db.insert(schema.inspectionResults).values({
            id: 'res-primary', tenantId: TENANT, inspectionId: INSPECTION, reportId: PRIMARY,
            data: finding('Primary.'), lastSyncedAt: new Date(),
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any);
        await applyResultsBatch(db, INSPECTION, patch('Sewer first.'), { tenantId: TENANT, reportId: SEWER });
        expect(await notesByReport()).toEqual({
            [PRIMARY]: 'Primary.',
            [SEWER]: 'Sewer first.',
        });
    });
});
