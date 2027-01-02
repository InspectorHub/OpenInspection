/**
 * Admin → equipment recall library sync state and manual trigger.
 *
 * The library syncs itself daily (cron registry); these routes exist so an
 * operator can see the data date, the stored count and the last error, and
 * can nudge a chunk now — the standalone case where cron/queue bindings
 * are absent, and the first-sync case after an upgrade. Triggering is
 * idempotent and same-frame safe: the sync lock makes a second trigger a
 * no-op that returns current state, never an error storm, and each trigger
 * runs at most one bounded chunk inside the request's CPU budget. When a
 * queue is bound and more chunks are owed, the continuation is enqueued so
 * the chain finishes without further clicks.
 */
import { createRoute } from '@hono/zod-openapi';
import { createApiRouter } from '../../lib/openapi-router';
import { requireRole } from '../../lib/middleware/rbac';
import { getDrizzle } from '../../lib/route-helpers';
import { withMcpMetadata } from '../../lib/route-metadata-standards';
import {
    RecallFeedbackSummaryResponseSchema, RecallSyncResponseSchema,
    RecallSyncRunResponseSchema, RecallSyncSourceQuerySchema,
    RecallSyncSourcesResponseSchema,
} from '../../lib/validations/recall.schema';
import { readSyncState, runRecallSyncChunk } from '../../lib/recall/sync';
import { count, eq } from 'drizzle-orm';
import { runHealthCanadaSyncChunk } from '../../lib/recall/health-canada-sync';
import { HEALTH_CANADA_ATTRIBUTION } from '../../lib/recall/health-canada';
import { notAMatchSummary } from '../../lib/recall/feedback';
import { getTenantId } from '../../lib/route-helpers';
import {
    recallMatchFeedback, type RecallSource, type RecallSyncStateRow,
} from '../../lib/db/schema/recall';
import {
    HEALTH_CANADA_SYNC_JOB_KEY, RECALL_SYNC_JOB_KEY,
} from '../../cron/jobs/recall';
import { logger } from '../../lib/logger';

const STALE_AFTER_MS = 3 * 24 * 60 * 60 * 1000;

function summarize(
    state: RecallSyncStateRow | null, nowMs: number,
    source: RecallSource = 'cpsc', feedbackCount = 0,
) {
    return {
        source,
        attribution: source === 'health_canada' ? HEALTH_CANADA_ATTRIBUTION : null,
        lastSuccessAt: state?.lastSuccessAt?.toISOString() ?? null,
        lastPublishCursor: state?.lastPublishCursor?.toISOString() ?? null,
        recordCount: state?.recordCount ?? 0,
        lastError: state?.lastError ?? null,
        syncing: !!state?.lockToken
            && !!state.lockExpiresAt && state.lockExpiresAt.getTime() > nowMs,
        continuation: !!state?.continuationJson,
        lastReconciledAt: state?.lastReconciledAt?.toISOString() ?? null,
        stale: !state?.lastSuccessAt
            || nowMs - state.lastSuccessAt.getTime() > STALE_AFTER_MS,
        feedbackCount,
    };
}

const getRecallSyncRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/recall-sync',
    tags: ['admin'],
    summary: 'Recall library sync state',
    middleware: [requireRole('owner', 'manager')] as const,
    responses: {
        200: {
            content: { 'application/json': { schema: RecallSyncResponseSchema } },
            description: 'Sync state summary',
        },
    },
    operationId: 'getRecallSyncState',
    description: 'Reports the equipment recall library sync state: last successful sync (or seed snapshot) date, publish cursor, stored notice count, last error, whether a chunk is running or owed, whether the data is stale, and how many not-a-match reports this workspace has recorded. Owner or manager.',
}, { scopes: ['admin'], tier: 'extended' }));

const runRecallSyncRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/recall-sync/run',
    tags: ['admin'],
    summary: 'Run one recall sync chunk now',
    middleware: [requireRole('owner', 'manager')] as const,
    request: { query: RecallSyncSourceQuerySchema },
    responses: {
        200: {
            content: { 'application/json': { schema: RecallSyncRunResponseSchema } },
            description: 'State after the triggered chunk',
        },
    },
    operationId: 'runRecallSync',
    description: 'Triggers one bounded recall-library sync chunk immediately instead of waiting for the daily job. Idempotent: triggering while a sync holds the lock returns current state unchanged. When more chunks are owed and a cron queue is bound, the continuation is enqueued. Owner or manager.',
}, { scopes: ['admin'], tier: 'extended' }));

const getRecallSyncSourcesRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/recall-sync/sources',
    tags: ['admin'],
    summary: 'Recall library sync state per source',
    middleware: [requireRole('owner', 'manager')] as const,
    responses: {
        200: {
            content: { 'application/json': { schema: RecallSyncSourcesResponseSchema } },
            description: 'CPSC and Health Canada sync states, with licence attribution',
        },
    },
    operationId: 'getRecallSyncSources',
    description: 'Reports both recall library sources (CPSC and Health Canada) with data dates, counts, errors and the Open Government Licence – Canada attribution for Health Canada notices, plus the workspace not-a-match feedback aggregated per notice. Owner or manager.',
}, { scopes: ['admin'], tier: 'extended' }));

const getRecallFeedbackRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/recall-feedback',
    tags: ['admin'],
    summary: 'Recall not-a-match feedback summary',
    middleware: [requireRole('owner', 'manager')] as const,
    responses: {
        200: {
            content: { 'application/json': { schema: RecallFeedbackSummaryResponseSchema } },
            description: 'Feedback aggregated per notice',
        },
    },
    operationId: 'getRecallFeedbackSummary',
    description: 'Aggregates inspector not-a-match feedback per recall notice for this workspace, most dismissed first, so matching rules can be improved from real false positives. Tenant-local. Owner or manager.',
}, { scopes: ['admin'], tier: 'extended' }));

const app = createApiRouter();
app.openapi(getRecallSyncRoute, async (c) => {
    const db = getDrizzle(c);
    const state = await readSyncState(db);
    const [feedback] = await db.select({ value: count() }).from(recallMatchFeedback)
        .where(eq(recallMatchFeedback.tenantId, c.get('tenantId')));
    return c.json({
        success: true as const,
        data: summarize(state, Date.now(), 'cpsc', feedback.value),
    }, 200);
});
app.openapi(runRecallSyncRoute, async (c) => {
    const { source } = c.req.valid('query');
    const db = getDrizzle(c);
    const result = source === 'health_canada'
        ? await runHealthCanadaSyncChunk({ db })
        : await runRecallSyncChunk({ db });
    if (result.more && c.env.CRON_QUEUE) {
        try {
            await c.env.CRON_QUEUE.send({
                job: source === 'health_canada'
                    ? HEALTH_CANADA_SYNC_JOB_KEY : RECALL_SYNC_JOB_KEY,
                cursor: 'continue', hop: 0,
            });
        } catch (err) {
            // The continuation state is persisted; the daily tick or another
            // trigger resumes it. A queue hiccup must not fail the request
            // that already did its chunk.
            logger.warn('recall sync continuation enqueue failed; state is persisted', {
                error: err instanceof Error ? err.message : String(err),
            });
        }
    }
    const [feedback] = await db.select({ value: count() })
        .from(recallMatchFeedback)
        .where(eq(recallMatchFeedback.tenantId, c.get('tenantId')));
    return c.json({
        success: true as const,
        data: {
            state: summarize(result.state, Date.now(), source, feedback.value),
            processed: result.processed,
            examined: result.examined,
            elapsedMs: Math.round(result.elapsedMs * 100) / 100,
            more: result.more,
            locked: result.locked,
            error: result.error,
        },
    }, 200);
});

app.openapi(getRecallSyncSourcesRoute, async (c) => {
    const db = getDrizzle(c);
    const [cpsc, healthCanada, feedback, feedbackRows] = await Promise.all([
        readSyncState(db), readSyncState(db, 'health_canada'),
        notAMatchSummary(db, getTenantId(c)),
        db.select({ value: count() }).from(recallMatchFeedback)
            .where(eq(recallMatchFeedback.tenantId, getTenantId(c))),
    ]);
    const nowMs = Date.now();
    // The workspace total, on both source objects: feedback is recorded
    // per notice across sources, and a hardcoded 0 here read as "no
    // inspector ever reported a false match".
    const feedbackCount = feedbackRows[0]?.value ?? 0;
    return c.json({
        success: true as const,
        data: {
            cpsc: summarize(cpsc, nowMs, 'cpsc', feedbackCount),
            healthCanada: summarize(healthCanada, nowMs, 'health_canada', feedbackCount),
            feedback,
        },
    }, 200);
});
app.openapi(getRecallFeedbackRoute, async (c) => {
    const notices = await notAMatchSummary(getDrizzle(c), getTenantId(c));
    return c.json({ success: true as const, data: { notices } }, 200);
});

/** Registration order. Drives the typed client; a test pins it to what `app` really registered. */
export const adminRecallSyncRouteConfigs = [
    getRecallSyncRoute,
    runRecallSyncRoute,
    getRecallSyncSourcesRoute,
    getRecallFeedbackRoute,
] as const;

export default app;
