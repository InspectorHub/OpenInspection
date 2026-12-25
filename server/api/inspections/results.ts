// Per-inspection results & editing sub-router: property facts, results,
// template snapshot, rating-system switch, recommendations aggregate,
// optimistic item-field patch, preflight gates, and batch result patches.
// Behavior-preserving extraction from inspections.ts — handler bodies + route
// definitions are byte-identical to the original (only their location changed).
import { createApiRouter } from '../../lib/openapi-router';
import { auditFromContext } from '../../lib/audit';
import { Errors } from '../../lib/errors';
import { resolvePcaNarrative } from '@core/field-ui/shared/pca-narrative';
import { aggregateAttachedRecommendations } from '../../lib/aggregate-recommendations';
import { findingsForUnit } from '@core/field-ui/shared/finding-key';
import { applyResultsBatch } from '../../services/inspection-results.service';
import { resolveAddressedResultsRow } from '../../lib/inspection/reports';
import { getDrizzle } from '../../lib/route-helpers';
import { parseResultData } from '../../lib/inspection/results-data';
import {
    getPropertyFactsRoute, updatePropertyFactsRoute, updatePcaNarrativeRoute, autofillPropertyFactsRoute, getResultsRoute, updateTemplateSnapshotRoute,
    switchRatingSystemRoute, aggregateRecommendationsRoute, preflightRoute, resultsBatchRoute,
} from './results-routes';
export { updatePropertyFactsRoute, updatePcaNarrativeRoute };


const app = createApiRouter();
app.openapi(getPropertyFactsRoute, async (c) => {
    const { id } = c.req.valid('param');
    const tenantId = c.get('tenantId');
    const facts = await c.var.services.inspection.getPropertyFacts(id, tenantId);
    return c.json({ success: true, data: facts }, 200);
});
app.openapi(updatePropertyFactsRoute, async (c) => {
    const { id } = c.req.valid('param');
    const tenantId = c.get('tenantId');
    const body = c.req.valid('json');
    const facts = await c.var.services.inspection.updatePropertyFacts(id, tenantId, body);
    auditFromContext(c, 'inspection.property_facts.update', 'inspection', {
        entityId: id,
        metadata: { fields: Object.keys(body) },
    });
    return c.json({ success: true, data: facts }, 200);
});
app.openapi(updatePcaNarrativeRoute, async (c) => {
    const { id } = c.req.valid('param');
    const tenantId = c.get('tenantId');
    const patch = c.req.valid('json');

    // Tenant-scoped lookup — mirrors the property-facts handler's
    // ownership guard, and gives us the stored pca_narrative object to
    // merge the patch onto.
    const { inspection } = await c.var.services.inspection.getInspection(id, tenantId);
    const stored = ((inspection as { pcaNarrative?: Record<string, string> | null }).pcaNarrative ?? {}) as Record<string, string>;
    const merged: Record<string, string> = { ...stored };
    for (const [k, v] of Object.entries(patch)) {
        if (typeof v === 'string') merged[k] = v;
    }

    await c.var.services.inspection.updatePcaNarrative(id, tenantId, merged);
    auditFromContext(c, 'inspection.pca_narrative.update', 'inspection', {
        entityId: id,
        metadata: { fields: Object.keys(patch) },
    });
    return c.json({ success: true, data: resolvePcaNarrative(merged) }, 200);
});
app.openapi(autofillPropertyFactsRoute, async (c) => {
    const { id } = c.req.valid('param');
    const tenantId = c.get('tenantId');
    const { addressString } = c.req.valid('json');

    // Tenant ownership guard — refuses cross-tenant lookups.
    await c.var.services.inspection.getInspection(id, tenantId);

    const result = await c.var.services.propertyLookup.lookup(addressString);
    auditFromContext(c, 'inspection.property_facts.autofill', 'inspection', {
        entityId: id,
        metadata: { source: result.source ?? 'manual_required', reason: result.reason },
    });

    return c.json({
        success: true as const,
        data: {
            facts:  result.data,
            source: result.source ?? ('manual_required' as const),
            ...(result.reason ? { reason: result.reason } : {}),
        },
    }, 200);
});
app.openapi(getResultsRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { scope, reportId } = c.req.valid('query');
    const db = getDrizzle(c);
    await c.var.services.inspection.getInspection(id, c.get('tenantId'));
    // The addressed report's findings (the named report, or the primary):
    // an inspection-keyed read returns whichever report row comes first.
    const { row: results } = await resolveAddressedResultsRow(db, c.get('tenantId'), id, reportId);
    // A row a photo mutation once wrote double-encoded reads back as a string; answer the map either way.
    const data = parseResultData<Record<string, unknown>>(results?.data);
    // Phase U — read-slice to one scope's findings when requested; no scope
    // ⇒ full map, unchanged. Write model (Yjs/DO) is untouched.
    const sliced = scope ? findingsForUnit(data, scope) : data;
    return c.json({ success: true, data: { results: sliced, resultId: results?.id ?? null } }, 200);
});
app.openapi(updateTemplateSnapshotRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { snapshot, reportId } = c.req.valid('json');
    await c.var.services.inspection.updateTemplateSnapshot(id, c.get('tenantId'), snapshot, reportId);
    auditFromContext(c, 'inspection.template_snapshot.update', 'inspection', {
        entityId: id,
        metadata: { sectionCount: snapshot.sections?.length ?? 0, ...(reportId ? { reportId } : {}) },
    });
    return c.json({ success: true }, 200);
});
app.openapi(switchRatingSystemRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { ratingSystemId, mode } = c.req.valid('json');
    const stats = await c.var.services.inspection.switchRatingSystem(id, c.get('tenantId'), ratingSystemId, mode);
    auditFromContext(c, 'inspection.rating_system.switch', 'inspection', {
        entityId: id,
        metadata: { ratingSystemId, mode, ...stats },
    });
    return c.json({ success: true, data: stats }, 200);
});
app.openapi(aggregateRecommendationsRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { reportId } = c.req.valid('query');
    const tenantId = c.get('tenantId') as string;

    const db = getDrizzle(c);
    const { row } = await resolveAddressedResultsRow(db, tenantId, id, reportId);
    const { items, totals } = aggregateAttachedRecommendations(parseResultData<Record<string, unknown>>(row?.data));
    return c.json({ success: true as const, data: { items, totals } }, 200);
});
app.openapi(preflightRoute, async (c) => {
    const { id } = c.req.valid('param');
    const tenantId = c.get('tenantId');
    if (!tenantId) throw Errors.Unauthorized('Missing tenant scope');
    const out = await c.var.services.inspection.computePreflight(id, tenantId);
    return c.json({ success: true as const, data: out }, 200);
});
app.openapi(resultsBatchRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { patches, reportId } = c.req.valid('json');
    const tenantId = c.get('tenantId');
    const user     = c.get('user') as { sub?: string } | undefined;
    const userId   = user?.sub;
    if (!userId) throw Errors.Unauthorized('Missing user identity');

    // Ownership guard — 404 on tenant mismatch keeps the existence-
    // enumeration leak closed.
    try {
        await c.var.services.inspection.getInspection(id, tenantId);
    } catch {
        throw Errors.NotFound('Inspection not found');
    }

    const db = getDrizzle(c);
    const data = await applyResultsBatch(db, id, patches, { tenantId, userId, ...(reportId ? { reportId } : {}) });
    auditFromContext(c, 'inspection.results_batch_patched', 'inspection', {
        entityId: id, metadata: { applied: data.applied, by: userId, ...(reportId ? { reportId } : {}) },
    });
    return c.json({ success: true as const, data }, 200);
});

/** Registration order. Drives the typed client; a test pins it to what `app` really registered. */
export const resultsRouteConfigs = [getPropertyFactsRoute, updatePropertyFactsRoute, updatePcaNarrativeRoute, autofillPropertyFactsRoute, getResultsRoute, updateTemplateSnapshotRoute, switchRatingSystemRoute, aggregateRecommendationsRoute, preflightRoute, resultsBatchRoute] as const;

export default app;
