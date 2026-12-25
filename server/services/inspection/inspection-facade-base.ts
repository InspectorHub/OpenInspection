/**
 * InspectionService base: sub-service wiring + the core/results
 * delegation, split from ../inspection.service.ts to keep that file under
 * the file-size cap.
 *
 * `InspectionService` extends this (via InspectionServiceMedia); the
 * public surface is unchanged — every method below is inherited.
 * Fields are `protected` (not `private`) so the subclasses can delegate
 * through them.
 */
import type { ScopedDB } from '../../lib/db/scoped';
import type { ImagesBinding } from '../../lib/media/strip-exif';
import type { DeviationInput } from '../../lib/pca-deviations';
import {
    type Inspection,
    type InspectionListParams,
    type CoreCreateInspectionData,
    type PropertyFacts,
    type UpdatePropertyFactsInput,
} from './shared';
import { InspectionSharingService } from './inspection-sharing.service';
import { InspectionAnalyticsService } from './inspection-analytics.service';
import { InspectionStatusService } from './inspection-status.service';
import { InspectionAnnotationsService } from './inspection-annotations.service';
import { InspectionPhotoService } from './inspection-photo.service';
import { InspectionPhotoPoolService } from './inspection-photo-pool.service';
import { InspectionResultsService } from './inspection-results.service';
import { InspectionReportService } from './inspection-report.service';
import { InspectionPublishService } from './inspection-publish.service';
import { InspectionCoreService } from './inspection-core.service';
import type { PlanQuotaGuard } from '../../features/plan-quota/guard';
import type { InspectionScope } from '../../lib/inspection/visibility';
// Type-only: the four sub-services typed against the facade take the
// constructed object as `InspectionService`; the cast in the constructor
// below is sound because the constructed object IS one (erased at runtime).
import type { InspectionService } from '../inspection.service';

/**
 * Service to handle all inspection-related business logic.
 */
export class InspectionServiceBase {
    // Sub-services that own a focused slice of the former monolith. Each is
    // constructed from the same injected deps (positional construction of the
    // facade itself is unchanged). The facade delegates its public methods to
    // these — see the delegation stubs below.
    protected readonly sharing: InspectionSharingService;
    protected readonly analytics: InspectionAnalyticsService;
    protected readonly status: InspectionStatusService;
    protected readonly annotations: InspectionAnnotationsService;
    protected readonly photo: InspectionPhotoService;
    protected readonly photoPool: InspectionPhotoPoolService;
    protected readonly results: InspectionResultsService;
    protected readonly report: InspectionReportService;
    protected readonly publish: InspectionPublishService;
    protected readonly core: InspectionCoreService;

    constructor(db: D1Database, r2?: R2Bucket, sdb?: ScopedDB, kv?: KVNamespace, images?: ImagesBinding, planQuota?: PlanQuotaGuard, signing?: import('../../lib/signing-key-secrets').SigningSecrets) {
        this.sharing = new InspectionSharingService(db, r2, sdb, kv, images);
        this.analytics = new InspectionAnalyticsService(db, r2, sdb, kv, images, this as unknown as InspectionService);
        this.status = new InspectionStatusService(db, r2, sdb, kv, images);
        this.annotations = new InspectionAnnotationsService(db, r2, sdb, kv, images, this as unknown as InspectionService);
        this.photo = new InspectionPhotoService(db, r2, sdb, kv, images, this as unknown as InspectionService);
        this.photoPool = new InspectionPhotoPoolService(db, r2, sdb, kv, images, this as unknown as InspectionService);
        this.results = new InspectionResultsService(db, r2, sdb, kv, images);
        // Commercial PCA Phase M — `signing` (the secret AND its earlier ones, never one without the other) only feeds the ComplianceService
        // this sub-service constructs internally for full_pca reports (§ signoff
        // key material); every other sub-service is unaffected by this param.
        this.report = new InspectionReportService(db, r2, sdb, kv, images, signing);
        this.publish = new InspectionPublishService(db, r2, sdb, kv, images, this as unknown as InspectionService);
        // Only the create/clone/reinspection paths (owned by InspectionCoreService)
        // consume the free-tier quota — no other sub-service needs the guard.
        this.core = new InspectionCoreService(db, r2, sdb, kv, images, planQuota);
    }

    /**
     * Lists inspections with pagination and filtering.
     */
    async listInspections(tenantId: string, params: InspectionListParams, scope: InspectionScope) {
        return this.core.listInspections(tenantId, params, scope);
    }

    /**
     * Fetches counts for the dashboard.
     */
    async getStats(tenantId: string, scope: InspectionScope) {
        return this.core.getStats(tenantId, scope);
    }

    /** Publish pre-flight gates (pure aggregator in server/lib/preflight.ts). */
    async computePreflight(inspectionId: string, tenantId: string) {
        return this.core.computePreflight(inspectionId, tenantId);
    }

    /** Fetches a single inspection with its template. */
    async getInspection(id: string, tenantId: string) {
        return this.core.getInspection(id, tenantId);
    }

    /** The caller's own inspection with this id, or null (a replayed create). */
    async findInspectionById(tenantId: string, id: string): Promise<Inspection | null> {
        return this.core.findInspectionById(tenantId, id);
    }

    /** Creates a new inspection. */
    async createInspection(tenantId: string, data: CoreCreateInspectionData & { inspectorId?: string; clientContactId?: string; creatorOnRosterId?: string | undefined }): Promise<Inspection> {
        return this.core.createInspection(tenantId, data);
    }

    /** As createInspection, plus whether this call made the row (false: a same-id replay that lost the insert race). */
    async createInspectionOnce(...args: Parameters<InspectionCoreService['createInspectionOnce']>) {
        return this.core.createInspectionOnce(...args);
    }

    /** Finishes a client-id create that stopped before its report. */
    async completeInterruptedCreate(...args: Parameters<InspectionCoreService['completeInterruptedCreate']>) {
        return this.core.completeInterruptedCreate(...args);
    }

    /**
     * #119 — Re-inspection. Creates a NEW draft inspection linked to a published
     * baseline (the original OR a prior re-inspection). Seeds inspection_results.data
     * for ONLY the selected items, each `{ original, followupStatus: null }`, where
     * `original` carries the root finding forward from the baseline's latest published
     * report_versions snapshot (or the propagated `.original` if the baseline is itself
     * a re-inspection).
     *
     * GATE: the baseline must be published — i.e. have ≥1 report_versions row.
     */
    async createReinspection(
        tenantId: string,
        baselineId: string,
        opts: Parameters<InspectionCoreService['createReinspection']>[2],
    ): ReturnType<InspectionCoreService['createReinspection']> {
        return this.core.createReinspection(tenantId, baselineId, opts);
    }

    /**
     * #119 (Task 6) — Candidate items for the "Create re-inspection" modal.
     * Returns the baseline's still-open flagged items so the UI can pre-check
     * the ones worth carrying forward. Computed off the SAME published snapshot
     * `createReinspection` reads, so the returned `itemId`s are exactly the keys
     * accepted as `selectedItemIds`.
     *
     * `open` default-check rule (mirrors the task spec):
     *   - ORIGINAL baseline (no sourceInspectionId): item is open when its rating
     *     bucket is `defect` or `monitor`.
     *   - RE-INSPECTION baseline: item is open when its `followupStatus` is a
     *     non-closed status (via isOpenStatus + the tenant's status set).
     *
     * Returns [] when the baseline is unpublished (no snapshot) — the caller
     * gates the action on publication anyway, and the modal renders an empty
     * state. Labels come from the baseline's templateSnapshot; an unmatched key
     * degrades to the raw item id.
     */
    async getReinspectCandidates(
        tenantId: string,
        baselineId: string,
    ): Promise<Array<{ itemId: string; label: string; originalNotes: string | null; open: boolean }>> {
        return this.core.getReinspectCandidates(tenantId, baselineId);
    }

    /**
     * Design System 0520 subsystem B phase 5 — NewInspectionWizard creation
     * path. Thin wrapper around createInspection that maps the wizard's
     * 4-step payload onto the existing column set + the new team_mode /
     * lead_inspector_id / helper_inspector_ids columns added in subsystem
     * B phase 1.
     *
     * Returns the freshly-inserted inspection id so the wizard factory can
     * redirect to /inspections/:id/edit.
     *
     * Services array (wizard step 2) is stored informational-only on this
     * MVP — wiring to the inspectionServices catalog needs slug→id
     * lookup which is a separate follow-up.
     */
    async createFromWizard(
        tenantId: string,
        creatorUserId: string | null,
        input: import('../../lib/validations/wizard.schema').CreateInspectionFromWizardInput,
        scope: InspectionScope,
    ): Promise<{ id: string }> {
        return this.core.createFromWizard(tenantId, creatorUserId, input, scope);
    }

    /**
     * Clones an existing inspection.
     */
    async cloneInspection(id: string, tenantId: string): Promise<Inspection> {
        return this.core.cloneInspection(id, tenantId);
    }

    async getPropertyFacts(id: string, tenantId: string): Promise<PropertyFacts> {
        return this.results.getPropertyFacts(id, tenantId);
    }

    async updatePropertyFacts(id: string, tenantId: string, facts: UpdatePropertyFactsInput): Promise<PropertyFacts> {
        return this.results.updatePropertyFacts(id, tenantId, facts);
    }

    /**
     * Commercial PCA Phase S — persist the merged PCA report narrative
     * blocks. See InspectionResultsService.updatePcaNarrative.
     */
    async updatePcaNarrative(id: string, tenantId: string, value: Record<string, string>): Promise<void> {
        return this.results.updatePcaNarrative(id, tenantId, value);
    }

    /**
     * Commercial PCA Phase M — append a deviation disclosure. See
     * InspectionResultsService.appendDeviation.
     */
    async appendDeviation(id: string, tenantId: string, input: DeviationInput): Promise<void> {
        return this.results.appendDeviation(id, tenantId, input);
    }

    async updateResults(id: string, tenantId: string, data: Record<string, unknown>) {
        return this.results.updateResults(id, tenantId, data);
    }

    async updateTemplateSnapshot(id: string, tenantId: string, snapshot: unknown, reportId?: string) {
        return this.results.updateTemplateSnapshot(id, tenantId, snapshot, reportId);
    }

    async switchRatingSystem(
        id: string,
        tenantId: string,
        ratingSystemId: string,
        mode: 'remap' | 'clear',
    ): Promise<{ remapped: number; cleared: number; total: number }> {
        return this.results.switchRatingSystem(id, tenantId, ratingSystemId, mode);
    }
}
