import { requireToken } from "~/lib/session.server";
import { createApi } from "~/lib/api-client.server";
import { isAdminRole, isFieldRole } from "~/lib/access";
import {
  defaultCalendarScope,
  calendarItemToEvent,
  type CalendarEvent,
  type CalendarItem,
  type CalendarScope,
} from "~/components/calendar/calendar-helpers";
import type { CalendarMember } from "~/components/calendar/BlockTimeDrawer";
import type { Route } from "./+types/calendar";

/**
 * Calendar loader, split out of `./calendar.tsx` for line-count reasons
 * (same pattern as `./inspection-edit/loader.server`). Re-exported from
 * the route module, so the route contract is unchanged.
 */
export async function loader({ request, context }: Route.LoaderArgs) {
  const token = await requireToken(context, request);
  const api = createApi(context, { token });
  const url = new URL(request.url);
  // #499 — the viewed month is a URL param the loader reads, so paging
  // beyond the initially loaded window refetches instead of rendering a
  // false-empty grid. The window covers the viewed month plus one month
  // either side; an absent or malformed param means the current month.
  const monthMatch = url.searchParams.get("month")?.match(/^(\d{4})-(\d{2})$/);
  const now = new Date();
  const parsedMonth = monthMatch ? Number(monthMatch[2]) - 1 : NaN;
  // An out-of-range month is malformed the same way a missing param is:
  // fall back to the current month wholesale, not a mix of parsed year and
  // current month.
  const viewValid = Boolean(monthMatch) && parsedMonth >= 0 && parsedMonth <= 11;
  const viewYear = viewValid ? Number(monthMatch![1]) : now.getFullYear();
  const viewMonth = viewValid ? parsedMonth : now.getMonth();
  const month = `${viewYear}-${String(viewMonth + 1).padStart(2, "0")}`;
  const start = new Date(viewYear, viewMonth - 1, 1).toISOString();
  const end = new Date(viewYear, viewMonth + 2, 0).toISOString();

  try {
    const meGet = api.auth.me.$get as unknown as (args?: unknown) => Promise<Response>;
    const [meRes, membersRes] = await Promise.all([
      meGet().catch(() => null),
      api.admin.members.$get().catch(() => null),
    ]);
    if (!meRes?.ok) throw new Error("Current user unavailable");

    const meBody = (await meRes.json()) as { data?: { user?: { id?: string; role?: string } } };
    const currentUserId = meBody.data?.user?.id ?? "";
    const role = meBody.data?.user?.role ?? "inspector";
    const canManageTeam = isAdminRole(role);
    const requestedScope = url.searchParams.get("scope");
    // Admins default to Team; honor an explicit ?scope=my. Inspectors always My.
    const scope: CalendarScope = !canManageTeam
      ? "my"
      : requestedScope === "my"
        ? "my"
        : requestedScope === "team"
          ? "team"
          : defaultCalendarScope(role);

    let members: CalendarMember[] = [];
    if (canManageTeam && membersRes?.ok) {
      const membersBody = (await membersRes.json()) as {
        data?: Array<{
          id: string;
          email: string;
          name?: string | null;
          role: string;
          calendarConnected?: boolean;
          calendarLastSyncAt?: number | null;
        }>;
      };
      members = (membersBody.data ?? [])
        .filter((member) => isFieldRole(member.role))
        .map((member) => ({
          id: member.id,
          email: member.email,
          name: member.name?.trim() || member.email,
          role: member.role,
          calendarConnected: member.calendarConnected ?? false,
          calendarLastSyncAt: member.calendarLastSyncAt ?? null,
        }));
    }

    const hasUserSelection = url.searchParams.has("userIds");
    const selectedUserIds = scope === "team"
      ? hasUserSelection
        ? (url.searchParams.get("userIds") ?? "").split(",").filter((id) => members.some((member) => member.id === id))
        : members.map((member) => member.id)
      : [currentUserId];

    if (selectedUserIds.length === 0) {
      return { events: [] as CalendarEvent[], members, currentUserId, role, scope, selectedUserIds, month };
    }

    const query = scope === "my"
      ? { start, end, userId: currentUserId }
      : { start, end, userIds: selectedUserIds.join(",") };
    const itemsRes = await api.calendar.items.$get({ query });
    // IA-118 — an empty day is a statement an inspector acts on by not turning
    // up. A non-ok response used to produce the same empty list as a genuinely
    // free day, so "nothing scheduled" was indistinguishable from "we could not
    // ask".
    if (!itemsRes.ok) throw new Error(`calendar items ${itemsRes.status}`);
    const body = (await itemsRes.json()) as { data?: { items?: CalendarItem[] } };
    const events = (body.data?.items ?? []).map(calendarItemToEvent);
    return { events, members, currentUserId, role, scope, selectedUserIds, month, loadFailed: false };
  } catch {
    return {
      loadFailed: true,
      events: [] as CalendarEvent[],
      members: [] as CalendarMember[],
      currentUserId: "",
      role: "inspector",
      scope: "my" as const,
      selectedUserIds: [] as string[],
      month,
    };
  }
}
