/**
 * Addressing one report of an inspection for a findings read or write.
 *
 * One order can deliver several documents, each with its own findings row
 * and its own template structure. A caller either names the report it means
 * or means the primary one; this module is where that resolution happens, so
 * no findings path selects by inspection alone and lands on a sibling.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import { inspectionResults, inspections, reports } from '../db/schema';
import { Errors } from '../errors';

/**
 * The report a findings read or write addresses: the one it names, or the
 * primary when it names none — the convention every inspection-addressed
 * route already follows. A named report that is not on this inspection (or
 * not in this tenant) answers null, never a sibling: opening or writing a
 * different deliverable than the one named is the cross-report corruption
 * this resolution exists to prevent. Null also when the inspection has no
 * primary report row yet; the caller decides whether that fails closed
 * (the collab document) or reads the legacy unscoped results row.
 */
export async function resolveAddressedReport<TSchema extends Record<string, unknown> = Record<string, never>>(
    db: DrizzleD1Database<TSchema>,
    tenantId: string,
    inspectionId: string,
    namedReportId?: string | null,
): Promise<{ id: string; kind: 'primary' | 'ancillary' } | null> {
    const row = await db.select({ id: reports.id, kind: reports.kind }).from(reports)
        .where(and(
            eq(reports.tenantId, tenantId),
            eq(reports.inspectionId, inspectionId),
            namedReportId ? eq(reports.id, namedReportId) : eq(reports.kind, 'primary'),
        ))
        .get();
    return row ?? null;
}

/**
 * The `inspection_results` row of the addressed report, with the report it
 * resolved to. The row is selected by `report_id`, never by inspection
 * alone: an inspection delivering several reports has one row per report,
 * and an inspection-keyed `.get()` returns whichever row the driver hands
 * over first.
 *
 * The one fallback is the legacy row that claims no report (`report_id`
 * NULL, written before reports existed): it is the PRIMARY report's
 * findings, so only a primary-addressed read may take it. An ancillary
 * report with no row of its own answers no row — its findings are empty,
 * not the primary's. A named report that is not on this inspection throws
 * 404 rather than falling back to the primary.
 */
export async function resolveAddressedResultsRow<TSchema extends Record<string, unknown> = Record<string, never>>(
    db: DrizzleD1Database<TSchema>,
    tenantId: string,
    inspectionId: string,
    namedReportId?: string | null,
): Promise<{
    report: { id: string; kind: 'primary' | 'ancillary' } | null;
    row: Omit<typeof inspectionResults.$inferSelect, 'ydocState'> | undefined;
}> {
    const report = await resolveAddressedReport(db, tenantId, inspectionId, namedReportId);
    if (namedReportId && !report) throw Errors.NotFound('Report not found');
    if (report) {
        // Projected without `ydoc_state`: callers read findings, and the
        // binary CRDT state can be the largest column on the row.
        const row = await db.select({
            id: inspectionResults.id,
            tenantId: inspectionResults.tenantId,
            inspectionId: inspectionResults.inspectionId,
            reportId: inspectionResults.reportId,
            data: inspectionResults.data,
            lastSyncedAt: inspectionResults.lastSyncedAt,
            ratingSystemId: inspectionResults.ratingSystemId,
            ratingSystemSnapshot: inspectionResults.ratingSystemSnapshot,
        }).from(inspectionResults)
            .where(and(
                eq(inspectionResults.tenantId, tenantId),
                eq(inspectionResults.inspectionId, inspectionId),
                eq(inspectionResults.reportId, report.id),
            ))
            .get();
        if (row || report.kind !== 'primary') return { report, row };
    }
    const legacy = await db.select({
        id: inspectionResults.id,
        tenantId: inspectionResults.tenantId,
        inspectionId: inspectionResults.inspectionId,
        reportId: inspectionResults.reportId,
        data: inspectionResults.data,
        lastSyncedAt: inspectionResults.lastSyncedAt,
        ratingSystemId: inspectionResults.ratingSystemId,
        ratingSystemSnapshot: inspectionResults.ratingSystemSnapshot,
    }).from(inspectionResults)
        .where(and(
            eq(inspectionResults.tenantId, tenantId),
            eq(inspectionResults.inspectionId, inspectionId),
            isNull(inspectionResults.reportId),
        ))
        .get();
    return { report, row: legacy };
}

/**
 * The template snapshot that shapes the addressed report's findings: an
 * ancillary report applied from its own template carries that structure on
 * its row and it wins; the primary report's structure is the inspection
 * snapshot, and an ancillary report with no structure of its own inherits
 * it. An unreadable report snapshot does not win — seeding a document from
 * a corrupt column would drop every finding key. Null when the inspection
 * itself is not there.
 */
export async function resolveAddressedTemplateSnapshot<TSchema extends Record<string, unknown> = Record<string, never>>(
    db: DrizzleD1Database<TSchema>,
    tenantId: string,
    inspectionId: string,
    reportId?: string | null,
): Promise<unknown> {
    const [inspection, report] = await Promise.all([
        db.select({ templateSnapshot: inspections.templateSnapshot }).from(inspections)
            .where(and(eq(inspections.tenantId, tenantId), eq(inspections.id, inspectionId)))
            .get(),
        reportId
            // Read as raw text: the column's JSON mode would reject a
            // malformed snapshot before the fallback below could apply.
            ? db.select({ kind: reports.kind, templateSnapshot: sql<string | null>`cast(${reports.templateSnapshot} as text)` }).from(reports)
                .where(and(
                    eq(reports.tenantId, tenantId),
                    eq(reports.inspectionId, inspectionId),
                    eq(reports.id, reportId),
                ))
                .get()
            : Promise.resolve(undefined),
    ]);
    if (report?.kind === 'ancillary') {
        const parsed = typeof report.templateSnapshot === 'string'
            ? safeParseJson(report.templateSnapshot)
            : report.templateSnapshot;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            && Array.isArray((parsed as { sections?: unknown }).sections)) {
            return parsed;
        }
    }
    return inspection?.templateSnapshot ?? null;
}

function safeParseJson(raw: string): unknown {
    try {
        return JSON.parse(raw) as unknown;
    } catch {
        return null;
    }
}
