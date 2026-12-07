import { useEffect, useState } from "react";
import { useFetcher } from "react-router";
import { civilToInstantISO, todayInZone } from "~/lib/civil-time";

/**
 * Schedule + team-assignment state (date/time/solo/inspector) with the
 * debounced conflict + holiday advisory fetches, split out of
 * ../NewInspectionWizard.tsx so that file stays under the large-file ceiling.
 * State and effects are verbatim.
 */
export function useWizardSchedule(schedulingTz: string, initialDate?: string) {
  // IA-6 — advisory schedule conflict detection (separate fetcher to avoid
  // cancelling the submit fetcher; B-17 convention).
  const conflictFetcher = useFetcher<{
    conflicts: Array<{ inspectionId: string; propertyAddress: string; date: string; startMs: number | null; endMs: number | null }>;
  }>();
  const holidayFetcher = useFetcher<{
    effect: "none" | "block" | "advisory";
    name: string | null;
  }>();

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
    const params = new URLSearchParams({ date: combinedDate });
    if (inspectorId) params.set("inspectorId", inspectorId);
    const t = setTimeout(() => {
      conflictFetcher.load(`/resources/schedule-conflicts?${params.toString()}`);
    }, 400);
    return () => clearTimeout(t);
  // conflictFetcher is stable across renders — intentionally omitted per RR convention.
  }, [inspectorId, date, time]);

  // Company holiday advisory / block for the selected civil date.
  useEffect(() => {
    if (!date) return;
    const t = setTimeout(() => {
      holidayFetcher.load(`/resources/holiday-check?date=${encodeURIComponent(date)}`);
    }, 300);
    return () => clearTimeout(t);
  }, [date]);

  /** Reset the schedule fields, for the wizard’s close/reset effect. */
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
    conflictFetcher,
    holidayFetcher,
    resetSchedule,
    restoreSchedule,
  };
}
