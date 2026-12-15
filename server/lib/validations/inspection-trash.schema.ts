import { z } from '@hono/zod-openapi';

/** One inspection in the recycle bin, as the bin list returns it. */
export const TrashedInspectionSchema = z.object({
    id: z.string().describe('Inspection id.'),
    propertyAddress: z.string().describe('The address the inspection was for.'),
    date: z.string().describe('The inspection date as stored (YYYY-MM-DD).'),
    status: z.string().describe('The appointment status it had when it was deleted; restoring returns it unchanged.'),
    deletedAt: z.string().describe('When it was deleted (ISO instant).'),
    deletedByName: z.string().nullable().describe('Name of the person who deleted it, when that account still exists.'),
    purgeAt: z.string().describe('When it will be permanently purged if it is not restored first (ISO instant).'),
}).openapi('TrashedInspection');

export const TrashListDataSchema = z.object({
    inspections: z.array(TrashedInspectionSchema),
    retentionDays: z.number().int().describe('How long a deleted inspection stays restorable.'),
});
