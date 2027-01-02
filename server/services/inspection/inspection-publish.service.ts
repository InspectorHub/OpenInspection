import { eq, and } from 'drizzle-orm';
// `templates` is deliberately absent: #307 removed the live-template fallback,
// so nothing in this file reads the templates row any more.
import { inspections, tenantConfigs, tenants, agreementRequests } from '../../lib/db/schema';
import { isImportedAndArchivedSigned } from '../data-package/archived-evidence.service';
import { Errors } from '../../lib/errors';
import { applyAutoSignatureOnPublish, type AutoSignActor } from '../../lib/inspection/auto-sign';
import { resolveAddressedResultsRow, resolveAddressedTemplateSnapshot } from '../../lib/inspection/reports';
import { markReportPublished, resolvePublishTargetReport } from '../../lib/inspection/report-notifications';
import { announcePublish, wasReopenedForEditing } from './publish-notice';
import { REPORT_STATUS } from '../../../packages/domain/src/status/report-status';
import type { AgreementService } from '../agreement.service';
import type { TemplateSchemaV2 } from '@core/field-ui/shared/template-schema';
import {
    resolveRequireDefectFields,
    computePublishReadinessFromState,
    requireTemplateSnapshot,
    type RequireDefectFields,
    type PublishReadiness,
} from './shared';
import { InspectionSubService } from './base';
import type { InspectionService } from '../inspection.service';
import { getReportGateData, type ReportGateResult } from './inspection-publish-gate';
import { buildInspectionHub, type InspectionHubPayload } from './inspection-publish-hub';
import { resolveReportLevels } from './inspection-report-sections';
import { resolveDefectCategories } from './inspection-report-categories';
import type { SchemaData } from './report-schema-types';
import { DEFAULT_FIVE_RATING_LEVELS } from '../../lib/report-utils';

/** Normalise a possibly-JSON-encoded D1 column: parse when it's a string,
 *  pass objects through, and collapse any falsy value (undefined/null/'') to
 *  null. computePublishReadiness reads templateSnapshot / template.schema /
 *  inspection_results.data through this — all may arrive as either shape. */
function parseMaybeJson(raw: unknown): unknown {
    if (!raw) return null;
    return typeof raw === 'string' ? JSON.parse(raw) : raw;
}

/**
 * Report publish + pre-publish gate logic: publishInspection (status flip +
 * automation trigger + auto-sign), computePublishReadiness (defect-field gate),
 * getReportGate (public agreement/payment gate payload), and getInspectionHub
 * (the aggregate hub page). Extracted verbatim from InspectionService.
 * getInspectionHub composes getPeopleCard (core) via the facade and
 * computePublishReadiness internally.
 */
export class InspectionPublishService extends InspectionSubService {
    constructor(
        db: D1Database,
        r2: R2Bucket | undefined,
        sdb: import('../../lib/db/scoped').ScopedDB | undefined,
        kv: KVNamespace | undefined,
        images: import('../../lib/media/strip-exif').ImagesBinding | undefined,
        private facade: InspectionService,
    ) {
        super(db, r2, sdb, kv, images);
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
     * (tier-2 link); when it is absent or yields no outstanding signer there is
     * no signing URL to offer, and the CTA routes to the report rather than to a
     * link that cannot resolve.
     */
    /**
     * THE RELEASE GATE, on its own, with no presentation attached.
     *
     * Whether a client may be handed this inspection's report at all. Separate
     * from `getReportGate` below — which answers the same question and then
     * builds the branded page that explains it — because the ENFORCEMENT points
     * need only the answer, and making them pay for branding, an inspector
     * lookup and an invoice read to get a boolean is how an enforcement point
     * ends up skipping the check instead.
     *
     * ⚠️ This method is the single authority. `getReportGate` calls it rather
     * than re-deciding, because the defect that produced it was exactly two
     * readers of one condition: the client Hub read the gate and said the report
     * was held back, while `GET /api/public/report/:tenant/:id` checked only the
     * PUBLISH gate and served the report anyway. The interface and the
     * enforcement point contradicted each other in public, and the enforcement
     * point was the wrong half. Do not add a third reading — call this.
     *
     * Returns null when nothing is holding the report back.
     */
    async resolveReleaseGate(inspectionId: string, tenantId: string): Promise<{
        reason: 'payment' | 'agreement';
        /** True when payment is ALSO outstanding — the combined "Sign & pay" case. */
        paymentOutstanding: boolean;
    } | null> {
        const db = this.getDrizzle();
        const insp = await db.select({
            paymentRequired:   inspections.paymentRequired,
            paymentStatus:     inspections.paymentStatus,
            agreementRequired: inspections.agreementRequired,
            unlockedAt:        inspections.unlockedAt,
        }).from(inspections)
            .where(and(eq(inspections.id, inspectionId), eq(inspections.tenantId, tenantId)))
            .get();
        // NO ROW IS NOT AN OPEN GATE. A missing inspection is the caller's 404 to
        // raise; answering "not gated" here would turn a lookup miss into a
        // release. The callers all resolve the inspection before asking.
        if (!insp) return null;

        // A manual unlock releases the gate for this whole inspection, which is
        // the same scope the gate itself has.
        if (insp.unlockedAt) return null;

        // Agreement before payment (signed first).
        let reason: 'payment' | 'agreement' | null = null;
        if (insp.agreementRequired === true) {
            const signed = await db.select({ id: agreementRequests.id })
                .from(agreementRequests)
                .where(and(
                    eq(agreementRequests.inspectionId, inspectionId),
                    eq(agreementRequests.tenantId, tenantId),
                    eq(agreementRequests.status, 'signed'),
                ))
                .limit(1);
            if (signed.length === 0) {
                // J5 — a restored inspection's agreement was archived
                // byte-for-byte, not written to the live table. A verified
                // archived signature satisfies the leg; unlocked_at stays null.
                const archivedSigned = await isImportedAndArchivedSigned(db, this.r2, tenantId, inspectionId);
                if (!archivedSigned) reason = 'agreement';
            }
        }
        // Computed independently of `reason` so the dual-gate (agreement AND
        // payment) case can route to combined checkout.
        const paymentOutstanding = insp.paymentRequired === true && insp.paymentStatus !== 'paid';
        if (!reason && paymentOutstanding) reason = 'payment';
        if (!reason) return null;
        return { reason, paymentOutstanding };
    }

    /**
     * C-10 ③-A.2 — the public report-gate payload. The payload construction lives
     * in ./inspection-publish-gate.ts; this stays the facade-facing method and
     * passes its resolveReleaseGate through so the gate keeps one authority.
     */
    async getReportGate(inspectionId: string, tenantId: string, tenantSlug: string, agreementService?: AgreementService, recipientEmail?: string | null): Promise<ReportGateResult> {
        return getReportGateData(this.getDrizzle(), this.db, inspectionId, tenantId, tenantSlug, agreementService, recipientEmail, (a, b) => this.resolveReleaseGate(a, b));
    }

    /**
     * Issue #111 — single aggregate payload for the `/inspections/:id` hub page.
     * The payload construction lives in ./inspection-publish-hub.ts; this stays
     * the facade-facing method and passes its facade + computePublishReadiness
     * through.
     */
    async getInspectionHub(inspectionId: string, tenantId: string, tenantSlug: string): Promise<InspectionHubPayload | null> {
        return buildInspectionHub(this.getDrizzle(), this.db, this.facade, inspectionId, tenantId, tenantSlug, (a, b, c) => this.computePublishReadiness(a, b, c));
    }

    /**
     * Publishes one of an inspection's reports (transitions to delivered status).
     *
     * `reportId` names WHICH deliverable — a standard report today, the radon report
     * on Thursday. Omitted, it means the order's primary report, which is what every
     * caller predating multi-report delivery intends. Delivery is the
     * `report.published`/`report.amended` rules' call, with ONE choice the publisher
     * makes: `notifyClient` applies to an AMENDMENT only (a re-publish of a report
     * that is open for editing again after a publish) and decides whether the
     * `report.amended` rules fire at all. A first publish, and a republish after a
     * retract, ignore it.
     */
    async publishInspection(inspectionId: string, tenantId: string, _options: {
        theme: string;
        requireSignature: boolean;
        requirePayment: boolean;
        // Round-2 F1 — optional per-recipient delivery list; older callers work without it.
        recipients?: Array<{ contactId: string | null; channels: Array<'email' | 'text'> }>;
        sendAgreementCopy?: boolean;
        /** Amendments only: fire the report-updated rules. Absent or false = do not. */
        notifyClient?: boolean;
        /** Which report to publish. Defaults to the inspection's primary. */
        reportId?: string;
        actor?: AutoSignActor; // who publishes: decides the automatic signature, and is recorded with it
    }) {
        const db = this.getDrizzle();

        const inspection = await db.select().from(inspections)
            .where(and(eq(inspections.id, inspectionId), eq(inspections.tenantId, tenantId)))
            .get();
        if (!inspection) throw Errors.NotFound('Inspection not found');
        // The order lifecycle does not gate delivery — a report can ship while
        // the order is still scheduled. Content completeness: publishReadiness.

        // Which deliverable — the standard report today, radon on Thursday.
        // Validation and tenant re-resolution live in resolvePublishTargetReport.
        const now = new Date();
        const targetReportId = await resolvePublishTargetReport(
            db, tenantId, inspectionId, _options.reportId);

        // Asked before the flip: a report open for editing again is what makes a re-publish an amendment.
        const wasReopened = await wasReopenedForEditing(db, tenantId, targetReportId);

        await db.update(inspections)
            .set({ reportStatus: REPORT_STATUS.PUBLISHED })
            .where(and(eq(inspections.id, inspectionId), eq(inspections.tenantId, tenantId)));
        if (targetReportId) await markReportPublished(db, tenantId, targetReportId, now);

        const { amendment } = await announcePublish({
            db, rawDb: this.db, tenantId, inspectionId, reportId: targetReportId, now,
            wasReopened, notifyClient: _options.notifyClient === true,
        });

        // Spec 5H D2 — auto-sign on publish (lib/inspection/auto-sign).
        await applyAutoSignatureOnPublish(db, tenantId, inspectionId, _options.actor, targetReportId);

        const tenantRow = await db.select({ slug: tenants.slug })
            .from(tenants).where(eq(tenants.id, tenantId)).get();
        const tenantSlug = tenantRow?.slug ?? '';
        return {
            reportUrl: `/report/${tenantSlug}/${inspectionId}`,
            reportStatus: REPORT_STATUS.PUBLISHED,
            /** Whether this publish was a re-publish. Internal: the route records it, the response does not carry it. */
            amendment,
        };
    }

    /**
     * Task 12 — check whether an inspection has all required defect fields
     * filled in for every included defect (location + trade). Returns the
     * PublishReadiness payload so the pre-publish gate can surface blocking
     * defects to the inspector.
     *
     * Schema resolution mirrors getReportData: the inspection's own
     * templateSnapshot, and nothing else (#307). The live `templates` row is
     * deliberately not read here any more — see requireTemplateSnapshot.
     */
    async computePublishReadiness(
        inspectionId: string,
        tenantId: string,
        /**
         * The caller's already-loaded row, when it has one. `getInspectionHub`
         * reads this exact row to gate on existence and then called this, which
         * read it again -- the same statement, the same parameters, twice in one
         * request. Passed explicitly rather than memoised because a service holds
         * a D1Database, not the request env, so the request scope is not reachable
         * from here. Used read-only (it is handed to requireTemplateSnapshot),
         * so sharing the object carries no aliasing risk.
         *
         * Omitted by every other caller, which then loads it as before.
         */
        preloaded?: typeof inspections.$inferSelect,
        /** The report being published; absent means the primary report. */
        reportId?: string,
    ): Promise<PublishReadiness> {
        const db = this.getDrizzle();

        const inspection = preloaded ?? await db.select().from(inspections)
            .where(and(eq(inspections.id, inspectionId), eq(inspections.tenantId, tenantId)))
            .get();
        if (!inspection) throw Errors.NotFound('Inspection not found');

        // Readiness is judged on the addressed report's findings and structure.
        const { row: resultsRow } = await resolveAddressedResultsRow(db, tenantId, inspectionId, reportId);
        const addressedSnapshot = reportId
            ? await resolveAddressedTemplateSnapshot(db, tenantId, inspectionId, reportId)
            : undefined;

        // #307 — the per-inspection snapshot is REQUIRED, not preferred. This
        // used to fall back to the live template schema, so "may this report be
        // published" could be answered against a structure the inspector never
        // saw. A missing snapshot fails loudly with the inspection id instead.
        const schemaData: TemplateSchemaV2 = requireTemplateSnapshot(
            { ...(inspection as { id: string; templateId?: string | null; templateSnapshot?: unknown }),
                ...(addressedSnapshot != null ? { templateSnapshot: addressedSnapshot } : {}) },
            tenantId,
        );

        const resultData: Record<string, unknown> = (parseMaybeJson(resultsRow?.data) as Record<string, unknown> | null) ?? {};

        // Track H (IA-7 / P-6②) — effective requirement: per-inspection
        // override beats the tenant default; both unset → 'none' (loose).
        const cfgRow = await db.select({ requireDefectFields: tenantConfigs.requireDefectFields })
            .from(tenantConfigs)
            .where(eq(tenantConfigs.tenantId, tenantId))
            .get();
        const override = (inspection as unknown as { requireDefectFieldsOverride?: RequireDefectFields | null }).requireDefectFieldsOverride;
        const requirement = resolveRequireDefectFields(override, cfgRow?.requireDefectFields);

        // Rating-model scheme v11.6, §4 — the summary check's inputs, resolved
        // the same way the report does: the inspection standard
        // snapshot-first (resolveReportLevels), with the default five-level
        // fallback when nothing resolves, and the tenant's live defect
        // categories (this path has no pinned report version to freeze from,
        // so `null` reads them live — listOrDefaults seeds the 3 canonical
        // rows on first use).
        const resolvedLevels = resolveReportLevels({
            resultsRow,
            inspectionSnapshot: addressedSnapshot ?? inspection.templateSnapshot,
            // Same cast the report service uses: the snapshot IS the schema,
            // and the report's RatingLevel spells `abbreviation` required
            // where the template schema spells it optional.
            schemaData: schemaData as unknown as SchemaData,
        });
        const standardLevels = resolvedLevels.length > 0 ? resolvedLevels : DEFAULT_FIVE_RATING_LEVELS;
        const categories = await resolveDefectCategories(this.db, tenantId, null);

        return computePublishReadinessFromState(schemaData, resultData, requirement, {
            levels: standardLevels,
            categories,
        });
    }
}
