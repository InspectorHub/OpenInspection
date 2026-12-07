import type { useFetcher } from "react-router";
import { Link } from "react-router";
import { Banner } from "@core/shared-ui";
import { useDisplayLocale } from "~/hooks/useSessionContext";
import { conflictTimeRange } from "~/lib/conflict-time";
import { m } from "~/paraglide/messages";

type ConflictFetcher = ReturnType<
  typeof useFetcher<{
    conflicts: Array<{ inspectionId: string; propertyAddress: string; date: string; startMs: number | null; endMs: number | null }>;
  }>
>;

type HolidayFetcher = ReturnType<
  typeof useFetcher<{
    effect: "none" | "block" | "advisory";
    name: string | null;
  }>
>;

export function ScheduleStep({
  date,
  setDate,
  time,
  setTime,
  conflictFetcher,
  holidayFetcher,
  timeZone,
}: {
  date: string;
  setDate: (v: string) => void;
  time: string;
  setTime: (v: string) => void;
  conflictFetcher: ConflictFetcher;
  holidayFetcher: HolidayFetcher;
  /**
   * The zone the typed time is read in — the same value the wizard sends with the
   * booking, so the inspector cannot be shown one zone and have another stored.
   * A bare time field means whatever the reader assumes, and the wizard used to
   * assume UTC while the inspector assumed their own clock.
   */
  timeZone: string;
}) {
  const holidayEffect = holidayFetcher.data?.effect ?? "none";
  const holidayName = holidayFetcher.data?.name;
  const locale = useDisplayLocale();
  const conflicts = conflictFetcher.data?.conflicts ?? [];

  return (
    <div className="space-y-4">
      <div>
        <label className="block text-[12px] font-bold text-ih-fg-3 mb-1.5">{m.newinsp_schedule_date_label()}</label>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-full h-9 px-3 rounded-md border border-ih-border bg-ih-bg-card text-[16px] focus:shadow-ih-focus outline-none" />
      </div>
      <div>
        <label className="block text-[12px] font-bold text-ih-fg-3 mb-1.5">{m.newinsp_schedule_time_label()}</label>
        <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className="w-full h-9 px-3 rounded-md border border-ih-border bg-ih-bg-card text-[16px] focus:shadow-ih-focus outline-none" />
        <p className="mt-1.5 text-[11px] text-ih-fg-3">{m.newinsp_schedule_time_zone_hint({ zone: timeZone })}</p>
      </div>
      {holidayEffect === "advisory" && holidayName && (
        <Banner tone="warn">
          {m.newinsp_schedule_holiday_advisory({ name: holidayName })}
        </Banner>
      )}
      {holidayEffect === "block" && (
        <Banner tone="danger">
          {holidayName
            ? m.newinsp_schedule_holiday_block({ name: holidayName })
            : m.newinsp_schedule_holiday_block_generic()}
        </Banner>
      )}
      {/* IA-6 — advisory conflict warning; non-blocking. With no team
          step (solo tenants) the inspection goes to the creator, and
          the conflict check covers them by default.
          #511 — an address alone does not let the inspector judge whether
          the overlap is real. Each collision shows its time, in the zone
          the booking is read in, and links to the job itself. */}
      {conflicts.length > 0 && (
        <div className="rounded-md border border-ih-watch/40 bg-ih-watch-bg px-3 py-2">
          <p className="text-[12px] font-bold text-ih-watch-fg">
            <strong>{m.newinsp_conflict_title()}</strong>{" "}
            {conflicts.length === 1
              ? m.newinsp_conflict_one({ address: conflicts[0].propertyAddress })
              : m.newinsp_conflict_many({ count: conflicts.length })}{" "}
            {m.newinsp_conflict_suffix()}
          </p>
          <ul className="mt-1.5 space-y-1">
            {conflicts.map((conflict) => {
              const time = conflictTimeRange(conflict, { locale, timeZone });
              return (
                <li key={conflict.inspectionId} className="text-[12px] text-ih-watch-fg">
                  <Link
                    to={`/inspections/${conflict.inspectionId}`}
                    className="font-bold underline"
                  >
                    {conflict.propertyAddress}
                  </Link>
                  {time && <span> — {time}</span>}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
