import { useRef, useState } from "react";
import { Link } from "react-router";
import { ConfirmDialog } from "@core/field-ui/components/ConfirmDialog";
import { formatInspectionDateTime } from "@core/field-ui/shared/format-date";
import { STAFF_ORDER_STATUSES } from "../../../server/lib/inspection/order-fields";
import { INSPECTION_STATUS, isReportPublished, statusTone } from "~/lib/status";
import { reportStateLabel } from "~/lib/dashboard-filters";
import { REPORT_STATE_TONE, type Inspection } from "~/lib/dashboard-schema";
import { Pill, Icon } from "@core/shared-ui";
import { RestoreInspectionAction } from "~/components/RestoreInspectionAction";
import { m } from "~/paraglide/messages";
import { formatDollars } from "@core/field-ui/shared/money";
import { useDisplayLocale, useDisplayCurrency, useTenantFormatPrefs } from "~/hooks/useSessionContext";

interface DashboardInspectionRowProps {
  insp: Inspection;
  reportView?: boolean;
  tenantSlug: string | null;
  selectedIds: Set<string>;
  isColumnVisible: (id: string) => boolean;
  toggleSelect: (id: string) => void;
  transitionStatus: (id: string, status: string) => void;
  /** Viewer's effective zone (useDisplayTimeZone in the owning route). Required:
   *  an omitted zone renders scheduled times in whatever zone the browser is in. */
  timeZone: string;
  /**
   * Whether the viewer may write the inspection's status (the dropdown and Restore).
   * Defaults to true so a caller that does not say keeps today's behaviour.
   */
  canChangeStatus?: boolean;
  /**
   * Office staff set the booking's status (requested, scheduled, confirmed) and never
   * the visit's: the dropdown lists only those, and is withheld from a completed job,
   * which the API will not let them move. Restore on a cancelled row is withheld too.
   */
  orderStatusesOnly?: boolean;
  /**
   * Restoring a cancelled inspection needs a place on it or scheduleOthers. The list knows neither who leads the
   * job nor who is looking (and roster helpers are invisible), so the row offers it to holders of scheduleOthers
   * only; the hub, which knows the job, offers it to whoever is on it.
   */
  canRestore?: boolean;
  /** Whether the viewer may write report content (`editReports`); false hides the editor link. */
  canOpenEditor?: boolean;
}

const STATUS_LABEL = {
  requested: m.dashboard_row_status_requested,
  scheduled: m.dashboard_row_status_scheduled,
  confirmed: m.dashboard_row_status_confirmed,
  completed: m.dashboard_row_status_completed,
} as const;
/** The statuses a row can be set to: the order statuses the server lets staff write, then the visit's own. */
const ROW_STATUSES = [...STAFF_ORDER_STATUSES, INSPECTION_STATUS.COMPLETED] as const;

/* ---- Render inspection row ---- */
// reportView=true on the Published tab: render a report-state badge and, for
// delivered/published rows, a "View report" deep-link into the public report.
export function DashboardInspectionRow({
  insp,
  reportView = false,
  tenantSlug,
  selectedIds,
  isColumnVisible,
  toggleSelect,
  transitionStatus,
  timeZone,
  canChangeStatus = true,
  orderStatusesOnly = false,
  canRestore = true,
  canOpenEditor = true,
}: DashboardInspectionRowProps) {
  const locale = useDisplayLocale();
  const currency = useDisplayCurrency();
  const shape = useTenantFormatPrefs();
  const isSelected = selectedIds.has(insp.id);
  const cancelled = insp.status === INSPECTION_STATUS.CANCELLED;
  const showReportLink =
    reportView && tenantSlug && isReportPublished(insp.reportStatus);
  // Completing is the one status change that asks first: the select sits under a thumb on a phone, and a mis-tap
  // would otherwise mark the on-site work finished with no way to tell. The select is controlled by `insp.status`,
  // so cancelling leaves it showing the stored value; nothing is sent until the dialog is confirmed.
  const [confirmingComplete, setConfirmingComplete] = useState(false);
  // Decided synchronously: two clicks on the confirm button can land before the dialog has re-rendered closed.
  const completeAsked = useRef(false);
  const chooseStatus = (status: string) => {
    if (status === INSPECTION_STATUS.COMPLETED && insp.status !== INSPECTION_STATUS.COMPLETED) {
      completeAsked.current = true;
      setConfirmingComplete(true);
      return;
    }
    transitionStatus(insp.id, status);
  };
  return (
    <div className="flex items-start sm:items-center gap-2 px-4 py-3 hover:bg-ih-bg-muted transition-colors group">
      <input
        type="checkbox"
        checked={isSelected}
        onChange={() => toggleSelect(insp.id)}
        className="accent-ih-primary shrink-0 mt-1 sm:mt-0"
      />
      <Link
        to={`/inspections/${insp.id}`}
        className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between sm:gap-0 flex-1 min-w-0"
      >
        <div className="flex-1 min-w-0">
          {isColumnVisible("propertyAddress") && (
            <p
              className="text-[13px] font-medium text-ih-fg-1 line-clamp-2 sm:line-clamp-none sm:truncate"
              title={insp.address || insp.propertyAddress || undefined}
            >
              {insp.address || insp.propertyAddress || m.dashboard_row_no_address()}
            </p>
          )}
          <div className="flex items-center gap-2 mt-0.5 flex-wrap">
            {isColumnVisible("clientName") && (
              <span
                className="text-[11px] text-ih-fg-3 min-w-0 max-w-full truncate"
                title={insp.clientName || undefined}
              >
                {insp.clientName || m.dashboard_row_no_client()}
              </span>
            )}
            {isColumnVisible("date") && insp.date && (
              <span className="text-[11px] text-ih-fg-3">
                &middot; {formatInspectionDateTime(insp.date, undefined, timeZone, { locale, ...shape })}
              </span>
            )}
            {isColumnVisible("agent") && insp.agentName && (
              <span className="text-[11px] text-ih-fg-3">
                &middot; {insp.agentName}
              </span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap sm:shrink-0 sm:ml-4">
          {isColumnVisible("statusIcons") && (
            <Pill tone={statusTone(insp.status)}>
              {insp.status.replace(/_/g, " ")}
            </Pill>
          )}
          {/* report-state badge (Published/to_review tabs) */}
          {insp.editingAgain === true && typeof insp.publishedVersionNumber === "number" && (
            <span data-testid="row-published-editing">
              <Pill tone="warning">{m.inspections_published_state_label({ version: insp.publishedVersionNumber })}</Pill>
            </span>
          )}
          {reportView && insp.reportStatus && REPORT_STATE_TONE[insp.reportStatus] && !(insp.editingAgain === true && typeof insp.publishedVersionNumber === "number") && (
            <Pill tone={REPORT_STATE_TONE[insp.reportStatus]}>
              {reportStateLabel(insp.reportStatus)}
            </Pill>
          )}
          {isColumnVisible("defectChips") && insp.defectStats && (
            <div className="flex gap-1">
              {insp.defectStats.safety > 0 && (
                <Pill tone="defect">{insp.defectStats.safety}S</Pill>
              )}
              {insp.defectStats.recommendation > 0 && (
                <Pill tone="monitor">{insp.defectStats.recommendation}R</Pill>
              )}
              {insp.defectStats.maintenance > 0 && (
                <Pill tone="info">{insp.defectStats.maintenance}M</Pill>
              )}
            </div>
          )}
          {/* P-4: `price` is the full authority chain — invoice, else the service
              snapshots, else the cached column — resolved server-side in
              getDashboardBuckets (IA-131). It arrives in integer CENTS, like every
              other `_cents` value, so it must be formatted rather than
              interpolated. This rendered `${insp.price}` raw for as long as it did
              because the cache tier reads 0 on real data: "$0" looks the same
              whichever unit you think it is in, and fixing the source is what
              turned it into "$45000". */}
          {isColumnVisible("price") && insp.price != null && (
            <span className="text-[11px] font-medium text-ih-fg-3">
              {formatDollars(insp.price, { locale, currency })}
            </span>
          )}
        </div>
      </Link>
      {/* Hover actions: open editor + status transition (visible on hover) */}
      <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity shrink-0 flex items-center gap-1.5">
        {canOpenEditor && (
          <Link
            to={`/inspections/${insp.id}/edit`}
            aria-label={m.dashboard_row_open_editor()}
            title={m.dashboard_row_open_editor()}
            onClick={(e) => e.stopPropagation()}
            className="inline-flex items-center justify-center h-6 w-6 rounded text-ih-fg-3 hover:bg-ih-bg-muted hover:text-ih-fg-1"
          >
            <Icon name="edit" size={14} />
          </Link>
        )}
        {/* #111: deep-link into the public report (Published tab, delivered/published only) */}
        {showReportLink && (
          <Link
            to={`/report-view/${tenantSlug}/${insp.id}`}
            aria-label={m.dashboard_row_view_report()}
            title={m.dashboard_row_view_report()}
            onClick={(e) => e.stopPropagation()}
            className="inline-flex items-center justify-center h-6 w-6 rounded text-ih-fg-3 hover:bg-ih-bg-muted hover:text-ih-fg-1"
          >
            <Icon name="share" size={14} />
          </Link>
        )}
        {/* #78 — NO "Cancelled" TO PICK. This dropdown PATCHes the status
            straight onto the inspection, which skips the fee ladder, the
            refund and the recorded reason that only `POST /:id/cancel`
            performs — so a cancellation taken from here left the money saying
            the job was still on. Cancelling lives on the inspection's own
            Lifecycle card, behind the priced confirmation. The API refuses this
            write regardless; the option is gone so the UI stops offering a door
            the server has closed.

            #81 — AND A CANCELLED ROW GETS NO DROPDOWN AT ALL, for the mirror
            reason. Leaving `cancelled` used to be a plain status write here,
            which was the product's ONLY recovery and did less than the endpoint
            built for the job: `POST /:id/uncancel` also restores the calendar
            entry. That endpoint is the one door now and this write refuses, so
            the cancelled cluster below shows the status and offers the button
            instead of four options the server would reject. */}
        {!cancelled && canChangeStatus && !(orderStatusesOnly && insp.status === INSPECTION_STATUS.COMPLETED) && (
          <select
            value={insp.status}
            onChange={(e) => chooseStatus(e.target.value)}
            onClick={(e) => e.stopPropagation()}
            className="h-6 px-1 rounded text-[16px] font-bold bg-ih-bg-muted text-ih-fg-2 border-0 outline-none cursor-pointer"
          >
            {(orderStatusesOnly ? STAFF_ORDER_STATUSES : ROW_STATUSES).map((status) => (
              <option key={status} value={status}>{STATUS_LABEL[status]()}</option>
            ))}
          </select>
        )}
      </div>
      {/* Outside the hover group for the same reason as the restore control below: the Modal renders inline. */}
      {confirmingComplete && (
        <ConfirmDialog
          open
          title={m.editor_finish_fieldwork_confirm_title()}
          message={m.editor_finish_fieldwork_confirm_body()}
          confirmLabel={m.inspections_hub_lifecycle_mark_complete()}
          tone="default"
          onConfirm={() => {
            if (!completeAsked.current) return;
            completeAsked.current = false;
            setConfirmingComplete(false);
            transitionStatus(insp.id, INSPECTION_STATUS.COMPLETED);
          }}
          onCancel={() => {
            completeAsked.current = false;
            setConfirmingComplete(false);
          }}
        />
      )}
      {/* OUTSIDE the hover group, and that is load-bearing twice over. The
          restore control carries a confirmation Modal, which renders INLINE
          rather than through a portal — an ancestor at `opacity-0` would both
          hide it and become the containing block its `fixed inset-0` backdrop
          resolves against, so the dialog would vanish the moment the pointer
          left the row. It is also the point of #81 that recovery is findable:
          a hover-only affordance is what made the old one undiscoverable. */}
      {cancelled && (
        <div className="shrink-0 flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
          <select
            value={insp.status}
            disabled
            aria-label={m.dashboard_row_status_cancelled()}
            className="h-6 px-1 rounded text-[16px] font-bold bg-ih-bg-muted text-ih-fg-2 border-0 outline-none disabled:opacity-100"
          >
            <option value="cancelled">{m.dashboard_row_status_cancelled()}</option>
          </select>
          {/* Not offered to staff: the server restores for them only a cancellation that recorded a status other than completed, which the list does not carry (the hub offers it where it is known). */}
          {canChangeStatus && canRestore && !orderStatusesOnly && (
            <RestoreInspectionAction
              inspectionId={insp.id}
              variant="ghost"
              className="h-6 px-1.5 text-[10px]"
            />
          )}
        </div>
      )}
    </div>
  );
}
