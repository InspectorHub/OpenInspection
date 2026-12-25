/**
 * Refuse structural edits to a template the platform supplies.
 *
 * WHY THIS RUNS BEFORE THE BODY VALIDATOR, AND NOT INSIDE THE HANDLER. The
 * realistic client shape is: fetch the template, change one thing, send the
 * whole document back. The statutory declaration rides along in that body, and
 * the tenant schema is `.strict()` — so left alone, zod answers first and
 * answers `unrecognized_keys`. That tells an inspector the software does not
 * recognise one of its own fields, when the true answer is that this template
 * belongs to the platform and its structure is not theirs to change.
 *
 * ⚠️ THE `.strict()` IS NOT THE PROBLEM AND MUST NOT BE RELAXED. It is the
 * closed door that stops a declaration being smuggled in on a template a
 * workspace authors. This middleware exists so that the door has a sign on it,
 * not so the door can be opened.
 *
 * The stored row is what is consulted, never the submitted body — a caller that
 * simply omits the declaration from the payload must not thereby acquire the
 * right to edit the template.
 */
import type { Context, MiddlewareHandler } from 'hono';
import { eq, and } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { templates, inspections, reports } from '../db/schema';
import { Errors } from '../errors';
import type { HonoConfig } from '../../types/hono';

/** The one sentence a workspace sees. It names the owner and the consequence,
 *  and deliberately says nothing about keys, schemas or validation. */
const STATUTORY_TEMPLATE_READ_ONLY =
    'This template produces an official form and is supplied with the software, '
    + 'so its structure is read-only. Duplicate it to build your own version.';

/**
 * Takes `unknown` on purpose. The column is declared as text on one table and
 * as json mode on another, so what arrives is a string in one case and an
 * already-parsed object in the other. Narrowing here keeps both callers honest
 * instead of putting a cast at each call site.
 */
function parseStoredSnapshot(raw: unknown): unknown {
    if (typeof raw !== 'string') return raw;
    try {
        return JSON.parse(raw) as unknown;
    } catch {
        return null;
    }
}

/** Does this stored template declare that it produces a statutory form? */
function declaresStatutoryForm(raw: unknown): boolean {
    if (raw === null || raw === undefined) return false;
    const parsed = parseStoredSnapshot(raw);
    // A row we cannot parse is not a row we can call platform-supplied.
    // Let the ordinary path deal with it rather than refusing on a guess.
    if (typeof parsed !== 'object' || parsed === null) return false;
    const declaration = (parsed as { statutoryForm?: unknown }).statutoryForm;
    return declaration !== undefined && declaration !== null;
}

/**
 * Does this stored snapshot carry a structure of its own?
 *
 * Mirrors the render choice (`preferReportTemplateSnapshot`): only an object
 * with a `sections` array wins over the inspection snapshot. Anything else —
 * null on a service-generated ancillary report, or an unreadable value —
 * renders the inspection's structure, so that inherited structure is the
 * one a structural edit would in effect replace.
 */
function hasOwnStructure(raw: unknown): boolean {
    const parsed = parseStoredSnapshot(raw);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
        && Array.isArray((parsed as { sections?: unknown }).sections);
}

/**
 * Guards a route whose `id` param names a template.
 *
 * Tenant-scoped: the id comes from the path but the row is fetched with the
 * `tenantId` from the verified session, so this can never read — or refuse on
 * the basis of — another workspace's template.
 */
export function refuseStatutoryTemplateEdit(): MiddlewareHandler<HonoConfig> {
    return async (c: Context<HonoConfig>, next) => {
        const id = c.req.param('id');
        const tenantId = c.get('tenantId');
        if (!id || !tenantId) return next();

        const row = await drizzle(c.env.DB)
            .select({ schema: templates.schema })
            .from(templates)
            .where(and(eq(templates.id, id), eq(templates.tenantId, tenantId)))
            .get();

        if (row && declaresStatutoryForm(row.schema)) {
            throw Errors.Forbidden(STATUTORY_TEMPLATE_READ_ONLY);
        }
        return next();
    };
}

/**
 * The same rule, on the snapshot a structural edit is about to replace.
 *
 * The editor does structural edits against a stored snapshot and PATCHes the
 * whole document back. `stripRuntimeKeys` rebuilds sections and items from
 * allowlists but does NOT filter top-level keys, so a declaration on that
 * snapshot survives the round trip and reaches the same `.strict()` schema
 * — and produces the same unhelpful `unrecognized_keys`.
 *
 * WHICH stored snapshot depends on the body (#519): with a `reportId` naming
 * an ancillary report that carries its own structure, the write replaces
 * THAT report's snapshot, so that is the row whose declaration decides — an
 * official form applied to an ordinary inspection is protected, and an
 * ordinary applied report on a statutory inspection stays editable. An
 * ancillary report with NO structure of its own (service-generated reports
 * share the inspection's) renders the inspection snapshot, so the inherited
 * copy decides there: letting the write through on the report's empty
 * column would let a caller replace the rendered official form with an
 * ordinary snapshot of their own. Without a `reportId` — or naming the
 * primary report, whose structure is the inspection snapshot — the
 * inspection copy likewise decides. Checking the inspection copy
 * unconditionally would get the applied-report cases wrong, one of them
 * fail-open.
 *
 * The body is read here, ahead of the validator, for the same reason the
 * guard itself runs there. `c.req.json()` caches its result, so the
 * downstream validator re-reads the cache rather than a consumed stream; a
 * body that is not JSON, or whose `reportId` is not a non-empty string,
 * names no report and falls to the inspection check, and the validator
 * still answers for the malformed body itself. A `reportId` naming no
 * report on this inspection also passes through: the handler refuses it
 * as not found, and refusing here on the inspection's declaration would
 * block (and describe) a report that is not being edited.
 */
export function refuseStatutorySnapshotEdit(): MiddlewareHandler<HonoConfig> {
    return async (c: Context<HonoConfig>, next) => {
        const id = c.req.param('id');
        const tenantId = c.get('tenantId');
        if (!id || !tenantId) return next();

        const db = drizzle(c.env.DB);
        const body: unknown = await c.req.json().catch(() => null);
        const rawReportId = (body as { reportId?: unknown } | null)?.reportId;
        const reportId = typeof rawReportId === 'string' && rawReportId.trim()
            ? rawReportId.trim()
            : undefined;

        if (reportId) {
            const report = await db
                .select({ kind: reports.kind, snapshot: reports.templateSnapshot })
                .from(reports)
                .where(and(
                    eq(reports.id, reportId),
                    eq(reports.inspectionId, id),
                    eq(reports.tenantId, tenantId),
                ))
                .get();
            if (report && report.kind !== 'primary') {
                if (declaresStatutoryForm(report.snapshot)) {
                    throw Errors.Forbidden(STATUTORY_TEMPLATE_READ_ONLY);
                }
                if (hasOwnStructure(report.snapshot)) return next();
                // No structure of its own: fall through to the inherited
                // inspection snapshot this report renders.
            }
            if (!report) return next();
            // Primary, or an ancillary report inheriting the inspection
            // structure: fall through to the inspection snapshot, which is
            // the structure the edit in effect replaces.
        }

        const row = await db
            .select({ snapshot: inspections.templateSnapshot })
            .from(inspections)
            .where(and(eq(inspections.id, id), eq(inspections.tenantId, tenantId)))
            .get();

        // A json-mode column, so this arrives parsed rather than as text --
        // which `declaresStatutoryForm` handles, so both guards answer the
        // question the same way.
        if (declaresStatutoryForm(row?.snapshot)) {
            throw Errors.Forbidden(STATUTORY_TEMPLATE_READ_ONLY);
        }
        return next();
    };
}
