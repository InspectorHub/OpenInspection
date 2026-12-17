/**
 * Calendar shapes and event-layout helpers. The definitions live in hub-ui
 * now (the calendar surfaces are shared with other hosts); this module
 * re-exports them and binds the default scope to this app's role check so
 * existing import sites are unchanged.
 */
import { defaultCalendarScope as hubDefaultCalendarScope, type CalendarScope } from "@core/hub-ui";
import { isAdminRole } from "~/lib/access";

export {
  startOfWeek,
  addDays,
  calendarItemToEvent,
  calendarItemHref,
  isEventDraggable,
  isSameDay,
  civilDateOf,
  blockFormSeed,
  isAllDayEvent,
  eventStartHour,
  bucketEventsByCivilDate,
  eventColor,
  type CalendarEvent,
  type CalendarItem,
  type CalendarScope,
  type ViewMode,
  type BlockFormSeed,
} from "@core/hub-ui";

export function defaultCalendarScope(role: string | null | undefined): CalendarScope {
  return hubDefaultCalendarScope(isAdminRole(role));
}
