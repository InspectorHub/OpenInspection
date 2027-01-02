import { z } from 'zod';

/** Input schemas for the test-only hooks (server/api/test-hooks.ts). */
export const TestHookLastEmailQuerySchema = z.object({
    to: z.string().min(1),
});

export const TestHookCalendarConnectionSchema = z.object({
    id: z.string().min(1),
    tenantId: z.string().min(1),
    userId: z.string().min(1),
    capability: z.enum(['availability_read', 'events_read_write']),
    credentialsEnc: z.string().min(1),
    credentialsDekEnc: z.string().min(1),
});

export const TestHookReportTranslationSchema = z.object({
    inspectionId: z.string().min(1),
    locale: z.string().min(1),
    marker: z.string().min(1),
});
