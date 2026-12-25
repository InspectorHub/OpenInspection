/**
 * Refuses a write to report CONTENT while the report is published (409 `REPORT_PUBLISHED`).
 *
 * The same route list as `editReports` (`isReportAuthoringPath`): what is report content for the capability is
 * report content for the lock. One list, so a route cannot be guarded by one and forgotten by the other, and
 * `tests/unit/inspections/report-lock-conformance.spec.ts` fails when a mutating route is neither in the list nor
 * explicitly allowed with a reason.
 *
 * Runs AFTER the capability guard, so a person who may not write reports still gets their 403 rather than a hint
 * about the report's state. Reads (GET/HEAD/OPTIONS) are never affected. The rule itself, and why a report being
 * edited again is not locked, are in `./report-lock`.
 *
 * Two writers are not HTTP routes under `/api/inspections/:id/` and check the same rule themselves: the offline
 * package import (`/api/client/import`, which names its inspections in the body) and the collaborative document
 * socket (`collab/ws`, which cannot answer a 409). See `docs/develop/native-clients.md`.
 */
import type { Context, MiddlewareHandler } from 'hono';
import type { OpenAPIHono } from '@hono/zod-openapi';
import { getDrizzle } from '../route-helpers';
import { assertReportContentWritable } from './report-lock';
import { isReportAuthoringPath } from './report-authoring-guard';
import type { HonoConfig } from '../../types/hono';

const INSPECTION_PATH = /^\/api\/inspections\/([^/]+)\//;
const REPORT_NARRATIVE_PATH = /\/reports\/([^/]+)\/narrative$/;
/** Writes that name their report in the body (`reportId`, absent = primary). */
const BODY_REPORT_PATH = /^\/api\/inspections\/[^/]+\/(?:template-snapshot|report-translation|results\/batch)$/;
/** Writes that name their report in the query (`?reportId=`, absent = primary): the collab document routes. The ticket route is not one — it only proves who is asking, and the socket it opens names its report itself. */
const QUERY_REPORT_PATH = /^\/api\/inspections\/[^/]+\/(?:collab\/(?!ticket$)|upload$|items\/[^/]+\/photos\/(?:reorder$|[^/]+\/(?:annotation|crop|detach|revert|move)$)|media\/attach$)/;

export const publishedReportLockGuard: MiddlewareHandler<HonoConfig> = Object.assign(
    async (c: Context<HonoConfig>, next: () => Promise<void>) => {
        const method = c.req.method;
        if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return next();
        const inspectionId = INSPECTION_PATH.exec(c.req.path)?.[1];
        const tenantId = c.get('tenantId');
        if (!inspectionId || !tenantId || !isReportAuthoringPath(c.req.path)) return next();
        // A ticket only proves who is asking; the socket it opens names and
        // locks its own report, so issuing one is never a content write.
        if (/\/collab\/ticket$/.test(c.req.path)) return next();
        // A narrative is written to ONE named report; a template-snapshot,
        // report-translation or results-batch write names its report in the
        // body and a collab document or photo annotation/crop write in the query (`reportId`, absent
        // = primary): the lock must answer for the report being written, or
        // a draft ancillary report is refused while the primary is
        // published and a published ancillary one slips through once the
        // primary reopens. Every other route addresses the inspection's
        // primary report. The body is read the way the statutory snapshot
        // guard reads it: `c.req.json()` caches, so the validator re-reads
        // the cache, and a body that is not JSON names no report and falls
        // to the primary, with the validator still answering for the
        // malformed body itself.
        let reportId = REPORT_NARRATIVE_PATH.exec(c.req.path)?.[1]
            ?? (QUERY_REPORT_PATH.test(c.req.path) ? c.req.query('reportId')?.trim() || undefined : undefined);
        if (!reportId && BODY_REPORT_PATH.test(c.req.path)) {
            const body: unknown = await c.req.json().catch(() => null);
            const raw = (body as { reportId?: unknown } | null)?.reportId;
            if (typeof raw === 'string' && raw.trim()) reportId = raw.trim();
        }
        await assertReportContentWritable(getDrizzle(c), tenantId, inspectionId, reportId);
        return next();
    },
    { publishedReportLockGuard: true as const },
);

/** Mount the lock right after the capability guard, ahead of the routers (the spec pins the order). */
export function registerPublishedReportLockGuard(app: OpenAPIHono<HonoConfig>): void {
    app.use('/api/inspections/*', publishedReportLockGuard);
}
