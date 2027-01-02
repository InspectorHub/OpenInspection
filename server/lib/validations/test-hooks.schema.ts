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
    // Real BCP 47 tag; rendering reads the supported courtesy locale.
    locale: z.string().max(35).refine((v) => { try { return new Intl.Locale(v).language.length >= 2; } catch { return false; } }),
    marker: z.string().min(1),
});
