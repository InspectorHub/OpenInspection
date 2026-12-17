import { civilDateOf, eventColor, isEventDraggable, type CalendarEvent } from "./calendar-helpers";
import { useHubMessages, type HubMessages } from "./messages";

function weekdayHeaders(messages: HubMessages): Array<{ key: string; label: () => string }> {
  return [
    { key: "sun", label: () => messages.calendar_weekday_sun() },
    { key: "mon", label: () => messages.calendar_weekday_mon() },
    { key: "tue", label: () => messages.calendar_weekday_tue() },
    { key: "wed", label: () => messages.calendar_weekday_wed() },
    { key: "thu", label: () => messages.calendar_weekday_thu() },
    { key: "fri", label: () => messages.calendar_weekday_fri() },
    { key: "sat", label: () => messages.calendar_weekday_sat() },
  ];
}

export function MonthView({
  firstDay,
  daysInMonth,
  year,
  month,
  getEventsForDate,
  isToday,
  handleDayClick,
  setDragTarget,
  handleDrop,
  handleEventClick,
  onShowDay,
}: {
  firstDay: number;
  daysInMonth: number;
  year: number;
  month: number;
  getEventsForDate: (civilDate: string) => CalendarEvent[];
  isToday: (day: number) => boolean;
  handleDayClick: (dateStr: string) => void;
  setDragTarget: (target: string | null) => void;
  handleDrop: (eventId: string, newDate: string) => void;
  handleEventClick: (ev: CalendarEvent) => void;
  /** #501 — jump to Day view for this date (the 4th+ jobs on a busy day). */
  onShowDay: (civilDate: string) => void;
}) {
  const messages = useHubMessages();
  return (
    <div className="bg-ih-bg-card border border-ih-border rounded-lg overflow-hidden">
          <div className="grid grid-cols-7">
            {weekdayHeaders(messages).map(({ key, label }) => (
              <div key={key} className="py-2 px-3 text-center text-[11px] font-bold uppercase tracking-wide text-ih-fg-3 border-b border-ih-border">
                {label()}
              </div>
            ))}
            {Array.from({ length: firstDay }).map((_, i) => (
              <div key={`empty-${i}`} className="min-h-[90px] border-b border-r border-ih-border bg-ih-bg-muted" />
            ))}
            {Array.from({ length: daysInMonth }).map((_, i) => {
              const day = i + 1;
              // Civil date of this cell, built from parts — never via toISOString()
              // (which shifts a day in UTC-positive zones).
              const dateStr = civilDateOf(year, month, day);
              const dayEvents = getEventsForDate(dateStr);
              return (
                <div
                  key={day}
                  className={`min-h-[90px] p-1.5 border-b border-r border-ih-border cursor-pointer hover:bg-ih-primary-tint transition-colors ${isToday(day) ? "bg-ih-primary-tint" : ""}`}
                  onClick={() => handleDayClick(`${dateStr}T09:00`)}
                  onDragOver={(e) => { e.preventDefault(); setDragTarget(dateStr); }}
                  onDragLeave={() => setDragTarget(null)}
                  onDrop={(e) => {
                    e.preventDefault();
                    const evId = e.dataTransfer.getData("text/plain");
                    if (evId) handleDrop(evId, dateStr);
                    setDragTarget(null);
                  }}
                >
                  <span className={`inline-flex items-center justify-center w-6 h-6 rounded-full text-[12px] font-medium ${isToday(day) ? "bg-ih-primary text-ih-fg-inverse" : "text-ih-fg-2"}`}>
                    {day}
                  </span>
                  <div className="mt-0.5 space-y-0.5">
                    {dayEvents.slice(0, 3).map((ev) => (
                      <button
                        key={ev.id}
                        onClick={(e) => { e.stopPropagation(); handleEventClick(ev); }}
                        draggable={isEventDraggable(ev)}
                        onDragStart={(e) => e.dataTransfer.setData("text/plain", ev.id)}
                        // #501 — month event rows were ~18px tall, a mis-tap
                        // away on a phone. 36px minimum, the touch floor.
                        className={`w-full min-h-9 flex items-center text-left px-1 py-1 rounded text-[10px] font-medium text-white truncate ${eventColor(ev)} ${ev.isDraft ? "border border-dashed border-white/40 opacity-80" : ""}`}
                      >
                        {ev.title}
                      </button>
                    ))}
                    {dayEvents.length > 3 && (
                      // #501 — "+N more" was a plain span: the 4th job on a
                      // busy day could not be opened at all. It jumps to Day
                      // view for this date now.
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); onShowDay(dateStr); }}
                        className="min-h-9 px-1 text-[10px] text-ih-fg-3 font-bold underline"
                      >
                        {messages.calendar_more_events({ count: dayEvents.length - 3 })}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
  );
}
