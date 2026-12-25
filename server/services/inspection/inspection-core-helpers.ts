/**
 * Standalone helpers for `InspectionCoreService`, split out for line-count
 * reasons. Each takes the handle it reads as a parameter (the same shape the
 * class methods read off `this`) and the class keeps a thin delegating method
 * so every existing `this.core.x()` call site keeps working unchanged.
 */
import { drizzle } from 'drizzle-orm/d1';
import { eq, and, inArray } from 'drizzle-orm';
import { inspections, tenantConfigs } from '../../lib/db/schema';
import { resolveAgentRepairAccess, type AgentRepairAccess } from '../../lib/people/agent-repair-access';
import { contacts } from '../../lib/db/schema/contact';
import { Errors } from '../../lib/errors';
import { computePreflightFromData } from '../../lib/preflight';
import { resolveAddressedResultsRow } from '../../lib/inspection/reports';
import type { ScopedDB } from '../../lib/db/scoped';

/** The Drizzle handle `InspectionSubService.getDrizzle()` returns. */
export type CoreDrizzle = ReturnType<typeof drizzle>;

/**
 * Guard: every non-null id in `ids` must be a `contacts` row that belongs
 * to `tenantId`. Throws BadRequest for the first id that fails — preventing
 * cross-tenant contact/agent references from being persisted (D1 does not
 * enforce FK constraints at runtime, so this is the application-layer gate).
 * IA-35 / IA-73 — the tenant's policy for whether agents may act on the
 * repair request list (`off` / `read` / `readwrite`). Stored in the
 * inspectionPrefs JSON; absent → `read` (DEFAULT_AGENT_REPAIR_ACCESS).
 */
export async function resolveAgentRepairAccessForTenant(db: CoreDrizzle, tenantId: string): Promise<AgentRepairAccess> {
    const row = await db.select({ prefs: tenantConfigs.inspectionPrefs })
        .from(tenantConfigs)
        .where(eq(tenantConfigs.tenantId, tenantId))
        .get();
    // Shared with the agent portal, which decides what to OFFER from the
    // same answer this enforces.
    return resolveAgentRepairAccess(row?.prefs);
}

/**
 * Called in createInspection before the inspections insert.
 */
export async function assertContactsBelongToTenant(db: CoreDrizzle, tenantId: string, ids: Array<string | null | undefined>) {
    const want = ids.filter((x): x is string => !!x);
    if (!want.length) return;
    const found = await db.select({ id: contacts.id }).from(contacts)
        .where(and(eq(contacts.tenantId, tenantId), inArray(contacts.id, want))).all();
    const ok = new Set(found.map(r => r.id as string));
    for (const id of want) if (!ok.has(id)) throw Errors.BadRequest('Unknown contact for this workspace');
}

/**
 * Design System 0520 subsystem E P1.2 — Publish pre-flight gates.
 *
 * Loads the inspection + parsed inspection_results.data and
 * delegates to the pure aggregator in server/lib/preflight.ts.
 */
export async function computeInspectionPreflight(sdb: ScopedDB, inspectionId: string, tenantId: string) {
    const ins = await sdb.getById(inspections, inspectionId);
    if (!ins) throw Errors.NotFound('Inspection not found');

    // Pre-flight describes the primary report being published.
    const { row: resultsRow } = await resolveAddressedResultsRow(sdb.raw, tenantId, inspectionId);
    const items: Record<string, { rating?: unknown; value?: unknown }> = (() => {
        const raw = resultsRow?.data;
        if (!raw) return {};
        try {
            const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
            return (parsed && typeof parsed === 'object') ? parsed as Record<string, never> : {};
        } catch { return {}; }
    })();

    return computePreflightFromData(
        {
            coverPhotoId:      (ins.coverPhotoId as string | null) ?? null,
            propertyFacts:     (ins.propertyFacts as Record<string, unknown> | null) ?? null,
            agreementSignedAt: (ins.agreementSignedAt as number | null) ?? null,
        },
        items,
    );
}
