/**
 * "Not a match" feedback: the admin summary over the unified
 * `recall_match_feedback` table (the one feedback store; reports are
 * written by POST /api/equipment/recall-feedback).
 *
 * When the matcher raises a notice the inspector can see does not apply,
 * that judgement is the highest-value signal for improving matching —
 * and it stays inside the tenant (self-hosted deployments report nothing
 * to anyone). The admin summary aggregates per notice: a notice dismissed
 * repeatedly is a candidate for a matching rule change (a model-family
 * prefix too broad, a brand alias colliding).
 *
 * Rows store brand/model/serial as recorded, so the summary normalizes
 * the model here for its distinct-model list; the source is read off the
 * notice id's `<source>:` prefix, which is how library ids are built.
 */
import { desc, eq, inArray } from 'drizzle-orm';
import {
    recallMatchFeedback, recalls,
    type RecallMatchFeedbackRow, type RecallSource,
} from '../db/schema/recall';
import type { AppDrizzle } from '../route-helpers';
import { normalizeModel } from './normalize';

export interface NotAMatchSummaryRow {
    recallId: string;
    source: RecallSource;
    /** Notice title when the library still carries it; else null. */
    title: string | null;
    dismissals: number;
    /** Distinct normalized models dismissed against this notice. */
    models: string[];
    lastDismissedAt: string;
}

function sourceOf(noticeId: string): RecallSource {
    return noticeId.startsWith('health_canada:') ? 'health_canada' : 'cpsc';
}

/**
 * Pure aggregation over feedback rows (newest first). `titles` maps
 * noticeId -> notice title for the rows the library still carries.
 */
function summarizeNotAMatch(
    rows: readonly RecallMatchFeedbackRow[],
    titles: ReadonlyMap<string, string>,
): NotAMatchSummaryRow[] {
    const byNotice = new Map<string, NotAMatchSummaryRow & { modelSet: Set<string> }>();
    for (const row of rows) {
        let entry = byNotice.get(row.noticeId);
        if (!entry) {
            entry = {
                recallId: row.noticeId,
                source: sourceOf(row.noticeId),
                title: titles.get(row.noticeId) ?? null,
                dismissals: 0,
                models: [],
                modelSet: new Set(),
                lastDismissedAt: row.createdAt.toISOString(),
            };
            byNotice.set(row.noticeId, entry);
        }
        entry.dismissals++;
        entry.modelSet.add(normalizeModel(row.model));
        if (row.createdAt.toISOString() > entry.lastDismissedAt) {
            entry.lastDismissedAt = row.createdAt.toISOString();
        }
    }
    return [...byNotice.values()]
        .map(({ modelSet, ...entry }) => ({
            ...entry, models: [...modelSet].sort(),
        }))
        .sort((a, b) => b.dismissals - a.dismissals
            || b.lastDismissedAt.localeCompare(a.lastDismissedAt));
}

/** The tenant's feedback summary for the admin surface, newest activity first. */
export async function notAMatchSummary(
    db: AppDrizzle, tenantId: string, limit = 500,
): Promise<NotAMatchSummaryRow[]> {
    // Aggregate every row first, then cap the summary: limiting the row
    // read would silently undercount dismissals once a workspace passes
    // the cap, and the counts are the signal this surface exists for.
    const rows = await db.select().from(recallMatchFeedback)
        .where(eq(recallMatchFeedback.tenantId, tenantId))
        .orderBy(desc(recallMatchFeedback.createdAt));
    const noticeIds = [...new Set(rows.map((r) => r.noticeId))];
    const titles = new Map<string, string>();
    for (let start = 0; start < noticeIds.length; start += 90) {
        const notices = await db.select({ id: recalls.id, title: recalls.title })
            .from(recalls)
            .where(inArray(recalls.id, noticeIds.slice(start, start + 90)));
        for (const notice of notices) titles.set(notice.id, notice.title);
    }
    return summarizeNotAMatch(rows, titles).slice(0, limit);
}
