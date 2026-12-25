import { z } from '@hono/zod-openapi';

/**
 * The `?reportId=` selector every addressed-report route shares: the report
 * being read or written, absent meaning the primary report. A report that is
 * not on the inspection answers 404, never the primary.
 */
export const addressedReportQuery = (describe: string) => z.object({
    reportId: z.string().trim().min(1).optional().describe(describe),
});
