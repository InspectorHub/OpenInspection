/**
 * Report metadata phases of `InspectionReportService.getReportData`, split out
 * of `inspection-report.service.ts`: the inspector, the tenant report flags,
 * the amendment trail, the re-inspection context, and the Layer-2 signature +
 * verification reads. Each takes the values the caller already resolved and
 * returns the slice the final payload carries.
 */
import { and, desc, eq, lte } from 'drizzle-orm';
import { inspections, reportVersions, tenantConfigs, users } from '../../lib/db/schema';
import { CredentialService, type RenderableCredential } from '../credential.service';
import { primaryLicenseOf } from '../../lib/credentials/primary';
import { pinnedLead } from '../../lib/version-diff';
import { resolveTenantTimeZone } from '../../lib/tz';
import { parseReinspectionStatuses } from '@core/field-ui/shared/reinspection-status';
import { isReportPublished } from '../../../packages/domain/src/status/report-status';
import { frozenPresentation } from '../../lib/report-freeze';
import { reportVersionScope, type SnapshotDb } from '../../lib/report-snapshot';
import type { Snapshot } from '../../lib/version-diff';

type InspectionRow = typeof inspections.$inferSelect;

/**
 * THE INSPECTOR, RESOLVED ONCE. Name, licence and badges are three facts
 * about one person on one document, so they come from one source or the
 * report contradicts itself.
 */
export async function resolveReportInspector(args: {
    db: SnapshotDb;
    rawDb: D1Database;
    tenantId: string;
    inspection: InspectionRow;
    pinned: Snapshot | null;
}): Promise<{ inspectorName: string | null; inspectorLicense: string | null; credentialSnapshot: RenderableCredential[] }> {
    const { db, rawDb, tenantId, inspection, pinned } = args;
    // THE INSPECTOR, RESOLVED ONCE. Name, licence and badges are three facts
    // about one person on one document, so they come from one source or the
    // report contradicts itself: pinning the badges alone gave a renewed
    // inspector the old number in the cover strip and the new one on the
    // signature block.
    //
    // The licence is a credential row, seeded ahead of the voluntary badges
    // by the backfill; `users` carries no licence column.
    const lead = pinnedLead(pinned);
    let inspectorName: string | null = null;
    let inspectorLicense: string | null = null;
    let credentialSnapshot: RenderableCredential[] = [];
    if (lead) {
        inspectorName = lead.name;
        inspectorLicense = primaryLicenseOf(lead.credentials);
        credentialSnapshot = lead.credentials;
    } else if (inspection.inspectorId) {
        const inspector = await db.select({ name: users.name, email: users.email })
            .from(users).where(eq(users.id, inspection.inspectorId)).get();
        // Only the recorded name — never derived from the address, which
        // once printed a mailbox prefix as the inspector on a published
        // report. Absent renders as absent (`gate -- fabricated-names`).
        inspectorName = inspector?.name ?? null;
        credentialSnapshot = await new CredentialService(rawDb)
            .listRenderable(tenantId, inspection.inspectorId);
        inspectorLicense = primaryLicenseOf(credentialSnapshot);
    }
    return { inspectorName, inspectorLicense, credentialSnapshot };
}

/**
 * Tenant report flags: style-profile default, repair-export switch, reserve
 * schedule opt-in + assumptions, the tenant time zone, and the NC summary
 * statement. A pinned version keeps the reserve assumptions and time zone it
 * was published under; the NC statement stays LIVE on purpose (it is company
 * boilerplate, like the companyAddress footer, not inspection findings).
 */
export async function resolveReportTenantFlags(args: {
    db: SnapshotDb;
    tenantId: string;
    pinned: Snapshot | null;
    frozenLook: ReturnType<typeof frozenPresentation>;
}): Promise<{
    enableCustomerRepairExport: boolean;
    reserveScheduleEnabled: boolean;
    reserveTermYears: number;
    inflationRateBps: number | null;
    reportTimeZone: string;
    tenantDefaultProfileId: string | null;
    ncSummaryStatement: string | null;
}> {
    const { db, tenantId, pinned, frozenLook } = args;
    // Report Style Presets — tenant's default appearance profile id (resolved below).
    let tenantDefaultProfileId: string | null = null;
    // The per-tenant report-feature flag surfaced to the published report so
    // the client report can render the "Build repair request" entry. Read
    // live here (not part of the cached report content).
    //
    // `enableRepairList` rode along here until it was removed: it gated a
    // "View Repair List" button pointing at a page route that never existed,
    // so the payload fed a renderer which never read the flag.
    let enableCustomerRepairExport = false;
    // #479 — the NC summary-page statement (G.S. 143-151.58(a1)), as the
    // company words it. Null (or blank) means "not configured" and the report
    // renders the verbatim statute text as the default.
    let ncSummaryStatement: string | null = null;
    // Commercial PCA Phase C — tenant-level Reserve Schedule (TABLE 2) opt-in
    // + its assumptions. Read alongside the other tenant report flags.
    let reserveScheduleEnabled = false;
    let reserveTermYears = 12;
    let inflationRateBps: number | null = null;
    // The tenant timezone anchors ALL report times (a report is a shared
    // artifact — never the viewer's browser tz). 'UTC' until resolved.
    let reportTimeZone = 'UTC';
    try {
        const cfg = await db.select({
            defaultProfileId: tenantConfigs.defaultProfileId,
            enableCustomerRepairExport: tenantConfigs.enableCustomerRepairExport,
            reserveScheduleEnabled: tenantConfigs.reserveScheduleEnabled,
            reserveTermYears: tenantConfigs.reserveTermYears,
            inflationRateBps: tenantConfigs.inflationRateBps,
            defaultTimezone: tenantConfigs.defaultTimezone,
            ncSummaryStatement: tenantConfigs.ncSummaryStatement,
        })
            .from(tenantConfigs)
            .where(eq(tenantConfigs.tenantId, tenantId))
            .get();
        if (cfg) {
            enableCustomerRepairExport = Boolean(cfg.enableCustomerRepairExport);
            reserveScheduleEnabled = Boolean(cfg.reserveScheduleEnabled);
            reserveTermYears = cfg.reserveTermYears ?? 12;
            inflationRateBps = cfg.inflationRateBps ?? null;
            reportTimeZone = resolveTenantTimeZone(cfg.defaultTimezone);
            tenantDefaultProfileId = cfg.defaultProfileId ?? null;
            ncSummaryStatement = cfg.ncSummaryStatement?.trim() ? cfg.ncSummaryStatement : null;
        }
    } catch {
        // tenant_configs row missing — defaults apply.
    }
    // The reserve schedule's assumptions are part of the cost opinion a version published, so they are read from
    // the version, and so is the time zone. The repair-export switch stays live on purpose: it is an access switch.
    if (pinned?.reserve) {
        ({ reserveScheduleEnabled, reserveTermYears, inflationRateBps } = pinned.reserve);
    }
    if (frozenLook) reportTimeZone = frozenLook.timeZone;
    return { enableCustomerRepairExport, reserveScheduleEnabled, reserveTermYears, inflationRateBps, reportTimeZone, tenantDefaultProfileId, ncSummaryStatement };
}

/**
 * #120 — amendment trail. Surfaced to the client report page so a
 * re-published report shows "Amended on …" + per-version reasons.
 */
export async function resolveReportAmendmentTrail(args: {
    db: SnapshotDb;
    tenantId: string;
    inspectionId: string;
    renderedReportId: string | null;
    legacyIsMine: boolean;
    pinned: Snapshot | null;
    versionNumber?: number | undefined;
}) {
    const { db, tenantId, inspectionId, renderedReportId, legacyIsMine, pinned, versionNumber } = args;
    // #120 — amendment trail. Surfaced to the client report page so a
    // re-published report shows "Amended on …" + per-version reasons.
    // Only meaningful when there is more than one published version; live
    // edits do not create versions, so the banner stays hidden until an
    // actual re-publish. Reason reuses report_versions.summary.
    const versionRows = await db.select({
        versionNumber: reportVersions.versionNumber,
        publishedAt:   reportVersions.publishedAt,
        summary:       reportVersions.summary,
        isAmendment:   reportVersions.isAmendment,
    })
        .from(reportVersions)
        .where(and(
            reportVersionScope(tenantId, inspectionId, renderedReportId, legacyIsMine),
            // A version of the report cannot list the amendments that came after it.
            ...(pinned && typeof versionNumber === 'number' ? [lte(reportVersions.versionNumber, versionNumber)] : []),
        ))
        .orderBy(desc(reportVersions.versionNumber))
        .all();
    const amendmentTrail = {
        amended: versionRows.length > 1,
        latestVersion: versionRows[0]?.versionNumber ?? 0,
        versions: versionRows.map(v => ({
            versionNumber: v.versionNumber,
            publishedAt:   v.publishedAt,
            reason:        v.summary ?? null,
            isAmendment:   v.isAmendment,
        })),
    };
    return amendmentTrail;
}

/**
 * #119 — re-inspection context for the report page. When this inspection is a
 * re-inspection, the page renders only the carried items with a
 * left(original)/right(follow-up) layout.
 */
export async function resolveReportReinspection(args: {
    db: SnapshotDb;
    tenantId: string;
    inspection: InspectionRow;
}) {
    const { db, tenantId, inspection } = args;
    // #119 — re-inspection context for the report page. When this
    // inspection is a re-inspection, the page renders only the carried
    // items with a left(original)/right(follow-up) layout. The status
    // catalog is the tenant's (falls back to defaults) so the follow-up
    // badge can resolve a human label from item.followupStatus.
    const reinspection = inspection.sourceInspectionId
        ? {
            round: inspection.reinspectionRound ?? 1,
            rootInspectionId: inspection.rootInspectionId,
            statuses: parseReinspectionStatuses(
                (await db.select({ s: tenantConfigs.reinspectionStatuses })
                    .from(tenantConfigs)
                    .where(eq(tenantConfigs.tenantId, tenantId))
                    .get())?.s ?? null,
            ),
        }
        : null;
    return reinspection;
}

/**
 * Layer-2 report signature + cryptographic verification metadata. Both
 * fields are null for draft/submitted reports; once published the report page
 * renders the inspector signature block and a verifiable QR.
 */
export async function resolveReportSignature(args: {
    db: SnapshotDb;
    tenantId: string;
    inspectionId: string;
    renderedReportId: string | null;
    legacyIsMine: boolean;
    pinned: Snapshot | null;
    versionNumber?: number | undefined;
    reportStatus: string | null;
    resultsRow: Awaited<ReturnType<typeof import('./report-grain').resolveResultsRow>> | undefined;
    inspectorName: string | null;
    inspectorLicense: string | null;
}) {
    const { db, tenantId, inspectionId, renderedReportId, legacyIsMine, pinned, versionNumber, reportStatus, resultsRow, inspectorName, inspectorLicense } = args;
    const inspection = { reportStatus };
    // Layer-2 report signature + cryptographic verification metadata.
    // Both fields are null for draft/submitted reports; once published the
    // report page renders the inspector signature block and a verifiable QR.
    // A pinned version IS a published document, whatever the order's status says now: the inspector may be
    // editing the next version while the client still reads this one.
    const isPublished = pinned !== null || isReportPublished(inspection.reportStatus);

    // Extract _inspector_signature from the already-loaded results row.
    type InspectorSig = { signatureBase64?: string | null; signedAt?: number | null; userId?: string | null; auto?: boolean };
    const resultsData = resultsRow?.data as Record<string, unknown> | null | undefined;
    const rawSig = resultsData?._inspector_signature as InspectorSig | undefined;

    // `method` is a DOMAIN state, decided
    // here where the record is, and not inferrable downstream. It used to be
    // an object built with `?? null` on every field, so "nobody signed this"
    // and "signed, image missing" reached the renderer as the same value —
    // and the renderer resolved that ambiguity by drawing the inspector's
    // NAME as their signature. A published report therefore claimed a signing
    // event that had not happened. Production: 7 of 7 published reports.
    //
    // 'none' is a state, not a missing value. The renderer must attribute
    // authorship without any signing verb; a name is never a signature.
    const signatureMethod: 'none' | 'manual' | 'authorized_auto' =
        !rawSig?.signatureBase64 ? 'none' : (rawSig.auto === true ? 'authorized_auto' : 'manual');
    const signature = isPublished
        ? {
            method:          signatureMethod,
            signatureBase64: signatureMethod === 'none' ? null : rawSig!.signatureBase64!,
            signedAt:        signatureMethod === 'none' ? null : (rawSig?.signedAt ?? null),
            inspectorName,
            inspectorLicense,
        }
        : null;

    let verification: { versionNumber: number; contentHash: string | null; verifyToken: string; publishedAt: number | null } | null = null;
    if (isPublished) {
        const vrow = await db.select({
            versionNumber:     reportVersions.versionNumber,
            contentHash:       reportVersions.contentHash,
            verificationToken: reportVersions.verificationToken,
            publishedAt:       reportVersions.publishedAt,
        }).from(reportVersions)
            .where(and(
                reportVersionScope(tenantId, inspectionId, renderedReportId, legacyIsMine),
                // The version the reader holds, not the newest: a render of version 1 carries version 1's token.
                ...(pinned && typeof versionNumber === 'number' ? [eq(reportVersions.versionNumber, versionNumber)] : []),
            ))
            .orderBy(desc(reportVersions.versionNumber))
            .limit(1)
            .get();
        if (vrow?.verificationToken) {
            verification = {
                versionNumber: vrow.versionNumber,
                contentHash:   vrow.contentHash ?? null,
                verifyToken:   vrow.verificationToken,
                publishedAt:   vrow.publishedAt ? Math.floor(vrow.publishedAt.getTime() / 1000) : null,
            };
        }
    }
    return { isPublished, signature, verification };
}
