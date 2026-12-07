import { useState } from "react";
import { Modal } from "@core/shared-ui";
import { civilToInstantISO } from "~/lib/civil-time";
import { useSchedulingTimeZone } from "~/hooks/useSessionContext";
import { inspectorLabel, type DispatchInspector, type DispatchItem } from "./dispatch-helpers";
import { m } from "~/paraglide/messages";

/**
 * #501 — the touch alternative to dragging a dispatch card.
 *
 * A drag needs a pointer that stays down across a column; a phone in a
 * driveway has a thumb. The dialog asks the same three questions a drop
 * answers — which day, what time, whose day — and submits the same
 * reschedule write the board's drop handler does, so the toast/conflict
 * outcomes are identical. The time is read in the tenant's scheduling zone,
 * the same zone the wizard reads it in.
 */
export function DispatchMoveDialog({
  item,
  boardDate,
  currentInspectorId,
  inspectors,
  open,
  onClose,
  onMove,
}: {
  item: DispatchItem;
  boardDate: string;
  currentInspectorId: string;
  inspectors: DispatchInspector[];
  open: boolean;
  onClose: () => void;
  onMove: (item: DispatchItem, startMs: number, leadInspectorId: string) => void;
}) {
  const timeZone = useSchedulingTimeZone();
  // Seeded from the card being moved; the board keys the dialog by item id,
  // so moving another card remounts and re-seeds rather than carrying the
  // last card's day and time over.
  const [date, setDate] = useState(boardDate);
  const [time, setTime] = useState(item.startTime ?? "09:00");
  const [inspectorId, setInspectorId] = useState(currentInspectorId);

  function handleMove() {
    const startMs = Date.parse(civilToInstantISO(date, time, timeZone));
    if (!date || !time || !Number.isFinite(startMs) || startMs <= 0) return;
    onMove(item, startMs, inspectorId);
    onClose();
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={m.dispatch_move_title()}
      size="sm"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="h-11 px-4 rounded-md border border-ih-border text-[13px] font-medium text-ih-fg-3"
          >
            {m.common_cancel()}
          </button>
          <button
            type="button"
            onClick={handleMove}
            className="h-11 px-4 rounded-md bg-ih-primary text-ih-fg-inverse font-bold text-[13px] hover:bg-ih-primary-600"
          >
            {m.dispatch_move_button()}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-[13px] font-bold text-ih-fg-1">{item.title}</p>
        <div>
          <label htmlFor="dispatch-move-date" className="block text-[12px] font-bold text-ih-fg-3 mb-1.5">
            {m.dispatch_move_date_label()}
          </label>
          <input
            id="dispatch-move-date"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="w-full h-11 px-3 rounded-md border border-ih-border bg-ih-bg-card text-[16px] text-ih-fg-1"
          />
        </div>
        <div>
          <label htmlFor="dispatch-move-time" className="block text-[12px] font-bold text-ih-fg-3 mb-1.5">
            {m.dispatch_move_time_label()}
          </label>
          <input
            id="dispatch-move-time"
            type="time"
            value={time}
            onChange={(e) => setTime(e.target.value)}
            className="w-full h-11 px-3 rounded-md border border-ih-border bg-ih-bg-card text-[16px] text-ih-fg-1"
          />
        </div>
        <div>
          <label htmlFor="dispatch-move-inspector" className="block text-[12px] font-bold text-ih-fg-3 mb-1.5">
            {m.dispatch_move_inspector_label()}
          </label>
          <select
            id="dispatch-move-inspector"
            value={inspectorId}
            onChange={(e) => setInspectorId(e.target.value)}
            className="w-full h-11 px-3 rounded-md border border-ih-border bg-ih-bg-card text-[16px] text-ih-fg-1"
          >
            <option value="">{m.dispatch_move_unassigned()}</option>
            {inspectors.map((inspector) => (
              <option key={inspector.id} value={inspector.id}>
                {inspectorLabel(inspector)}
              </option>
            ))}
          </select>
        </div>
      </div>
    </Modal>
  );
}
