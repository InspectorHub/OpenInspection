/**
 * #479 — `tenant_configs.nc_summary_statement`, the company wording for the
 * NC summary page (G.S. 143-151.58(a1)).
 *
 * NULL means "not configured" and the report renders the verbatim statute
 * text as the default. The field is writable only because it is declared on
 * `UpdateBrandingSchema` — the write allowlist is derived from that schema,
 * so the round-trip below is also the proof the column is reachable through
 * `POST /api/admin/branding` and through nothing else.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { eq } from 'drizzle-orm';
import * as schema from '../../../server/lib/db/schema';
import { tenantConfigs, tenants } from '../../../server/lib/db/schema';
import { createTestDb, setupSchema } from '../db';
import { BrandingService } from '../../../server/services/branding.service';
import { UpdateBrandingSchema } from '../../../server/lib/validations/admin/settings';
import { WRITABLE_TENANT_CONFIG_COLUMNS } from '../../../server/lib/tenant-config-write-policy';

import { lazyD1 } from '../helpers/d1-binding';
const testD1 = lazyD1();

const TENANT = '00000000-0000-0000-0000-000000000001';
const STATEMENT = 'This summary page is not the entire report. Read the complete report.';

describe('ncSummaryStatement branding round-trip', () => {
    let testDb: BetterSQLite3Database<typeof schema>;
    let branding: BrandingService;

    beforeEach(async () => {
        const fix = createTestDb();
        testDb = fix.db;
        await setupSchema(fix.sqlite);
        testD1.use(testDb);
        branding = new BrandingService(
            testD1.binding,
            undefined,
            { put: vi.fn().mockResolvedValue(undefined) } as unknown as R2Bucket,
        );
        await testDb.insert(tenants).values({
            id: TENANT, slug: 'acme', status: 'active',
            deploymentMode: 'shared', tier: 'free', createdAt: new Date(),
        });
    });

    async function storedStatement(): Promise<string | null | undefined> {
        const row = await testDb.select({ s: tenantConfigs.ncSummaryStatement })
            .from(tenantConfigs)
            .where(eq(tenantConfigs.tenantId, TENANT))
            .get();
        return row?.s;
    }

    it('is writable through updateBranding and reads back verbatim', async () => {
        await branding.updateBranding(TENANT, { ncSummaryStatement: STATEMENT });
        expect(await storedStatement()).toBe(STATEMENT);
    });

    it('clears back to null, which is what "not configured" means', async () => {
        await branding.updateBranding(TENANT, { ncSummaryStatement: STATEMENT });
        await branding.updateBranding(TENANT, { ncSummaryStatement: null });
        expect(await storedStatement()).toBeNull();
    });

    it('is declared on UpdateBrandingSchema, which is what makes it writable', () => {
        expect(WRITABLE_TENANT_CONFIG_COLUMNS.has('ncSummaryStatement')).toBe(true);
        expect(UpdateBrandingSchema.safeParse({ ncSummaryStatement: STATEMENT }).success).toBe(true);
    });

    it('refuses a statement longer than the 2000-character bound', () => {
        expect(UpdateBrandingSchema.safeParse({ ncSummaryStatement: 'x'.repeat(2001) }).success).toBe(false);
        expect(UpdateBrandingSchema.safeParse({ ncSummaryStatement: 'x'.repeat(2000) }).success).toBe(true);
    });
});
