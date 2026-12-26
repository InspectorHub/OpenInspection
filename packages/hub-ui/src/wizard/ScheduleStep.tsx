import type { ReactNode } from "react";
import { Banner } from "@inspectorhub/shared-ui";
import { conflictTimeRange } from "./conflict-time";
import type { HolidayCheck, ScheduleConflict } from "./useWizardSchedule";
import { useHubMessages } from "../messages";


export function ScheduleStep({
  date,
  setDate,
  time,
  setTime,
  conflicts: conflictRows,
  holiday,
  timeZone,
  locale,
  renderConflictLink,
  onOpenConflict,
  timeZoneDeclared = true,
  timeZoneSettingsHref,
}: {
  date: string;
  setDate: (v: string) => void;
  time: string;
  setTime: (v: string) => void;
  /** Overlapping inspections for the chosen slot; undefined until a check answers. */
  conflicts?: ScheduleConflict[];
  /** The holiday check for the chosen date; undefined until it answers. */
  holiday?: HolidayCheck;
  /** The viewer's display locale, for the conflict times. */
  locale: string;
  /**
   * Render a conflicting inspection's address as the host's link (a real
   * anchor on the web). Without it the address is a button wired to
   * `onOpenConflict`.
   */
  renderConflictLink?: (conflict: ScheduleConflict, className: string) => ReactNode;
  onOpenConflict?: (conflict: ScheduleConflict) => void;
  /**
   * The zone the typed time is read in — the same value the wizard sends with the
   * booking, so the inspector cannot be shown one zone and have another stored.
   * A bare time field means whatever the reader assumes, and the wizard used to
   * assume UTC while the inspector assumed their own clock.
   */
  timeZone: string;
  /** False when nobody declared a zone and `timeZone` is this device's own: warn, never block. */
  timeZoneDeclared?: boolean;
  /** Where "Set timezone" goes. Absent: the warning carries no link. */
  timeZoneSettingsHref?: string;
}) {
  const messages = useHubMessages();
  const holidayEffect = holiday?.effect ?? "none";
  const holidayName = holiday?.name;
  const conflicts = conflictRows ?? [];

  return (
    <div className="space-y-4">
      <div>
        <label className="block text-[12px] font-bold text-ih-fg-3 mb-1.5">{messages.newinsp_schedule_date_label()}</label>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-full h-9 px-3 rounded-md border border-ih-border bg-ih-bg-card text-[16px] focus:shadow-ih-focus outline-none" />
      </div>
      <div>
        <label className="block text-[12px] font-bold text-ih-fg-3 mb-1.5">{messages.newinsp_schedule_time_label()}</label>
        <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className="w-full h-9 px-3 rounded-md border border-ih-border bg-ih-bg-card text-[16px] focus:shadow-ih-focus outline-none" />
        <p className="mt-1.5 text-[11px] text-ih-fg-3">{messages.newinsp_schedule_time_zone_hint({ zone: timeZone })}</p>
      </div>
      {!timeZoneDeclared && (
        <Banner tone="warn">
          {messages.newinsp_schedule_time_zone_unset({ zone: timeZone })}
          {timeZoneSettingsHref && (
            <>
              {" "}
              <a href={timeZoneSettingsHref} className="font-bold underline underline-offset-2 hover:no-underline">
                {messages.newinsp_schedule_time_zone_settings()}
              </a>
            </>
          )}
        </Banner>
      )}
      {holidayEffect === "advisory" && holidayName && (
        <Banner tone="warn">
          {messages.newinsp_schedule_holiday_advisory({ name: holidayName })}
        </Banner>
      )}
      {holidayEffect === "block" && (
        <Banner tone="danger">
          {holidayName
            ? messages.newinsp_schedule_holiday_block({ name: holidayName })
            : messages.newinsp_schedule_holiday_block_generic()}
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
            <strong>{messages.newinsp_conflict_title()}</strong>{" "}
            {conflicts.length === 1
              ? messages.newinsp_conflict_one({ address: conflicts[0].propertyAddress })
              : messages.newinsp_conflict_many({ count: conflicts.length })}{" "}
            {messages.newinsp_conflict_suffix()}
          </p>
          <ul className="mt-1.5 space-y-1">
            {conflicts.map((conflict) => {
              const time = conflictTimeRange(conflict, { locale, timeZone });
              return (
                <li key={conflict.inspectionId} className="text-[12px] text-ih-watch-fg">
                  {renderConflictLink ? (
                    renderConflictLink(conflict, "font-bold underline")
                  ) : (
                    <button
                      type="button"
                      onClick={() => onOpenConflict?.(conflict)}
                      className="font-bold underline text-left"
                    >
                      {conflict.propertyAddress}
                    </button>
                  )}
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
