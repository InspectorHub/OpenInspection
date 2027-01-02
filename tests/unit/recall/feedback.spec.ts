/**
 * Not-a-match feedback storage: tenant-scoped rows the admin count reads.
 * The route takes tenant and inspector from the verified session; what is
 * pinned here is the table the migration creates and the count query's
 * tenant isolation.
 */
import { describe, it, expect } from 'vitest';
import { count, eq } from 'drizzle-orm';
import { createTestDb } from '../db';
import { recallMatchFeedback } from '../../../server/lib/db/schema/recall';
import { RecallFeedbackRequestSchema } from '../../../server/lib/validations/recall.schema';

describe('recall not-a-match feedback', () => {
    it('stores reports per tenant and counts only the asking tenant', async () => {
        const { db } = createTestDb();
        await db.insert(recallMatchFeedback).values([
            {
                id: 'fb-1', tenantId: 'tenant-a', userId: 'user-1',
                noticeId: 'cpsc:9770', brand: 'Acme', model: 'WH-50',
                serial: 'S123', createdAt: new Date(),
            },
            {
                id: 'fb-2', tenantId: 'tenant-b', userId: 'user-2',
                noticeId: 'cpsc:9770', brand: 'Acme', model: 'WH-50',
                serial: null, createdAt: new Date(),
            },
        ]);
        const [row] = await db.select({ value: count() }).from(recallMatchFeedback)
            .where(eq(recallMatchFeedback.tenantId, 'tenant-a'));
        expect(row.value).toBe(1);
    });

    it('validates the report body without a tenant field', () => {
        expect(RecallFeedbackRequestSchema.parse({
            noticeId: 'cpsc:9770', brand: 'Acme', model: 'WH-50',
        })).toEqual({ noticeId: 'cpsc:9770', brand: 'Acme', model: 'WH-50' });
        expect(() => RecallFeedbackRequestSchema.parse({
            noticeId: '', brand: 'Acme', model: 'WH-50',
        })).toThrow();
    });
});
