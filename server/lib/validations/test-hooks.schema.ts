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
    // BCP 47 shape only; rendering reads the supported courtesy locale.
    locale: z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/).max(35),
    marker: z.string().min(1),
});
