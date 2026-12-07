/**
 * #479 — the `ncSummary` payload (`getReportData`) and what it does to the
 * report's content hash.
 *
 * The opt-in lives on the template SNAPSHOT (the report reads the snapshot,
 * never the live template) and the statement is read live from tenant config,
 * so both changes must invalidate a cached PDF: the hash is computed over the
 * payload `getReportData` builds, and a stale cached PDF must never serve a
 * report whose first page changed.
 *
 * The statement is also `authoritative_english` in the span register: it must
 * never reach a translation span, while the finding prose still does (the
 * positive control — a segmenter returning nothing would pass the exclusion
 * alone).
 */
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { lazyD1 } from '../helpers/d1-binding';
const testD1 = lazyD1();
import { createTestDb, setupSchema } from '../db';
import * as schema from '../../../server/lib/db/schema';
import { InspectionReportService } from '../../../server/services/inspection/inspection-report.service';
import { segmentReport } from '../../../server/lib/translation/segment-report';

const TENANT = 't-nc';
const INSPECTION = 'insp-nc';
const STATEMENT = 'Our company summary wording for North Carolina clients.';

const baseSchema = (extra: Record<string, unknown> = {}) => ({
    schemaVersion: 2,
    ...extra,
    sections: [{
        id: 'roof',
        title: 'Roof',
        items: [{
            id: 'covering',
            label: 'Roof covering',
            type: 'rich',
            tabs: {
                information: [],
                limitations: [],
                defects: [
                    { id: 'd1', title: 'Displaced flashing', category: 'safety', comment: 'Flashing is displaced.', photos: [], default: true },
                ],
            },
        }],
    }],
});

let service: InspectionReportService;
let db: ReturnType<typeof createTestDb>['db'];

beforeAll(async () => {
    const fix = createTestDb();
    db = fix.db;
    await setupSchema(fix.sqlite);
    testD1.use(db);

    await db.insert(schema.tenants).values({
        id: TENANT, slug: 'nc-tenant', status: 'active',
        deploymentMode: 'shared', tier: 'free', createdAt: new Date(),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);

    await db.insert(schema.templates).values({
        id: 'tpl-nc', tenantId: TENANT, name: 'NC template',
        createdAt: new Date(), updatedAt: new Date(),
        schema: baseSchema(),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);

    await db.insert(schema.inspections).values({
        id: INSPECTION, tenantId: TENANT, templateId: 'tpl-nc',
        templateSnapshot: baseSchema(),
        createdAt: new Date(), updatedAt: new Date(),
        propertyAddress: '1 Main St', date: '2026-08-24', status: 'completed',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);

    await db.insert(schema.inspectionResults).values({
        id: 'res-nc', tenantId: TENANT, inspectionId: INSPECTION,
        createdAt: new Date(), updatedAt: new Date(), lastSyncedAt: new Date(),
        data: {
            '_default:roof:covering': {
                rating: 'Defect',
                tabs: { defects: [{ cannedId: 'd1', included: true }] },
            },
        },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);

    service = new InspectionReportService(testD1.binding);
});

// The tests below mutate the shared fixture (the snapshot opt-ins, the
// tenant-config statement), so each one sets up what it asserts about:
// the shuffled CI step reorders tests inside a file, and a test that only
// passes because an earlier test opted the snapshot in fails there.
beforeEach(async () => {
    await db.update(schema.inspections)
        .set({ templateSnapshot: baseSchema() })
        .where(eq(schema.inspections.id, INSPECTION));
    await db.delete(schema.tenantConfigs).where(eq(schema.tenantConfigs.tenantId, TENANT));
});

describe('ncSummary report payload', () => {
    it('is off with no statement when the template does not opt in', async () => {
        const data = await service.getReportData(INSPECTION, TENANT, (k) => k);
        expect(data.ncSummary).toEqual({ enabled: false, statement: null });
    });

    it('enables when the snapshot opts in, and the hash changes with it', async () => {
        const before = await service.getReportContentHash(INSPECTION, TENANT);
        await db.update(schema.inspections)
            .set({ templateSnapshot: baseSchema({ ncSummary: true }) })
            .where(eq(schema.inspections.id, INSPECTION));
        const data = await service.getReportData(INSPECTION, TENANT, (k) => k);
        expect(data.ncSummary).toEqual({ enabled: true, statement: null });
        const after = await service.getReportContentHash(INSPECTION, TENANT);
        expect(after).not.toBe(before);
    });

    it('reads the company statement live from tenant config, and the hash changes with it', async () => {
        await db.update(schema.inspections)
            .set({ templateSnapshot: baseSchema({ ncSummary: true }) })
            .where(eq(schema.inspections.id, INSPECTION));
        const before = await service.getReportContentHash(INSPECTION, TENANT);
        await db.insert(schema.tenantConfigs).values({
            tenantId: TENANT, ncSummaryStatement: STATEMENT, updatedAt: new Date(),
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any);
        const data = await service.getReportData(INSPECTION, TENANT, (k) => k);
        expect(data.ncSummary).toEqual({ enabled: true, statement: STATEMENT });
        expect(await service.getReportContentHash(INSPECTION, TENANT)).not.toBe(before);
    });

    it('never sends the statement to translation, while finding prose still goes', async () => {
        await db.update(schema.inspections)
            .set({ templateSnapshot: baseSchema({ ncSummary: true }) })
            .where(eq(schema.inspections.id, INSPECTION));
        await db.insert(schema.tenantConfigs).values({
            tenantId: TENANT, ncSummaryStatement: STATEMENT, updatedAt: new Date(),
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any);
        const data = await service.getReportData(INSPECTION, TENANT, (k) => k);
        const joined = segmentReport(data).map((s) => s.text).join('\n');
        expect(joined).not.toContain(STATEMENT);
        expect(joined).toContain('Flashing is displaced.');
    });
});

describe('summaryPage report payload (#556)', () => {
    it('is off when the template does not opt in', async () => {
        const data = await service.getReportData(INSPECTION, TENANT, (k) => k);
        expect(data.summaryPage).toEqual({ enabled: false });
    });

    it('enables when the snapshot opts in, and the hash changes with it', async () => {
        const before = await service.getReportContentHash(INSPECTION, TENANT);
        await db.update(schema.inspections)
            .set({ templateSnapshot: baseSchema({ summaryPage: true }) })
            .where(eq(schema.inspections.id, INSPECTION));
        const data = await service.getReportData(INSPECTION, TENANT, (k) => k);
        expect(data.summaryPage).toEqual({ enabled: true });
        const after = await service.getReportContentHash(INSPECTION, TENANT);
        expect(after).not.toBe(before);
    });

    it('carries both opt-ins independently — the payload does not pick a winner', async () => {
        await db.update(schema.inspections)
            .set({ templateSnapshot: baseSchema({ ncSummary: true, summaryPage: true }) })
            .where(eq(schema.inspections.id, INSPECTION));
        const data = await service.getReportData(INSPECTION, TENANT, (k) => k);
        expect(data.ncSummary.enabled).toBe(true);
        expect(data.summaryPage).toEqual({ enabled: true });
    });
});
