import type { inspections } from '../lib/db/schema';
import type { AgreementService } from './agreement.service';
import type { InspectionScope } from '../lib/inspection/visibility';
import type { CancellationReason } from '../lib/cancellation-reason';

// Module-level types, constants, and pure helpers now live in
// ./inspection/shared.ts (single source of truth shared by the facade + every
// sub-service). Re-exported here so the public API surface of this module is
// unchanged (callers + tests still import these from 'inspection.service').
import {
    resolveCoverUrl,
    sanitizeDefectStates,
    resolveRequireDefectFields,
    computePublishReadinessFromState,
    rankCannedCommentsForItem,
    type PublishReadiness,
    type CannedCommentLike,
} from './inspection/shared';
import { type AgentViewTokenRole } from './inspection/inspection-sharing.service';
import { InspectionPublishService } from './inspection/inspection-publish.service';
import { InspectionStatusService } from './inspection/inspection-status.service';
import { InspectionServiceMedia } from './inspection/inspection-facade-media';
export {
    resolveCoverUrl,
    sanitizeDefectStates,
    resolveRequireDefectFields,
    computePublishReadinessFromState,
    rankCannedCommentsForItem,
};
export type {
    PublishReadiness,
    CannedCommentLike,
};

/**
 * Service to handle all inspection-related business logic.
 *
 * Thin facade: construction + the core/results/photo/annotation/report
 * delegation live in InspectionServiceBase / InspectionServiceMedia
 * (server/services/inspection/); this class holds the remaining
 * analytics / publish / sharing / status delegation.
 */
export class InspectionService extends InspectionServiceMedia {
    /**
     * Live per-section progress (client portal progress section)
     * (`/observe/inspections/:id`). Derives per-section completion from the same
     * resolved report shape getReportData builds, so the section/item structure
     * (templateSnapshot-aware) stays in one place. An item counts as "done" once
     * the inspector has captured a rating (rich items) or a value (data points).
     */
    async getSectionProgress(inspectionId: string, tenantId: string) {
        return this.analytics.getSectionProgress(inspectionId, tenantId);
    }

    /**
     * C-10 ③-A.2 — the public report-gate payload ("your report is almost ready,
     * here's what's blocking it + the CTA"). Mirrors the report double-gate used
     * by /report/:id: agreement-signed first (chronologically
     * first gate), then invoice-paid. Returns null when the inspection does not
     * exist OR is not actually gated (nothing to show). The `tenantSlug` is only
     * used to build the agreement-sign URL — authority is always `tenantId`.
     *
     * Track I-a Task 7 — when BOTH the agreement and the payment gates are
     * outstanding, the CTA routes to the combined `/checkout/{slug}/{signerToken}`
     * page ('Sign & pay') instead of the agreement-only sign page. `reason` stays
     * 'agreement' (the first-reported gate) for consumer compatibility. The signer
     * token is reconstructed server-side via the optional `agreementService`
     * (tier-2 link); when it is absent or yields no outstanding signer the gate
     * falls back to the legacy single-gate agreement URL.
     */
    /**
     * The release gate alone, with no page attached — what the PUBLIC
     * enforcement points call. See InspectionPublishService.resolveReleaseGate
     * for why the enforcement points must not re-decide this themselves.
     */
    async resolveReleaseGate(inspectionId: string, tenantId: string): Promise<{
        reason: 'payment' | 'agreement';
        paymentOutstanding: boolean;
    } | null> {
        return this.publish.resolveReleaseGate(inspectionId, tenantId);
    }

    async getReportGate(inspectionId: string, tenantId: string, tenantSlug: string, agreementService?: AgreementService, recipientEmail?: string | null): Promise<{
        reason: 'payment' | 'agreement';
        companyName: string;
        primaryColor: string | null;
        actionUrl: string;
        actionLabel: string;
        propertyAddress: string | null;
        inspectorName: string | null;
        inspectorEmail: string | null;
        inspectorPhone: string | null;
        inspectorLicense: string | null;
        scheduledDate: string | null;
        amountCents: number | null;
        currency: string | null;
    } | null> {
        return this.publish.getReportGate(inspectionId, tenantId, tenantSlug, agreementService, recipientEmail);
    }

    /**
     * Issue #111 — single aggregate payload for the `/inspections/:id` hub page.
     * The page loader makes ONE round trip and renders six blocks (People,
     * Schedule, Services, Agreement, Invoice, Report status) from this result.
     *
     * Composition only — every block reuses an existing, already-tenant-scoped
     * primitive so the hub never re-derives logic that lives elsewhere:
     *   - `people`            → getPeopleCard (inspector/client/agents)
     *   - `publishReadiness`  → computePublishReadiness (report-status gate)
     *   - `invoice`           → InvoiceService.findByInspectionId (+ its getStatus)
     *
     * Returns `null` when the inspection does not exist OR belongs to another
     * tenant; the route turns that into a 404. Every direct query filters by
     * tenantId. `tenantSlug` is passed through verbatim for building
     * `/report/:tenantSlug/:id` style links on the page.
     */
    async getInspectionHub(
        inspectionId: string,
        tenantId: string,
        tenantSlug: string,
    ): Promise<Awaited<ReturnType<InspectionPublishService['getInspectionHub']>>> {
        // DERIVED, never re-declared. This signature used to be a hand-copy of
        // the delegate's, and it rotted exactly the way a hand-copy does: it
        // was still promising a `services` array of `{ id, name, priceCents }`
        // and no `communication`, `unlockedAt` or `reports` long after the
        // delegate returned all of them — so callers typed against the facade
        // could not see fields the endpoint had been sending for months.
        return this.publish.getInspectionHub(inspectionId, tenantId, tenantSlug);
    }

    /**
     * Track E1 — Repair List aggregation.
     *
     * Walks every section of the published report (via getReportData so we
     * stay aligned with the rating-system snapshot resolution + photo
     * surfacing logic) and returns a flat list of defect-rated items only.
     * Each row is a contractor punch-list entry: section breadcrumb + item
     * label + the effective comment + contractor recommendation tag +
     * estimate range + photo URLs.
     *
     * Custom (per-inspection) defects added by the inspector are also
     * surfaced — they live under inspection_results.data[itemId].customComments
     * and are not exposed by getReportData yet, so we pull them separately.
     */
    async getRepairList(inspectionId: string, tenantId: string, versionNumber?: number) {
        return this.analytics.getRepairList(inspectionId, tenantId, versionNumber);
    }

    /** IA-35 / IA-73 — tenant policy for agent access to the repair list. */
    async getAgentRepairAccess(tenantId: string): Promise<'off' | 'read' | 'readwrite'> {
        return this.core.getAgentRepairAccess(tenantId);
    }

    /**
     * Returns tab counts for the inspection list UI.
     * Single query with 6 conditional aggregates to avoid N+1.
     */
    async getCounts(tenantId: string, scope: InspectionScope): Promise<{
        all: number; today: number; upcoming: number;
        past: number; needsConfirmation: number; awaitingReport: number;
    }> {
        return this.analytics.getCounts(tenantId, scope);
    }

    /**
     * Round-2 F1 — list every party associated with an inspection so the
     * Publish modal can render per-recipient Email + Text checkboxes.
     *
     * Returned shape (`InspectionRecipient[]`):
     *   - role: 'client' | 'agent_buyer' | 'agent_listing'
     *   - contactId: contact row id (null for the inline client — clients are
     *     stored as columns on `inspections`, not in `contacts`)
     *   - name, email, phone
     *
     * Recipients without any contact info (no email AND no phone) are dropped
     * because there is no way to deliver to them. Tenant-scoped via the
     * compound `where(eq(id), eq(tenantId))` guard on the inspection lookup
     * AND the contact lookup.
     */
    async getRecipientList(inspectionId: string, tenantId: string): Promise<Array<{
        contactId: string | null;
        name:      string;
        role:      'client' | 'agent_buyer' | 'agent_listing';
        email:     string | null;
        phone:     string | null;
    }>> {
        return this.core.getRecipientList(inspectionId, tenantId);
    }

    /**
     * Round-2 F3 — People card payload.
     *
     * Groups every party connected to an inspection by role so the inspection
     * Settings page can render a contact card with role chips:
     *
     *   - Inspector  → users row referenced by inspectorId
     *   - Client     → inline columns on inspections (clientName/email/phone)
     *   - Buyer's Agent  → contacts row pointed at by referredByAgentId
     *   - Listing Agent  → contacts row pointed at by sellingAgentId
     *
     * Schema currently allows ONE buyer agent + ONE listing agent per
     * inspection. The result returns arrays for forward-compat (so the UI
     * can render "Buyer's Agent · 2" if multi-agent ever ships) without a
     * follow-up service refactor.
     */
    /**
     * Hands the request env to the sub-services that can use it. Called by the DI
     * middleware, which is the only layer that has `c.env`; the facade itself is
     * constructed from individual bindings, so without this the request scope
     * never reaches the service tree and `listPeople` cannot memoise.
     */
    setRequestEnv(env: unknown): void {
        this.core.setRequestEnv(env);
    }

    async getPeopleCard(
        inspectionId: string,
        tenantId: string,
        preloaded?: typeof inspections.$inferSelect,
    ): Promise<{
        inspector:     { id: string; name: string | null; email: string; phone: string | null } | null;
        client:        { name: string; email: string | null; phone: string | null } | null;
        buyerAgents:   Array<{ id: string; name: string; email: string | null; phone: string | null; agency: string | null }>;
        listingAgents: Array<{ id: string; name: string; email: string | null; phone: string | null; agency: string | null }>;
    }> {
        return this.core.getPeopleCard(inspectionId, tenantId, preloaded);
    }

    /**
     * Publishes one of an inspection's reports (transitions to delivered status).
     * `reportId` defaults to the order's primary report. No notify flags — see
     * `InspectionPublishService.publishInspection` (F79).
     */
    async publishInspection(inspectionId: string, tenantId: string, _options: Parameters<InspectionPublishService['publishInspection']>[2]) {
        return this.publish.publishInspection(inspectionId, tenantId, _options);
    }

    async confirmInspection(tenantId: string, id: string): Promise<void> {
        return this.status.confirmInspection(tenantId, id);
    }

    async cancelInspection(tenantId: string, id: string, reason: CancellationReason, notes?: string): ReturnType<InspectionStatusService['cancelInspection']> {
        return this.status.cancelInspection(tenantId, id, reason, notes);
    }

    async uncancelInspection(tenantId: string, id: string): ReturnType<InspectionStatusService['uncancelInspection']> {
        return this.status.uncancelInspection(tenantId, id);
    }

    async submitReport(inspectionId: string, tenantId: string): Promise<void> {
        return this.status.submitReport(inspectionId, tenantId);
    }

    async returnReport(inspectionId: string, tenantId: string): Promise<void> {
        return this.status.returnReport(inspectionId, tenantId);
    }

    async unpublishReport(inspectionId: string, tenantId: string): Promise<void> {
        return this.status.unpublishReport(inspectionId, tenantId);
    }

    async reopenReport(inspectionId: string, tenantId: string, reportId?: string): Promise<string> {
        return this.status.reopenReport(inspectionId, tenantId, reportId);
    }

    async markPaymentReceived(tenantId: string, inspectionId: string): Promise<void> {
        return this.status.markPaymentReceived(tenantId, inspectionId);
    }

    async unlockReportGate(
        tenantId: string, inspectionId: string, userId: string, reason: string,
    ): Promise<{ alreadyUnlocked: boolean }> {
        return this.status.unlockReportGate(tenantId, inspectionId, userId, reason);
    }

    async relockReportGate(tenantId: string, inspectionId: string): Promise<void> {
        return this.status.relockReportGate(tenantId, inspectionId);
    }

    /**
     * Spec 5B P2B — Compute defect category counts for a single inspection.
     *
     * Walks the resolved v2 tabs (template canned defects + per-inspection
     * custom defects) and returns counts of `included` defects bucketed by
     * category. Used by the inspection list / dashboard cards. Returns
     * zeros when the inspection has no template / no results.
     */
    async getDefectStats(inspectionId: string, tenantId: string): Promise<{ safety: number; recommendation: number; maintenance: number }> {
        return this.analytics.getDefectStats(inspectionId, tenantId);
    }

    /**
     * Spec 5B P2B — Batch defect stats for many inspections at once.
     *
     * Single SQL fetch of all inspection_results rows for the given IDs,
     * then in-memory aggregation. Avoids N+1 round trips when the
     * dashboard renders 50+ cards. Returns a Map keyed by inspection id.
     */
    async getDefectStatsBatch(tenantId: string, inspectionIds: string[]): Promise<Map<string, { safety: number; recommendation: number; maintenance: number }>> {
        return this.analytics.getDefectStatsBatch(tenantId, inspectionIds);
    }

    /**
     * Returns bucketed inspection lists for the dashboard view.
     * All filtering is done in-process from a single tenant query.
     * Note: uses the `date` column (TEXT "YYYY-MM-DD") for scheduling logic.
     */
    async getDashboardBuckets(tenantId: string, scope: InspectionScope) {
        return this.analytics.getDashboardBuckets(tenantId, scope);
    }

    /**
     * Generates a 30-day shareable agent view token stored in KV.
     * The token grants read-only access to the report without requiring login.
     */
    async generateAgentViewToken(tenantId: string, inspectionId: string, role: AgentViewTokenRole = 'agent'): Promise<string> {
        return this.sharing.generateAgentViewToken(tenantId, inspectionId, role);
    }

    /**
     * Resolves an agent view token from KV.
     */
    async resolveAgentViewToken(token: string): Promise<{ inspectionId: string; tenantId: string; role: AgentViewTokenRole } | null> {
        return this.sharing.resolveAgentViewToken(token);
    }

    /**
     * Task 12 — check whether an inspection has all required defect fields
     * filled in for every included defect (location + trade). Returns the
     * PublishReadiness payload so the pre-publish gate can surface blocking
     * defects to the inspector.
     *
     * Schema resolution mirrors getReportData: inspection templateSnapshot
     * takes precedence over the live template.schema.
     */
    async computePublishReadiness(inspectionId: string, tenantId: string, preloaded?: Parameters<InspectionPublishService['computePublishReadiness']>[2], reportId?: string): Promise<PublishReadiness> {
        return this.publish.computePublishReadiness(inspectionId, tenantId, preloaded, reportId);
    }
}
