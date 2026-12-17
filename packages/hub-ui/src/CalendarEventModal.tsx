import { useState } from "react";
import type { ReactNode } from "react";
import { Modal } from "@inspectorhub/shared-ui";
import { calendarItemHref, isEventDraggable, type CalendarEvent } from "./calendar-helpers";
import { formatDate, formatDateTime } from "./format";
import { useHubMessages, type HubMessages } from "./messages";

/**
 * A status word the viewer can read.
 *
 * The modal used to print the raw column value with its underscores swapped for
 * spaces, so a Spanish UI showed "results received". These come from the
 * message catalogue, which follows the VIEWER'S LANGUAGE — deliberately not
 * `useDisplayLocale`, which resolves the tenant's locale SETTING and is the
 * reason the calendar chrome above still says "August 2026" under a Spanish UI.
 * Language follows the viewer; only date SHAPE follows the tenant.
 */
function statusLabel(messages: HubMessages, status: string): string {
  // The visit lifecycle values, as the host's feed sends them; the package
  // cannot import the server status module that owns the constants.
  if (status === "scheduled") return messages.label_status_scheduled();
  if (status === "completed") return messages.label_status_completed();
  if (status === "cancelled") return messages.label_status_cancelled();
  if (status === "results_received") return messages.calendar_event_status_results_received();
  // Inspection lifecycle values (draft/in_progress/delivered/…) already have
  // their own labels elsewhere; until this modal is taught them, the legacy
  // rendering is better than a blank.
  return status.replace(/_/g, " ");
}

interface CalendarEventModalProps {
  event: CalendarEvent;
  open: boolean;
  displayTz: string;
  locale: string;
  onClose: () => void;
  /**
   * #501 — the touch/keyboard alternative to drag-and-drop: pick a date and
   * move the inspection there. Only offered for draggable (inspection) events;
   * the calendar page wires it to the same reschedule submit as a drop.
   */
  onMove?: (eventId: string, date: string) => void;
  /** Open the inspection behind this event (the host navigates). */
  onOpenInspection?: (href: string) => void;
  /**
   * Render the open-inspection action as the host's link (a real anchor, so
   * long-press / open-in-new-tab keep working on the web). Without it the
   * action is a button wired to `onOpenInspection`.
   */
  renderInspectionLink?: (href: string, className: string, onClick: () => void, label: string) => ReactNode;
}

export function CalendarEventModal({ event, open, displayTz, locale, onClose, onMove, onOpenInspection, renderInspectionLink }: CalendarEventModalProps) {
  const messages = useHubMessages();
  // ONE function decides the destination, and it is allowed to answer "nowhere"
  // — a company holiday used to render an "Open inspection" button pointing at
  // `/inspections/holiday:2026-08-04`. See `calendarItemHref`.
  const href = calendarItemHref(event);
  // An ALL-DAY item is a civil day, not an instant. Converting one through the
  // viewer's zone is the calendar off-by-one in its purest form: a holiday
  // stored as `2026-08-27` was rendered as "Aug 26, 2026, 8:00 PM EDT" — the
  // wrong DAY, with a time nobody ever set. `timeZone: 'UTC'` here is
  // deliberate and is not a display choice: `formatDate` anchors a civil string
  // at UTC midnight, so formatting it back in UTC returns the day as written.
  const allDay = event.extendedProps?.allDay === true;
  const kind = event.extendedProps?.kind;
  const movable = onMove !== undefined && isEventDraggable(event);
  // Seeded from the opened event's day; the page keys the modal by event id,
  // so opening another event remounts and re-seeds rather than carrying the
  // last event's date over.
  const [moveDate, setMoveDate] = useState(event.civilDate || "");

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={event.title}
      size="sm"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-4 rounded-md border border-ih-border text-[13px] font-medium text-ih-fg-3"
          >
            {messages.common_close()}
          </button>
          {href &&
            (renderInspectionLink ? (
              // A real link, not a navigate() handler: an inspector in a
              // driveway long-presses to open the job in another tab, and a
              // <button> gives them nothing to press. The host renders its
              // anchor through this slot.
              renderInspectionLink(
                href,
                "h-8 px-4 rounded-md bg-ih-primary text-ih-fg-inverse font-bold text-[13px] hover:bg-ih-primary-600 inline-flex items-center",
                onClose,
                messages.calendar_event_open_inspection(),
              )
            ) : (
              <button
                type="button"
                onClick={() => {
                  onOpenInspection?.(href);
                  onClose();
                }}
                className="h-8 px-4 rounded-md bg-ih-primary text-ih-fg-inverse font-bold text-[13px] hover:bg-ih-primary-600 inline-flex items-center"
              >
                {messages.calendar_event_open_inspection()}
              </button>
            ))}
        </>
      }
    >
      <div className="space-y-2 text-[13px] text-ih-fg-3">
        <p>
          <span className="font-bold text-ih-fg-3 text-[11px] uppercase">{messages.calendar_event_date_label()}</span>{" "}
          {!event.start
            ? messages.calendar_event_na()
            : allDay
              ? formatDate(event.civilDate || event.start, { locale, timeZone: "UTC" })
              : formatDateTime(event.start, { locale, timeZone: displayTz })}
        </p>
        {/* The wall clock the SERVER already resolved in the viewer's effective
            zone. Never re-derived from `start` here — that is the calendar
            off-by-one, and a visit computed as "48 hours later" is exactly the
            item whose hour moves across a DST boundary. */}
        {event.startTime && (
          <p>
            <span className="font-bold text-ih-fg-3 text-[11px] uppercase">{messages.calendar_event_time_label()}</span>{" "}
            {event.endTime
              ? messages.calendar_event_time_range({ start: event.startTime, end: event.endTime })
              : event.startTime}
          </p>
        )}
        {event.status && (
          <p>
            <span className="font-bold text-ih-fg-3 text-[11px] uppercase">{messages.calendar_event_status_label()}</span>{" "}
            {statusLabel(messages, event.status)}
          </p>
        )}
        {/* #501 — external busy time used to swallow the tap entirely: no
            modal, no feedback. It opens now, and says what it is instead of
            pretending to be a job with details behind it. */}
        {kind === "external_busy" && (
          <p className="text-ih-fg-3">{messages.calendar_event_external_busy()}</p>
        )}
        {/* #501 — the touch/keyboard alternative to drag-and-drop. Same
            reschedule as a drop; the toast on the calendar confirms it (and
            offers Undo), so the modal just closes. */}
        {movable && (
          <div className="pt-2 border-t border-ih-border space-y-2">
            <p className="font-bold text-ih-fg-3 text-[11px] uppercase">{messages.calendar_event_move_title()}</p>
            <div className="flex items-center gap-2">
              <label className="sr-only" htmlFor="calendar-event-move-date">{messages.calendar_event_move_date_label()}</label>
              <input
                id="calendar-event-move-date"
                type="date"
                value={moveDate}
                onChange={(e) => setMoveDate(e.target.value)}
                className="h-11 min-w-0 flex-1 rounded-md border border-ih-border bg-ih-bg-card px-3 text-[16px] text-ih-fg-1"
              />
              <button
                type="button"
                disabled={!moveDate || moveDate === event.civilDate}
                onClick={() => {
                  if (!moveDate || moveDate === event.civilDate) return;
                  onMove(event.id, moveDate);
                  onClose();
                }}
                className="h-11 shrink-0 px-4 rounded-md bg-ih-primary text-ih-fg-inverse font-bold text-[13px] hover:bg-ih-primary-600 disabled:opacity-40"
              >
                {messages.calendar_event_move_button()}
              </button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
