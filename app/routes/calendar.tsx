import { useState, useEffect, useMemo, useRef } from "react";
import { Link, useLoaderData, useNavigate, useNavigation, useSearchParams } from "react-router";
import type { Route } from "./+types/calendar";
import { requireToken } from "~/lib/session.server";
import { createApi } from "~/lib/api-client.server";
import { PageHeader } from "@core/shared-ui";
import { useDisplayLocale, useDisplayTimeZone } from "~/hooks/useSessionContext";
import { isAdminRole } from "~/lib/access";
import {
  startOfWeek,
  addDays,
  bucketEventsByCivilDate,
  civilDateOf,
  type CalendarEvent,
  type CalendarScope,
  type ViewMode,
} from "~/components/calendar/calendar-helpers";
import { AvailabilityHeatmapWeek } from "~/components/settings/AvailabilityHeatmapWeek";
import { RescheduleRevisionAdvisory } from "~/components/calendar/RescheduleRevisionAdvisory";
import { rescheduleInspection } from "./calendar.reschedule.server";
import type { RevisionStatus } from "../../server/lib/statutory/revision-status";
import { useWeekSummary } from "~/hooks/useWeekSummary";
import { BlockTimeDrawer } from "~/components/calendar/BlockTimeDrawer";
import { CalendarScopeToolbar } from "~/components/calendar/CalendarScopeToolbar";
import { CalendarNavBar } from "~/components/calendar/CalendarNavBar";
import { CalendarEventModal } from "~/components/calendar/CalendarEventModal";
import { CalendarLoadingSkeleton } from "~/components/calendar/CalendarLoadingSkeleton";
import { MonthView } from "~/components/calendar/MonthView";
import { WeekView } from "~/components/calendar/WeekView";
import { DayView } from "~/components/calendar/DayView";
import { useGuardedSubmit } from "~/hooks/useGuardedSubmit";
import { dismissToast, pushToast } from "~/hooks/useToast";
import { m } from "~/paraglide/messages";
import { LoadFailedNotice } from "~/components/LoadFailedNotice";

/** A civil date (YYYY-MM-DD) as a short local date — "Tue, Apr 14". Read at
 *  noon so the viewer's zone can never roll it to the day before. */
function formatCivilDate(civil: string, locale: string): string {
  return new Date(`${civil}T12:00:00`).toLocaleDateString(locale, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

export function meta() {
  return [{ title: m.calendar_meta_title() }];
}

import { loader } from "./calendar.loader.server";

export { loader };

async function responseMessage(response: { json: () => Promise<unknown> }, fallback: string): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
  return body?.error?.message ?? fallback;
}

export async function action({ request, context }: Route.ActionArgs) {
  const token = await requireToken(context, request);
  const formData = await request.formData();
  const intent = String(formData.get("intent") ?? "");
  const api = createApi(context, { token });

  if (intent === "reschedule") {
    return rescheduleInspection(api, {
      id: formData.get("id") as string,
      date: formData.get("date") as string,
    });
  }

  if (intent === "block-create" || intent === "block-update") {
    const allDay = formData.get("allDay") === "true";
    const payload = {
      title: String(formData.get("title") ?? ""),
      date: String(formData.get("date") ?? ""),
      allDay,
      startTime: allDay ? null : String(formData.get("startTime") ?? ""),
      endTime: allDay ? null : String(formData.get("endTime") ?? ""),
      notes: String(formData.get("notes") ?? "") || null,
      userId: String(formData.get("userId") ?? ""),
    };
    const res = intent === "block-create"
      ? await api.calendar.blocks.$post({ json: payload })
      : await api.calendar.blocks[":id"].$patch({
          param: { id: String(formData.get("id") ?? "") },
          json: payload,
        });
    return {
      ok: res.ok,
      intent,
      message: res.ok ? null : await responseMessage(res, m.calendar_action_block_save_error()),
    };
  }

  if (intent === "block-delete") {
    const res = await api.calendar.blocks[":id"].$delete({
      param: { id: String(formData.get("id") ?? "") },
    });
    return {
      ok: res.ok,
      intent,
      message: res.ok ? null : await responseMessage(res, m.calendar_action_block_delete_error()),
    };
  }

  return { ok: false, intent, message: m.calendar_action_unknown() };
}

export default function CalendarPage() {
  const { events, members, currentUserId, role, scope, selectedUserIds, loadFailed, month: loadedMonth } = useLoaderData<typeof loader>();
  const displayTz = useDisplayTimeZone();
  const locale = useDisplayLocale();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // #106 - a drag-and-drop reschedule moves a real appointment.
  // The drop target is the calendar grid itself: there is no button to disable,
  // and a second drag cannot be completed inside one request round trip.
  // submit-guard-allow-no-busy: the control is a drag target, not a button.
  const { submit: submitReschedule, fetcher: rescheduleFetcher } = useGuardedSubmit<{ ok?: boolean; revisionStatus?: RevisionStatus | null; date?: string; message?: string | null }>();
  const navigation = useNavigation();
  const isLoading = navigation.state === "loading";
  const canManageTeam = isAdminRole(role);

  // #498 — the move a toast reports on. Kept in a ref, not state: the effect
  // below reads it when the fetcher settles, and a re-render between the drop
  // and the answer must not lose which day the job came from.
  const pendingMove = useRef<{ id: string; from: string; to: string } | null>(null);
  // #498 — report each reschedule result once. `fetcher.data` survives across
  // re-renders, so a plain effect on it would re-toast on every unrelated
  // state change — the same handled-ref pattern as the dispatch board.
  const rescheduleHandled = useRef<unknown>(null);
  useEffect(() => {
    const data = rescheduleFetcher.data;
    if (!data || rescheduleFetcher.state !== "idle" || rescheduleHandled.current === data) return;
    rescheduleHandled.current = data;
    const move = pendingMove.current;
    pendingMove.current = null;
    if (!data.ok) {
      // A refused move used to leave the grid unmoved and say nothing — the
      // inspector could not tell a missed drop from a refused one. Name the
      // date it did NOT move to, with the server's reason.
      const target = move?.to ?? data.date ?? "";
      pushToast({
        message: m.calendar_reschedule_failed({
          date: target ? formatCivilDate(target, locale) : m.calendar_event_na(),
          reason: data.message ?? m.calendar_reschedule_failed_generic(),
        }),
        variant: "error",
        durationMs: 8000,
      });
      return;
    }
    // A drop writes immediately with no confirm, and a fat-fingered drop is a
    // wrong day. The toast is the confirmation ("Moved to …") and the Undo is
    // one more PATCH back to the day it came from.
    if (move && move.from) {
      const toLabel = formatCivilDate(move.to, locale);
      const toastId = pushToast({
        message: m.calendar_reschedule_moved({ date: toLabel }),
        variant: "success",
        actionLabel: m.common_undo(),
        onAction: () => {
          dismissToast(toastId);
          // The undo is itself a move, so it gets its own confirmation toast
          // (with its own Undo back) rather than going silent.
          pendingMove.current = { id: move.id, from: move.to, to: move.from };
          submitReschedule({ intent: "reschedule", id: move.id, date: move.from }, { method: "post" });
        },
        durationMs: 8000,
      });
    }
  }, [rescheduleFetcher.data, rescheduleFetcher.state, locale, submitReschedule]);

  // #499 — the viewed month lives in the URL (`?month=YYYY-MM`) so the
  // loader refetches when the viewer pages beyond the loaded window. A
  // bookmarked or shared month link opens on that month, not today; with no
  // param the anchor is today, as before.
  const [currentDate, setCurrentDate] = useState(() => {
    if (!searchParams.has("month")) return new Date();
    const [y, mo] = loadedMonth.split("-").map(Number);
    return new Date(y, mo - 1, 1);
  });
  const [viewMode, setViewMode] = useState<ViewMode>("month");

  /** Move the viewed date, refetching only when it leaves the loaded window.
   *  The loader covers the URL month plus one month either side, so paging
   *  within that window is a local state change (no skeleton flash); paging
   *  past it updates `?month=` and the loader refetches for the new month
   *  instead of rendering a false-empty grid. */
  function goToDate(next: Date) {
    setCurrentDate(next);
    const [vy, vm] = loadedMonth.split("-").map(Number);
    const loadedIndex = vy * 12 + (vm - 1);
    const nextIndex = next.getFullYear() * 12 + next.getMonth();
    if (Math.abs(nextIndex - loadedIndex) <= 1) return;
    const params = new URLSearchParams(searchParams);
    params.set("month", `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`);
    navigate(`/calendar?${params.toString()}`);
  }
  const [eventModalOpen, setEventModalOpen] = useState(false);
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null);
  const [blockDrawerOpen, setBlockDrawerOpen] = useState(false);
  const [selectedBlock, setSelectedBlock] = useState<CalendarEvent | null>(null);
  const [blockDateSeed, setBlockDateSeed] = useState<string | null>(null);
  const [, setDragTarget] = useState<string | null>(null);

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();

  const prev = () => {
    if (viewMode === "month") goToDate(new Date(year, month - 1, 1));
    else if (viewMode === "week") goToDate(addDays(currentDate, -7));
    else goToDate(addDays(currentDate, -1));
  };
  const next = () => {
    if (viewMode === "month") goToDate(new Date(year, month + 1, 1));
    else if (viewMode === "week") goToDate(addDays(currentDate, 7));
    else goToDate(addDays(currentDate, 1));
  };

  const headerTitle = useMemo(() => {
    // Header labels use varied option sets the curated formatter can't express
    // (month+year, weekday+…); format with the viewer locale directly. These are
    // wall-clock month/week/day labels off the local `currentDate`, so no timeZone.
    if (viewMode === "month") return currentDate.toLocaleDateString(locale, { month: "long", year: "numeric" });
    if (viewMode === "week") {
      const ws = startOfWeek(currentDate);
      const we = addDays(ws, 6);
      return `${ws.toLocaleDateString(locale, { month: "short", day: "numeric" })} - ${we.toLocaleDateString(locale, { month: "short", day: "numeric", year: "numeric" })}`;
    }
    return currentDate.toLocaleDateString(locale, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  }, [currentDate, viewMode, locale]);

  // Bucket by the server-provided civilDate (already in the viewer's effective
  // tz). NEVER re-derive the day from `start` via toISOString() — that rolls
  // back a day in UTC-positive zones (the calendar off-by-one bug).
  const eventsByDate = useMemo(() => bucketEventsByCivilDate(events), [events]);

  function getEventsForDate(civilDate: string) {
    return eventsByDate.get(civilDate) || [];
  }

  const now = new Date();
  const weekEnd = addDays(now, 7);
  const thisWeekEvents = events.filter((e) => {
    const d = new Date(e.start);
    return d >= now && d < weekEnd;
  });
  const drafts = thisWeekEvents.filter((e) => e.status === "draft" || e.isDraft);
  const confirmed = thisWeekEvents.length - drafts.length;

  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstDay = new Date(year, month, 1).getDay();
  const today = new Date();
  // #500 — the "New inspection" entry point deep-links the day being looked
  // at: today when this is the current month, else the 1st of the viewed
  // month (the wizard's date picker takes it from there).
  const newInspectionDate =
    year === today.getFullYear() && month === today.getMonth()
      ? civilDateOf(today.getFullYear(), today.getMonth(), today.getDate())
      : civilDateOf(year, month, 1);
  const isToday = (day: number) => today.getFullYear() === year && today.getMonth() === month && today.getDate() === day;
  const weekStart = startOfWeek(viewMode === "week" ? currentDate : today);
  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const hours = Array.from({ length: 14 }, (_, i) => i + 7);

  // Team scope summarizes the whole tenant; My scope narrows to the viewer.
  const weekSummary = useWeekSummary({
    weekStart: civilDateOf(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate()),
    enabled: viewMode === "week",
    ...(scope === "my" && currentUserId ? { userId: currentUserId } : {}),
  });

  const handleEventClick = (ev: CalendarEvent) => {
    if (ev.extendedProps?.kind === "calendar_block") {
      setSelectedBlock(ev);
      setBlockDateSeed(null);
      setBlockDrawerOpen(true);
      return;
    }
    // #501 — external busy time used to swallow the tap entirely. It opens
    // the modal now, which says "busy — no details" instead of nothing.
    setSelectedEvent(ev);
    setEventModalOpen(true);
  };

  const handleDayClick = (dateStr: string) => {
    setSelectedBlock(null);
    setBlockDateSeed(dateStr);
    setBlockDrawerOpen(true);
  };

  const handleDrop = (eventId: string, newDate: string) => {
    const ev = events.find((e) => e.id === eventId);
    pendingMove.current = { id: eventId, from: ev?.civilDate ?? "", to: newDate };
    submitReschedule({ intent: "reschedule", id: eventId, date: newDate }, { method: "post" });
  };

  function setScope(nextScope: CalendarScope) {
    const params = new URLSearchParams(searchParams);
    params.set("scope", nextScope);
    if (nextScope === "team") params.set("userIds", members.map((member) => member.id).join(","));
    else params.delete("userIds");
    navigate(`/calendar?${params.toString()}`);
  }

  function toggleMember(memberId: string) {
    const next = selectedUserIds.includes(memberId)
      ? selectedUserIds.filter((id) => id !== memberId)
      : [...selectedUserIds, memberId];
    const params = new URLSearchParams(searchParams);
    params.set("scope", "team");
    params.set("userIds", next.join(","));
    navigate(`/calendar?${params.toString()}`);
  }

  return (
    <div className="space-y-ih-list">
      {/* IA-118 — an empty day is a statement an inspector acts on by not
          turning up. Say when it is not a real answer. */}
      {loadFailed && <LoadFailedNotice what={m.calendar_page_title()} />}
      <PageHeader
        title={m.calendar_page_title()}
        meta={
          thisWeekEvents.length === 0
            ? m.calendar_meta_none()
            : drafts.length > 0
              ? m.calendar_meta_confirmed_drafts({ confirmed, drafts: drafts.length, plural: drafts.length === 1 ? "" : "s" })
              : m.calendar_meta_this_week({ count: thisWeekEvents.length })
        }
        actions={
          <Link
            to={`/inspections/new?date=${newInspectionDate}`}
            className="h-9 px-3 rounded-md bg-ih-primary text-ih-fg-inverse font-bold text-[13px] hover:bg-ih-primary-600 inline-flex items-center"
          >
            {m.new_inspection_title()}
          </Link>
        }
      />

      <RescheduleRevisionAdvisory result={rescheduleFetcher.data} />

      <CalendarScopeToolbar
        scope={scope}
        role={role}
        members={members}
        selectedUserIds={selectedUserIds}
        onScopeChange={setScope}
        onToggleMember={toggleMember}
        locale={locale}
      />

      <CalendarNavBar
        title={headerTitle}
        viewMode={viewMode}
        currentDate={currentDate}
        locale={locale}
        onPrev={prev}
        onNext={next}
        onToday={() => goToDate(new Date())}
        onJumpToMonth={goToDate}
        onViewModeChange={setViewMode}
        navDisabled={isLoading}
      />

      {isLoading && <CalendarLoadingSkeleton />}

      {!isLoading && viewMode === "month" && (
        <MonthView
          firstDay={firstDay}
          daysInMonth={daysInMonth}
          year={year}
          month={month}
          getEventsForDate={getEventsForDate}
          isToday={isToday}
          handleDayClick={handleDayClick}
          setDragTarget={setDragTarget}
          handleDrop={handleDrop}
          handleEventClick={handleEventClick}
          onShowDay={(dateStr) => {
            const [y, mo, d] = dateStr.split("-").map(Number);
            goToDate(new Date(y, mo - 1, d));
            setViewMode("day");
          }}
        />
      )}

      {!isLoading && viewMode === "week" && (
        <AvailabilityHeatmapWeek days={weekSummary} locale={locale} />
      )}

      {!isLoading && viewMode === "week" && (
        <WeekView
          weekDays={weekDays}
          today={today}
          hours={hours}
          locale={locale}
          getEventsForDate={getEventsForDate}
          handleDayClick={handleDayClick}
          handleDrop={handleDrop}
          handleEventClick={handleEventClick}
        />
      )}

      {!isLoading && viewMode === "day" && (
        <DayView
          hours={hours}
          currentDate={currentDate}
          getEventsForDate={getEventsForDate}
          handleDayClick={handleDayClick}
          handleDrop={handleDrop}
          handleEventClick={handleEventClick}
        />
      )}

      {selectedEvent && (
        <CalendarEventModal
          key={selectedEvent.id}
          event={selectedEvent}
          open={eventModalOpen}
          displayTz={displayTz}
          locale={locale}
          onClose={() => setEventModalOpen(false)}
          onMove={handleDrop}
        />
      )}

      <BlockTimeDrawer
        open={blockDrawerOpen}
        block={selectedBlock}
        dateSeed={blockDateSeed}
        currentUserId={currentUserId}
        members={members}
        canManageTeam={canManageTeam}
        onClose={() => setBlockDrawerOpen(false)}
      />
    </div>
  );
}
