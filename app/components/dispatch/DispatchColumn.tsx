/**
 * The board's column primitives: the shared hour gutter, one inspector's
 * column, and the card that sits on it.
 *
 * Split out of `DispatchBoard.tsx` when that file crossed the 400-line gate.
 * The seam is deliberate rather than arbitrary — everything here is presentation
 * driven entirely by props, while the board keeps the state, the fetcher and
 * the drop decisions. Nothing in this file knows what a drop MEANS.
 */
import { Link } from "react-router";
import { m } from "~/paraglide/messages";
import {
  bucketColumn,
  cardGeometry,
  cardTone,
  hourLabel,
  inspectorLabel,
  isDraggableItem,
  minuteFromOffsetY,
  minuteToHm,
  offsetYFromMinute,
  HOUR_HEIGHT_PX,
  type DispatchInspector,
  type DispatchItem,
} from "./dispatch-helpers";

export function TimeGutter({
  hours,
  axisPx,
  allDayPx,
}: {
  hours: number[];
  axisPx: number;
  allDayPx: number;
}) {
  return (
    <div className="sticky left-0 z-10 w-16 shrink-0 border-r border-ih-border bg-ih-bg-card">
      {/* Two spacers, not one: the gutter has to line up with BOTH the column
          heading and the all-day strip, or every card sits an all-day row off.
          The strip height is computed by the board and shared, for the same
          reason — see `allDayStripPx`. */}
      <div className="h-10 border-b border-ih-border" />
      <div
        className="border-b border-ih-border pr-2 pt-2 text-right text-[10px] font-bold text-ih-fg-3"
        style={{ height: `${allDayPx}px` }}
      >
        {m.calendar_all_day()}
      </div>
      <div className="relative" style={{ height: `${axisPx}px` }}>
        {hours.map((hour, index) => {
          const label = hourLabel(hour);
          return (
            /* fg-3, not the day calendar's fg-4: fg-4 measured 3.07:1 against
               the dark card surface, and an hour label is the one thing on this
               axis a reader must be able to resolve. */
            <div
              key={hour}
              className="absolute right-0 pr-2 text-[11px] font-bold text-ih-fg-3"
              style={{ top: `${index * HOUR_HEIGHT_PX}px` }}
            >
              {label.hour12}:00 {label.meridiem}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function InspectorColumn({
  inspector,
  items,
  hours,
  axisPx,
  allDayPx,
  draggingId,
  pendingId,
  hoverMinute,
  onDragStartItem,
  onDragEndItem,
  onDragOverAxis,
  onDragLeaveAxis,
  onDropAxis,
  slotIntervalMin,
  onMoveItem,
}: {
  inspector: DispatchInspector;
  items: DispatchItem[];
  hours: number[];
  axisPx: number;
  allDayPx: number;
  draggingId: string | null;
  /** #508 — the item whose reschedule is in flight, or null. Only that card
   *  reads as pending; the board no longer freezes whole. */
  pendingId: string | null;
  hoverMinute: number | null;
  onDragStartItem: (id: string) => void;
  onDragEndItem: () => void;
  onDragOverAxis: (minute: number) => void;
  onDragLeaveAxis: () => void;
  onDropAxis: (event: React.DragEvent<HTMLDivElement>) => void;
  slotIntervalMin: number;
  /** #501 — open the touch "Move" dialog for this card. */
  onMoveItem: (item: DispatchItem) => void;
}) {
  const { timed, untimed } = bucketColumn(items, inspector.id);

  return (
    <div
      className="w-56 shrink-0 border-r border-ih-border last:border-r-0"
      data-inspector-id={inspector.id}
      data-testid="dispatch-column"
    >
      <div className="flex h-10 items-center gap-2 border-b border-ih-border px-2">
        <span className="truncate text-[12px] font-bold text-ih-fg-1" title={inspectorLabel(inspector)}>
          {inspectorLabel(inspector)}
        </span>
        <span className="ml-auto shrink-0 text-[11px] text-ih-fg-3">{timed.length + untimed.length}</span>
      </div>

      {/* Height comes from the board, shared with the gutter and every sibling
          column — a strip that sized itself would offset this column's axis.
          `overflow-y-auto` stays as the last resort past ALL_DAY_MAX_ENTRIES. */}
      <div
        className="space-y-1 overflow-y-auto border-b border-ih-border p-1"
        style={{ height: `${allDayPx}px` }}
        data-testid="dispatch-all-day-strip"
      >
        {untimed.map((item) => (
          <AllDayEntry
            key={item.id}
            item={item}
            dragging={draggingId === item.id}
            pending={pendingId === item.id}
            onDragStartItem={onDragStartItem}
            onDragEndItem={onDragEndItem}
            onMoveItem={onMoveItem}
          />
        ))}
      </div>

      <div
        className="relative"
        style={{ height: `${axisPx}px` }}
        data-dispatch-dropzone={inspector.id}
        onDragOver={(event) => {
          // A fast drag can reach this handler before the dragstart re-render
          // lands `draggingId`, and without preventDefault the browser refuses
          // the drop outright. The drag carries its id in dataTransfer, which
          // is synchronous, so a board drag is recognised either way — a
          // foreign drag (no state, no text/plain type) is still ignored.
          // Found by Chrome verification: Playwright's dragTo is fast enough
          // to hit the race, and the drop silently never landed.
          const isBoardDrag = draggingId !== null
            || event.dataTransfer?.types?.includes("text/plain");
          if (!isBoardDrag) return;
          // Without preventDefault the browser refuses the drop outright — this
          // is what makes the element a drop target, not just a hover surface.
          event.preventDefault();
          const rect = event.currentTarget.getBoundingClientRect();
          onDragOverAxis(minuteFromOffsetY(event.clientY - rect.top, slotIntervalMin));
        }}
        onDragLeave={onDragLeaveAxis}
        onDrop={onDropAxis}
      >
        {hours.map((hour, index) => (
          <div
            key={hour}
            className="absolute inset-x-0 border-b border-ih-border"
            style={{ top: `${index * HOUR_HEIGHT_PX}px`, height: `${HOUR_HEIGHT_PX}px` }}
          />
        ))}

        {hoverMinute != null && (
          <div
            className="pointer-events-none absolute inset-x-0 z-20 border-t-2 border-dashed border-ih-primary"
            style={{ top: `${offsetYFromMinute(hoverMinute)}px` }}
            data-testid="dispatch-drop-indicator"
            data-drop-minute={hoverMinute}
          >
            <span className="ml-1 rounded bg-ih-primary px-1 text-[10px] font-bold text-ih-fg-inverse">
              {minuteToHm(hoverMinute)}
            </span>
          </div>
        )}

        {timed.length === 0 && untimed.length === 0 && (
          <p className="absolute inset-x-0 top-4 text-center text-[11px] text-ih-fg-3">
            {m.dispatch_empty_day()}
          </p>
        )}

        {timed.map((item) => (
          <DispatchCard
            key={item.id}
            item={item}
            dragging={draggingId === item.id}
            pending={pendingId === item.id}
            onDragStartItem={onDragStartItem}
            onDragEndItem={onDragEndItem}
            onMoveItem={onMoveItem}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * One untimed item in the all-day strip.
 *
 * It used to be a bare `<div>` with the title in it: no link, no drag handle, no
 * handler anywhere up the tree. That is what made the board read as a read-only
 * poster — and because the feed put EVERY timed inspection in this strip, it was
 * the only kind of card most boards ever showed. The affordances are the same
 * ones the axis card already had, wired to the same drop handlers: drag it onto
 * an hour to give it a time and an owner in one gesture, or open it.
 */
function AllDayEntry({
  item,
  dragging,
  pending,
  onDragStartItem,
  onDragEndItem,
  onMoveItem,
}: {
  item: DispatchItem;
  dragging: boolean;
  /** #508 — its reschedule is in flight: dimmed, not draggable again, and
   *  saying so, while the rest of the board stays usable. */
  pending: boolean;
  onDragStartItem: (id: string) => void;
  onDragEndItem: () => void;
  onMoveItem: (item: DispatchItem) => void;
}) {
  const draggable = isDraggableItem(item) && !pending;
  return (
    <div
      data-item-id={item.id}
      data-inspection-id={item.inspectionId ?? item.id}
      data-testid="dispatch-all-day-entry"
      data-pending={pending || undefined}
      aria-busy={pending || undefined}
      draggable={draggable}
      title={pending ? m.dispatch_card_pending() : draggable ? m.dispatch_card_grip() : item.title}
      onDragStart={(event) => {
        event.dataTransfer.setData("text/plain", item.id);
        event.dataTransfer.effectAllowed = "move";
        onDragStartItem(item.id);
      }}
      onDragEnd={onDragEndItem}
      // #501 — strip rows were 21px: untappable and, with no Move button, the
      // only way to give an untimed job a time was a drag. Rows are 36px now
      // with their own Move button (see ALL_DAY_ENTRY_PX).
      className={`flex min-h-9 items-center gap-1 rounded px-2 py-0.5 text-[11px] font-bold ${cardTone(item.kind)}${dragging ? " opacity-40" : ""}${pending ? " opacity-60" : ""}${draggable ? " cursor-grab" : ""}`}
    >
      {item.inspectionId ? (
        <Link to={`/inspections/${item.inspectionId}`} className="min-w-0 flex-1 truncate hover:underline">
          {item.title}
          {pending ? ` · ${m.dispatch_card_pending()}` : ""}
        </Link>
      ) : (
        <span className="min-w-0 flex-1 truncate">
          {item.title}
          {pending ? ` · ${m.dispatch_card_pending()}` : ""}
        </span>
      )}
      {draggable && (
        <button
          type="button"
          onClick={(event) => { event.stopPropagation(); onMoveItem(item); }}
          aria-label={m.dispatch_move_title()}
          className="h-9 shrink-0 rounded bg-ih-fg-inverse/25 px-2 text-[11px] font-bold text-ih-fg-inverse hover:bg-ih-fg-inverse/40"
        >
          {m.dispatch_move_button()}
        </button>
      )}
    </div>
  );
}

function DispatchCard({
  item,
  dragging,
  pending,
  onDragStartItem,
  onDragEndItem,
  onMoveItem,
}: {
  item: DispatchItem;
  dragging: boolean;
  /** #508 — its reschedule is in flight: dimmed, not draggable again, and
   *  saying so, while the rest of the board stays usable. */
  pending: boolean;
  onDragStartItem: (id: string) => void;
  onDragEndItem: () => void;
  onMoveItem: (item: DispatchItem) => void;
}) {
  const geometry = cardGeometry(item);
  if (!geometry) return null;
  const draggable = isDraggableItem(item) && !pending;

  const body = (
    <>
      <span className="flex items-center gap-1">
        {draggable && (
          <span
            data-drag-handle
            aria-label={m.dispatch_card_grip()}
            className="cursor-grab select-none text-[11px] leading-none opacity-80"
          >
            ⠿
          </span>
        )}
        <span className="truncate">{item.title}</span>
      </span>
      <span className="mt-0.5 block truncate text-[10px] font-normal opacity-90">
        {item.startTime}
        {item.endTime ? `-${item.endTime}` : ""}
        {geometry.clippedStart ? ` ${m.dispatch_card_before_axis()}` : ""}
        {geometry.clippedEnd ? ` ${m.dispatch_card_after_axis()}` : ""}
        {pending ? ` · ${m.dispatch_card_pending()}` : ""}
      </span>
    </>
  );

  return (
    <div
      data-item-id={item.id}
      data-inspection-id={item.inspectionId ?? ""}
      data-testid="dispatch-card"
      data-pending={pending || undefined}
      aria-busy={pending || undefined}
      draggable={draggable}
      onDragStart={(event) => {
        event.dataTransfer.setData("text/plain", item.id);
        event.dataTransfer.effectAllowed = "move";
        onDragStartItem(item.id);
      }}
      onDragEnd={onDragEndItem}
      className={`absolute inset-x-1 overflow-hidden rounded-lg px-2 py-1 text-[11px] font-bold ${cardTone(item.kind)}${dragging ? " opacity-40" : ""}${pending ? " opacity-60" : ""}`}
      style={{ top: `${geometry.topPx}px`, height: `${geometry.heightPx}px` }}
    >
      {item.inspectionId ? (
        <Link to={`/inspections/${item.inspectionId}`} className="block hover:underline">
          {body}
        </Link>
      ) : (
        body
      )}
      {/* #501 — the touch alternative to dragging the card. A sibling of the
          Link, not inside it: a button inside a link is not a control a
          thumb can mean. Short cards clip it (overflow-hidden) but the
          visible part stays tappable; the dialog it opens is full-size. */}
      {draggable && (
        <button
          type="button"
          onClick={(event) => { event.stopPropagation(); onMoveItem(item); }}
          aria-label={m.dispatch_move_title()}
          className="absolute right-1 top-1 h-6 rounded bg-ih-fg-inverse/25 px-2 text-[11px] font-bold text-ih-fg-inverse hover:bg-ih-fg-inverse/40"
        >
          {m.dispatch_move_button()}
        </button>
      )}
    </div>
  );
}
