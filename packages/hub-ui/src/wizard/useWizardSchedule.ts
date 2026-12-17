import { useEffect, useState } from "react";
import { civilToInstantISO, todayInZone } from "../civil-time";

/** One overlapping inspection, as the host's conflict check reports it. */
export interface ScheduleConflict {
  inspectionId: string;
  propertyAddress: string;
  date: string;
  startMs: number | null;
  endMs: number | null;
}

export interface HolidayCheck {
  effect: "none" | "block" | "advisory";
  name: string | null;
}

/**
 * Schedule + team-assignment state (date/time/solo/inspector) with the
 * debounced conflict + holiday advisory checks. The checks are the host's
 * ports; a check that resolves `undefined` leaves the previous answer
 * standing, exactly as a fetcher whose data never arrived did.
 */
export function useWizardSchedule(
  schedulingTz: string,
  initialDate: string | undefined,
  ports: {
    checkConflicts: (args: { dateIso: string; inspectorId: string }) => Promise<ScheduleConflict[] | undefined>;
    checkHoliday: (date: string) => Promise<HolidayCheck | undefined>;
  },
) {
  const [conflicts, setConflicts] = useState<ScheduleConflict[] | undefined>(undefined);
  const [holiday, setHoliday] = useState<HolidayCheck | undefined>(undefined);

  // B-21: on-site creation is overwhelmingly same-day — default to today.
  // #500 — a deep link from the calendar may seed the date instead (the day
  // just tapped); a malformed seed falls back to today, never to a blank.
  const seededDate = initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate) && !Number.isNaN(Date.parse(`${initialDate}T12:00:00`))
    ? initialDate
    : null;
  const [date, setDate] = useState(() => seededDate ?? todayInZone(schedulingTz));
  const [time, setTime] = useState("09:00");
  const [soloMode, setSoloMode] = useState(true);
  const [inspectorId, setInspectorId] = useState("");

  // IA-6 — debounced schedule conflict check: fires 400 ms after either
  // inspectorId or date/time changes. With no explicit inspector chosen
  // (solo flow) the server checks the CALLER — that is who the inspection
  // will be assigned to. Advisory only — never blocks.
  useEffect(() => {
    if (!date) return;
    const combinedDate = civilToInstantISO(date, time, schedulingTz);
    const t = setTimeout(() => {
      ports.checkConflicts({ dateIso: combinedDate, inspectorId }).then(
        (found) => {
          if (found !== undefined) setConflicts(found);
        },
        () => {},
      );
    }, 400);
    return () => clearTimeout(t);
  // The port is re-created every render but always functionally equivalent —
  // intentionally omitted, mirroring the fetcher convention this replaced.
  }, [inspectorId, date, time]);

  // Company holiday advisory / block for the selected civil date.
  useEffect(() => {
    if (!date) return;
    const t = setTimeout(() => {
      ports.checkHoliday(date).then(
        (found) => {
          if (found !== undefined) setHoliday(found);
        },
        () => {},
      );
    }, 300);
    return () => clearTimeout(t);
  }, [date]);

  /** Reset the schedule fields, for the wizard's close/reset effect. */
  function resetSchedule() {
    setDate(seededDate ?? todayInZone(schedulingTz));
    setTime("09:00");
    setSoloMode(true);
    setInspectorId("");
  }

  /** #510 — restore a saved draft's schedule + team fields. */
  function restoreSchedule(d: { date: string; time: string; soloMode: boolean; inspectorId: string }) {
    setDate(d.date);
    setTime(d.time);
    setSoloMode(d.soloMode);
    setInspectorId(d.inspectorId);
  }

  return {
    date,
    setDate,
    time,
    setTime,
    soloMode,
    setSoloMode,
    inspectorId,
    setInspectorId,
    conflicts,
    holiday,
    resetSchedule,
    restoreSchedule,
  };
}
