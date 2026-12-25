/**
 * #519 — apply a template to an existing inspection as a new report.
 *
 * The inspection is never overwritten: one inspection can carry several
 * reports, so applying creates an ancillary report. The SAVED template
 * schema is frozen onto that report (`reports.template_snapshot`, rating
 * standard embedded exactly as inspection creation freezes it) — the
 * template id pointer alone left rendering to read the inspection's
 * snapshot, so a report applied from template B showed template A's
 * checklist under B's title.
 */
import { and, eq } from 'drizzle-orm';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import { inspectionResults, reports, templates } from '../db/schema';
import { REPORT_STATUS } from '../status/report-status';
import { normalizeStoredJson } from '../stored-json';

export async function createReportFromTemplate(
    db: DrizzleD1Database,
    input: {
        tenantId: string;
        inspectionId: string;
        templateId: string;
        title?: string | undefined;
        /** Embeds the resolved rating standard into a snapshot copy. */
        embedStandard: (
            tenantId: string,
            templateId: string,
            schema: unknown,
            ratingSystemId: string | null,
        ) => Promise<unknown>;
    },
): Promise<string | null> {
    const { tenantId, inspectionId, templateId, title, embedStandard } = input;
    const tpl = await db.select({
        id: templates.id,
        schema: templates.schema,
        ratingSystemId: templates.ratingSystemId,
    }).from(templates)
        .where(and(eq(templates.id, templateId), eq(templates.tenantId, tenantId)))
        .get();
    if (!tpl) return null;

    const rawSchema = normalizeStoredJson(tpl.schema) ?? tpl.schema;
    const templateSnapshot = await embedStandard(tenantId, templateId, rawSchema, tpl.ratingSystemId);
    const reportId = crypto.randomUUID();
    const now = new Date();
    await db.insert(reports).values({
        id: reportId,
        tenantId,
        inspectionId,
        kind: 'ancillary',
        inspectionServiceId: null,
        templateId,
        title: title ?? 'Template report',
        status: REPORT_STATUS.IN_PROGRESS,
        createdAt: now,
        templateSnapshot,
    });
    // Findings are written by UPDATEing a results row keyed to this report;
    // without one the new report would read the primary report's findings.
    await db.insert(inspectionResults).values({
        id: crypto.randomUUID(),
        tenantId,
        inspectionId,
        reportId,
        data: {},
        lastSyncedAt: now,
    });
    return reportId;
}
