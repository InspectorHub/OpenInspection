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
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import {
    recallMatchFeedback, recalls,
    type RecallSource,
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

/** The tenant's feedback summary for the admin surface, newest activity first. */
export async function notAMatchSummary(
    db: AppDrizzle, tenantId: string, limit = 500,
): Promise<NotAMatchSummaryRow[]> {
    // Aggregate in SQL, capped at the summary limit: loading every
    // feedback row to count in memory grows without bound, and the
    // counts are the signal this surface exists for.
    const aggregates = await db.select({
        noticeId: recallMatchFeedback.noticeId,
        dismissals: sql<number>`count(*)`,
        lastDismissedAt: sql<number>`max(${recallMatchFeedback.createdAt})`,
    }).from(recallMatchFeedback)
        .where(eq(recallMatchFeedback.tenantId, tenantId))
        .groupBy(recallMatchFeedback.noticeId)
        .orderBy(
            desc(sql`count(*)`),
            desc(sql`max(${recallMatchFeedback.createdAt})`),
        )
        .limit(limit);
    if (aggregates.length === 0) return [];
    const noticeIds = aggregates.map((row) => row.noticeId);
    const titles = new Map<string, string>();
    const modelsByNotice = new Map<string, Set<string>>();
    for (let start = 0; start < noticeIds.length; start += 90) {
        const chunk = noticeIds.slice(start, start + 90);
        const notices = await db.select({ id: recalls.id, title: recalls.title })
            .from(recalls)
            .where(inArray(recalls.id, chunk));
        for (const notice of notices) titles.set(notice.id, notice.title);
        const modelRows = await db.selectDistinct({
            noticeId: recallMatchFeedback.noticeId,
            model: recallMatchFeedback.model,
        }).from(recallMatchFeedback)
            .where(and(
                eq(recallMatchFeedback.tenantId, tenantId),
                inArray(recallMatchFeedback.noticeId, chunk),
            ));
        for (const row of modelRows) {
            const set = modelsByNotice.get(row.noticeId) ?? new Set<string>();
            set.add(normalizeModel(row.model));
            modelsByNotice.set(row.noticeId, set);
        }
    }
    return aggregates.map((row) => ({
        recallId: row.noticeId,
        source: sourceOf(row.noticeId),
        title: titles.get(row.noticeId) ?? null,
        dismissals: Number(row.dismissals),
        models: [...(modelsByNotice.get(row.noticeId) ?? [])].sort(),
        lastDismissedAt: new Date(Number(row.lastDismissedAt)).toISOString(),
    }));
}
