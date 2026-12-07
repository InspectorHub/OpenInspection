import { useEffect, useMemo, useRef, useState } from "react";
import { EmptyState } from "@core/shared-ui";
import { useGuardedSubmit } from "~/hooks/useGuardedSubmit";
import { m } from "~/paraglide/messages";
import { pushToast } from "~/hooks/useToast";
import { UnassignedLane } from "./UnassignedLane";
import { ConflictModal } from "./ConflictModal";
import { DispatchMoveDialog } from "./DispatchMoveDialog";
import { InspectorColumn, TimeGutter } from "./DispatchColumn";
import {
  allDayStripPx,
  axisHeightPx,
  boardHours,
  closureItems,
  currentStartMs,
  isDraggableItem,
  maxUntimedCount,
  minuteFromOffsetY,
  minuteToEpochMs,
  minutesOfDay,
  type DispatchItem,
  type DispatchPayload,
  type RescheduleResult,
  type ScheduleConflict,
} from "./dispatch-helpers";

/**
 * The dispatch board: one column per schedulable person, one shared time axis,
 * and the unassigned lane pinned to the left.
 *
 * Dragging uses the platform's own HTML5 drag-and-drop, the same mechanism the
 * calendar's day/week/month views already use. The plan reached for sortablejs
 * because it is already a dependency — but sortablejs REORDERS DOM CHILDREN,
 * and every card here is absolutely positioned on a time axis. Its drop model
 * ("between these two siblings") cannot express this board's only question,
 * "which pixel did you let go at", and making it answer that means mutating the
 * DOM and then undoing the mutation so React can re-render from server state.
 * HTML5 DnD answers it directly with `clientY`, adds no dependency either, and
 * leaves React the single source of truth.
 *
 * A drop is one write: `PATCH /api/inspections/:id/schedule` through the route
 * action, carrying both the new instant and the new lead. Time and ownership
 * move together because a dispatcher's gesture moves them together — two calls
 * would leave a window where the board shows a job at a time nobody owns.
 */
export function DispatchBoard({ board }: { board: DispatchPayload }) {
  // #106 - a drop reschedules a real appointment.
  // submit-guard-allow-no-busy: the submit fires on a drop, not a button, and the pending affordance is the moved card itself — pendingId dims it, marks it "· Moving…", and makes it undraggable, while the board carries aria-busy — so there is no control for `busy` to disable.
  const { fetcher, submit } = useGuardedSubmit<RescheduleResult>();
  // #508 — WHICH card is in flight, not whether the board is. The board used
  // to freeze whole (`busy` → `pointer-events-none opacity-60`) while any
  // reschedule was in flight, so a slow write stopped the dispatcher doing
  // anything else. Only the moved card is pending now; the rest stays usable.
  const [pendingId, setPendingId] = useState<string | null>(null);
  const hours = boardHours();
  const closures = closureItems(board.items);
  const axisPx = axisHeightPx();
  // ONE strip height for the gutter and every column: they are separate vertical
  // stacks, so a per-column height would offset the busier column's whole axis.
  const allDayPx = useMemo(
    () => allDayStripPx(maxUntimedCount(board.items, board.inspectors)),
    [board.items, board.inspectors],
  );

  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [hover, setHover] = useState<{ inspectorId: string; minute: number } | null>(null);
  const [blocked, setBlocked] = useState<ScheduleConflict[] | null>(null);
  // #501 — the card the touch "Move" dialog is open for, with the inspector
  // whose column it came from (the dialog's assignee seed; "" for the lane).
  const [moveTarget, setMoveTarget] = useState<{ item: DispatchItem; inspectorId: string } | null>(null);

  const byId = useMemo(
    () => new Map(board.items.map((item) => [item.id, item])),
    [board.items],
  );

  // Report each result once. `fetcher.data` survives across re-renders, so a
  // plain effect on it would re-toast on every unrelated state change — the
  // board has several (hover, drag id), and a warning that reappears when you
  // move the mouse reads as a second failure.
  const handled = useRef<RescheduleResult | null>(null);
  useEffect(() => {
    const data = fetcher.data;
    if (!data || fetcher.state !== "idle" || handled.current === data) return;
    handled.current = data;
    // Whatever the outcome, the write has settled: the card is no longer
    // pending. A revalidation follows the action, so the board re-renders
    // from the new server state either way.
    setPendingId(null);
    if (data.ok) {
      if (data.conflicts && data.conflicts.length > 0) {
        pushToast({ message: m.dispatch_toast_overlap(), variant: "warning", durationMs: 6000 });
      }
      return;
    }
    if (data.code === "SCHEDULE_CONFLICT") {
      setBlocked(data.conflicts ?? []);
      return;
    }
    pushToast({
      message: data.message || m.dispatch_toast_failed(),
      variant: "error",
      durationMs: 6000,
    });
  }, [fetcher.data, fetcher.state]);

  /**
   * Which card is being dropped, read from the DRAG ITSELF.
   *
   * `draggingId` state is set in `dragstart`, and a handler closure only sees
   * it after React has re-rendered. A real browser leaves many frames between
   * the two events so that usually happens — but "usually" is the whole bug:
   * a drop that lands before the re-render read `null` and silently did
   * nothing. `dataTransfer` carries the id through the gesture with no render
   * in between, which is what it is for. State stays the fallback (and drives
   * the hover indicator, where a frame of lag is invisible).
   */
  function draggedFrom(event: React.DragEvent<HTMLElement>): DispatchItem | null {
    const id = event.dataTransfer?.getData("text/plain") || draggingId;
    return id ? byId.get(id) ?? null : null;
  }

  function move(item: DispatchItem, startMs: number, leadInspectorId: string) {
    if (!item.inspectionId) return;
    // The guarded submit refuses a second write while one is in flight. That
    // used to be unreachable behind the board-wide freeze; with the freeze
    // gone a second drop CAN land mid-write, and a silent refusal would read
    // as a move that worked. Say so, and mark only this card pending.
    const sent = submit(
      {
        intent: "reschedule",
        inspectionId: item.inspectionId,
        scheduledStartMs: String(startMs),
        leadInspectorId,
      },
      { method: "post" },
    );
    if (!sent) {
      pushToast({ message: m.dispatch_toast_still_moving(), variant: "warning", durationMs: 6000 });
      return;
    }
    setPendingId(item.id);
  }

  function dropOnColumn(inspectorId: string, event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    const dragged = draggedFrom(event);
    setHover(null);
    setDraggingId(null);
    if (!dragged || !isDraggableItem(dragged)) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const minute = minuteFromOffsetY(event.clientY - rect.top, board.slotIntervalMin);
    // A drop with no usable pointer position is not a time. Sending it anyway
    // would post NaN milliseconds and move the job to the epoch.
    if (!Number.isFinite(minute)) return;
    move(dragged, minuteToEpochMs(board, minute), inspectorId);
  }

  // Dropping into the lane is an UNASSIGN, not a reschedule: the time the job
  // was pencilled in for is exactly what a dispatcher is still holding while
  // they look for someone to work it, so the instant is carried over unchanged.
  function dropOnLane(event: React.DragEvent<HTMLElement>) {
    event.preventDefault();
    const dragged = draggedFrom(event);
    setHover(null);
    setDraggingId(null);
    if (!dragged || !isDraggableItem(dragged)) return;
    const startMs = currentStartMs(dragged, board);
    // An untimed job has no instant to carry, and the schedule write needs one.
    // Say WHAT to do about it: this used to report the generic move failure,
    // which reads as a network error and leaves the dispatcher unsure whether
    // the job moved. (A timed job can also lack an instant — a pre-axis time on
    // a clock-change day, where the wall-clock fallback refuses to guess an
    // hour off — and for that one the generic failure still stands.)
    if (startMs == null) {
      if (minutesOfDay(dragged.startTime) == null) {
        pushToast({ message: m.dispatch_toast_untimed_unassign(), variant: "error", durationMs: 6000 });
      } else {
        pushToast({ message: m.dispatch_toast_failed(), variant: "error", durationMs: 6000 });
      }
      return;
    }
    move(dragged, startMs, "");
  }


  return (
    <>
      <div
        className="overflow-hidden rounded-lg border border-ih-border bg-ih-bg-card"
        aria-busy={pendingId !== null}
        data-testid="dispatch-board"
      >
        {closures.length > 0 && (
          <div className="flex flex-wrap gap-2 border-b border-ih-border bg-ih-bg-muted px-3 py-2">
            {/* bg-ih-fg-3, not fg-4: inverse text on fg-4 is 2.56:1 in light
                and 3.75:1 in dark. On fg-3 the same pill is 4.76:1 / 6.96:1. */}
            {closures.map((closure) => (
              <span
                key={closure.id}
                className="rounded-full bg-ih-fg-3 px-3 py-1 text-[11px] font-bold text-ih-fg-inverse"
              >
                {m.dispatch_closed_prefix()}: {closure.title}
              </span>
            ))}
          </div>
        )}

        <div className="flex">
          <UnassignedLane
            items={board.unassigned}
            draggingId={draggingId}
            pendingId={pendingId}
            onDragStartItem={setDraggingId}
            onDragEndItem={() => setDraggingId(null)}
            onDropItem={dropOnLane}
            onMoveItem={(item) => setMoveTarget({ item, inspectorId: "" })}
          />

          {board.inspectors.length === 0 ? (
            <div className="flex-1 p-6">
              <EmptyState
                title={m.dispatch_no_inspectors_title()}
                description={m.dispatch_no_inspectors_body()}
              />
            </div>
          ) : (
            <div className="flex-1 overflow-x-auto" data-testid="dispatch-columns-scroller">
              {/* Dispatch is a desktop-first surface. On a narrow screen the
                  columns scroll sideways rather than reflow — a stacked board
                  is a list, and a list cannot show two people's 10:00 at once,
                  which is the entire reason to open this page. Say so, once,
                  where the gesture is needed. */}
              <p className="px-2 py-1 text-[11px] text-ih-fg-3 lg:hidden">
                {m.dispatch_scroll_hint()}
              </p>
              <div className="flex min-w-max">
                <TimeGutter hours={hours} axisPx={axisPx} allDayPx={allDayPx} />
                {board.inspectors.map((inspector) => (
                  <InspectorColumn
                    key={inspector.id}
                    inspector={inspector}
                    items={board.items}
                    hours={hours}
                    axisPx={axisPx}
                    allDayPx={allDayPx}
                    draggingId={draggingId}
                    pendingId={pendingId}
                    hoverMinute={hover?.inspectorId === inspector.id ? hover.minute : null}
                    onDragStartItem={setDraggingId}
                    onDragEndItem={() => { setDraggingId(null); setHover(null); }}
                    onDragOverAxis={(minute) => setHover({ inspectorId: inspector.id, minute })}
                    onDragLeaveAxis={() => setHover(null)}
                    onDropAxis={(event) => dropOnColumn(inspector.id, event)}
                    slotIntervalMin={board.slotIntervalMin}
                    onMoveItem={(item) => setMoveTarget({ item, inspectorId: inspector.id })}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      <ConflictModal
        open={blocked !== null}
        conflicts={blocked ?? []}
        onClose={() => setBlocked(null)}
      />

      {moveTarget && (
        <DispatchMoveDialog
          key={moveTarget.item.id}
          item={moveTarget.item}
          boardDate={board.date}
          currentInspectorId={moveTarget.inspectorId}
          inspectors={board.inspectors}
          open
          onClose={() => setMoveTarget(null)}
          onMove={(item, startMs, leadInspectorId) => move(item, startMs, leadInspectorId)}
        />
      )}
    </>
  );
}
