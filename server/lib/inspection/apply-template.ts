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
import { and, eq, max } from 'drizzle-orm';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import { inspectionResults, reports, templates } from '../db/schema';
import { REPORT_STATUS } from '../../../packages/domain/src/status/report-status';
import { normalizeStoredJson } from '../stored-json';
import { stripRetiredTemplateKeys } from '../validations/template-retired-keys';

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

    // Strip retired settings (#523) from the frozen copy as well: ingress
    // stripping covers create/update/import, but a stored document that
    // predates the 2026-12-08 cleanup migration must not copy its retired
    // keys into every report applied from it.
    const rawSchema = stripRetiredTemplateKeys(normalizeStoredJson(tpl.schema) ?? tpl.schema).value;
    const templateSnapshot = await embedStandard(tenantId, templateId, rawSchema, tpl.ratingSystemId);
    // After the existing reports, not at the default 0 ahead of generated
    // reports carrying a positive order.
    const [{ nextOrder }] = await db.select({ nextOrder: max(reports.sortOrder) }).from(reports)
        .where(and(eq(reports.inspectionId, inspectionId), eq(reports.tenantId, tenantId)));
    const reportId = crypto.randomUUID();
    const now = new Date();
    // One batch: the report and its results row land together or not at all.
    // Findings are written by UPDATEing a results row keyed to this report;
    // without one the new report would read the primary report's findings,
    // and a report committed alone would be visible but uneditable, with a
    // retry minting a second one.
    await db.batch([
        db.insert(reports).values({
            id: reportId,
            tenantId,
            inspectionId,
            kind: 'ancillary',
            inspectionServiceId: null,
            templateId,
            title: title ?? 'Template report',
            status: REPORT_STATUS.IN_PROGRESS,
            createdAt: now,
            sortOrder: (nextOrder ?? -1) + 1,
            templateSnapshot,
        }),
        db.insert(inspectionResults).values({
            id: crypto.randomUUID(),
            tenantId,
            inspectionId,
            reportId,
            data: {},
            lastSyncedAt: now,
        }),
    ]);
    return reportId;
}
