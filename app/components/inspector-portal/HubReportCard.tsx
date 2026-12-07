/**
 * The hub's Report card (the deliverable), extracted from
 * app/routes/inspector-portal.tsx. Takes the page state as a single prop.
 * Behavior unchanged.
 */
import { Link } from "react-router";
import { formatInspectionDateTime } from "@core/field-ui/shared/format-date";
import { REPORT_STATUS } from "~/lib/status";
import { RetractReportControl } from "~/components/inspector-portal/RetractReportControl";
import { Card, Pill, Button, buttonClasses, pendingProps, PENDING_CLASS } from "@core/shared-ui";
import { BlockHeading } from "~/components/inspector-portal/BlockHeading";
import { ReportGateUnlock } from "~/components/inspector-portal/ReportGateUnlock";
import { EntityAuditTrail } from "~/components/audit/EntityAuditTrail";
import { versionDiffHref } from "~/lib/inspector-portal-helpers";
import { m } from "~/paraglide/messages";
import type { HubPageState } from "~/hooks/useInspectionHubPage";

export function HubReportCard({ page }: { page: HubPageState }) {
  const {
    hub,
    isAdmin,
    versions,
    inspection,
    displayTz,
    fmt,
    blocks,
    canSendReport,
    canEditOrder,
    canEditReports,
    handlePublishClick,
    submitReport,
    returnReport,
    submittingReport,
    returningReport,
    latchSubmit,
    latchReturn,
    setSendReportOpen,
    setSendSmsOpen,
    reinspectModal,
    reportShipped,
    primaryReport,
    primaryEditingAgain,
    publishedAt,
    reportActionList,
    reportBlockersPending,
  } = page;

  // 6. Report — the deliverable
  return (
    <Card className="p-5">
      <BlockHeading title={m.inspections_hub_block_report()} pill={blocks.report} />
      {reportShipped ? (
        // Already shipped — read-only for publishing. The header "View report"
        // link covers viewing. #119: a published baseline can spawn a
        // re-inspection that carries forward its still-open flagged items.
        <>
          {/* Publication, which report_versions records — not delivery, which
              nothing here does. "Delivered to the client" was false for any
              inspector who left the notify boxes unticked, and the Send
              report button below is the tell. */}
          {primaryEditingAgain && (
            <p className="mb-2" data-testid="hub-published-editing">
              <Pill tone="warning">{m.inspections_published_state_label({ version: primaryReport?.latestVersionNumber ?? 0 })}</Pill>
            </p>
          )}
          <p className="text-[12px] text-ih-fg-3 mb-3">
            {publishedAt
              ? m.inspections_hub_report_published_on({
                  date: formatInspectionDateTime(new Date(publishedAt * 1000).toISOString(), undefined, displayTz, fmt),
                })
              : m.inspections_hub_report_published()}
          </p>
          <div className="flex items-center gap-2 flex-wrap">
            {canEditOrder && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => reinspectModal.setOpen(true)}
              >
                {m.inspections_hub_report_create_reinspection()}
              </Button>
            )}
            {canSendReport && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setSendReportOpen(true)}
              >
                {m.inspections_hub_report_send()}
              </Button>
            )}
            {canSendReport && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setSendSmsOpen(true)}
              >
                {m.inspections_hub_report_send_sms()}
              </Button>
            )}
            {/* #69 — HERE, on the singular REPORT card, not on the plural
                REPORTS card. An order can have a published report and an
                EMPTY deliverables list, and the log then sat under the
                words "No reports on this order yet". This block is already
                inside `reportShipped`, which is the log's own precondition. */}
            <Link
              to={`/inspections/${inspection.id}/repair-requests`}
              data-testid="hub-repair-log-link"
              className={buttonClasses({ variant: "secondary", size: "sm" })}
            >
              {m.inspections_hub_report_repair_log()}
            </Link>
            {/* #484 — a published report being edited again offers the same
                Publish the not-yet-shipped states do: same button, same
                modal, same notify-client choice as the editor. */}
            {reportActionList.includes('publish') && (
              <Button
                variant="secondary"
                size="sm"
                onClick={handlePublishClick}
              >
                {m.inspections_hub_report_publish()}
              </Button>
            )}
            {reportActionList.includes('unpublish') && <RetractReportControl />}
          </div>
        </>
      ) : (
        // Not shipped yet: the status line always applies, the action row
        // only for roles that have an action to take.
        <>
          {inspection.reportStatus === REPORT_STATUS.SUBMITTED && (
            <p className="text-[12px] text-ih-fg-3 mb-3">
              {m.inspections_hub_report_submitted()}
            </p>
          )}
          {inspection.reportStatus === REPORT_STATUS.IN_PROGRESS && hub.publishReadiness.ready && (
            <p className="text-[12px] text-ih-fg-3 mb-3">
              {m.inspections_hub_report_ready()}
            </p>
          )}
          {reportBlockersPending && (
            <p className="text-[12px] text-ih-fg-3 mb-3">
              {/* #496 — the count is a way into the list, not a dead number:
                  Publish re-runs the readiness check and opens the gate
                  modal with the tappable defect rows. */}
              <button
                type="button"
                onClick={handlePublishClick}
                className="font-bold text-ih-primary hover:underline"
              >
                {m.inspections_hub_report_blockers({ count: hub.publishReadiness.blockingCount })}
              </button>
            </p>
          )}
          {(reportActionList.length > 0 || (reportBlockersPending && canEditReports)) && (
          <div className="flex items-center gap-2 flex-wrap">
            {reportActionList.includes('publish') && (
              <Button
                variant="secondary"
                size="sm"
                onClick={handlePublishClick}
              >
                {m.inspections_hub_report_publish()}
              </Button>
            )}
            {reportActionList.includes('submit') && (
              <submitReport.Form method="post" onSubmit={latchSubmit()}>
                <input type="hidden" name="intent" value="submit" />
                <button
                  type="submit"
                  {...pendingProps(submittingReport)}
                  className={`px-3 py-1.5 rounded-md bg-ih-primary text-ih-fg-inverse text-[12px] font-bold hover:bg-ih-primary-600 disabled:opacity-60 ${PENDING_CLASS}`}
                >
                  {submittingReport ? m.inspections_hub_report_submitting() : m.inspections_hub_report_submit()}
                </button>
              </submitReport.Form>
            )}
            {reportActionList.includes('return') && (
              <returnReport.Form method="post" onSubmit={latchReturn()}>
                <input type="hidden" name="intent" value="return" />
                <button
                  type="submit"
                  {...pendingProps(returningReport)}
                  className={`px-3 py-1.5 rounded-md border border-ih-border text-[12px] font-bold text-ih-fg-2 hover:bg-ih-bg-muted disabled:opacity-60 ${PENDING_CLASS}`}
                >
                  {returningReport ? m.inspections_hub_report_returning() : m.inspections_hub_report_return()}
                </button>
              </returnReport.Form>
            )}
            {reportBlockersPending && canEditReports && (
              <Link
                to={`/inspections/${inspection.id}/edit`}
                className="text-[12px] font-bold text-ih-primary-text hover:underline"
              >
                {m.inspections_hub_report_resolve()}
              </Link>
            )}
          </div>
          )}
        </>
      )}

      {/* IA-40 — Published versions. The signed, immutable version history had
          no entry point anywhere in the app; this is it. Each amendment
          links to a field-level diff against its immediate predecessor. */}
      {versions.length > 0 && (
        <div className="mt-4 pt-4 border-t border-ih-border">
          <p className="text-[11px] font-bold uppercase tracking-wider text-ih-fg-3 mb-2">
            {m.inspections_hub_versions_title()}
          </p>
          <ul className="space-y-2">
            {versions.map((v) => {
              const href = versionDiffHref(inspection.id, v.versionNumber);
              return (
                <li key={v.versionNumber} className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[13px] font-semibold text-ih-fg-1">
                        {m.inspections_hub_versions_version({ n: v.versionNumber })}
                      </span>
                      {v.versionNumber > 1 && (
                        <Pill tone="gen">{m.inspections_hub_versions_amendment()}</Pill>
                      )}
                      {v.publishedAt && (
                        <span className="text-[11px] text-ih-fg-3">
                          {formatInspectionDateTime(new Date(v.publishedAt * 1000).toISOString(), undefined, displayTz, fmt)}
                        </span>
                      )}
                    </div>
                    {v.summary && (
                      <p className="text-[12px] text-ih-fg-3 mt-0.5 line-clamp-2">{v.summary}</p>
                    )}
                  </div>
                  {href && (
                    <Link
                      to={href}
                      className="shrink-0 text-[12px] font-bold text-ih-primary-text hover:underline"
                    >
                      {m.inspections_hub_versions_view_changes()}
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* #528 — Inspection history: the events around the order
          (publish, amend, retract, send, order changes, completion),
          distinct from "Published versions" above (per-publish snapshots
          with diffs). Collapsed disclosure; retention is indefinite —
          the audit chain is a signed evidence chain that is never swept.
          The writes fire for hub paths too: the hub calls the same
          publish/send endpoints as the editor. */}
      <div className="mt-4 pt-4 border-t border-ih-border">
        <p className="text-[11px] font-bold uppercase tracking-wider text-ih-fg-3 mb-1">
          {m.inspections_hub_history_title()}
        </p>
        <EntityAuditTrail entityId={inspection.id} timeZone={displayTz} />
      </div>

      {/* The order-wide gate's release. It belongs on the REPORT card by the
          same rule GateToggle follows — the card for the artifact it gates —
          and the artifact here is the reports, plural. Admin-only: this
          hands a client something the tenant's own rules said to hold. */}
      {isAdmin && (
        <ReportGateUnlock
          unlockedAt={inspection.unlockedAt ?? null}
          unlockedByName={inspection.unlockedByName ?? null}
          unlockReason={inspection.unlockReason ?? null}
          formatDate={(iso) => formatInspectionDateTime(iso, undefined, displayTz, fmt)}
        />
      )}
    </Card>
  );
}
