import type { PillTone } from "@inspectorhub/shared-ui";

export type { PillTone };

/**
 * What the hub's lifecycle card should say.
 *
 * `actionable` still offers "Mark fieldwork complete"; the two terminal
 * states do not, and used to render nothing in its place — leaving a card
 * whose entire content was a heading and a status pill above blank space.
 * They are also not the same statement: completed means the visit happened,
 * cancelled means it will not. An unrecognised status is treated as
 * actionable rather than blank, so a status added later cannot silently
 * hide the only control on the card.
 */
export function lifecycleState(status: string): "actionable" | "completed" | "cancelled" {
  // The inspection lifecycle values, as the host's payload sends them; the
  // package cannot import the server status module that owns the constants.
  if (status === "completed") return "completed";
  if (status === "cancelled") return "cancelled";
  return "actionable";
}

/** snake_case status → Title Case (e.g. "in_progress" → "In Progress"). */
export function humanizeStatus(status: string): string {
  return status
    .split("_")
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");
}

/**
 * Inspection-lifecycle status → Pill tone. Unknown statuses fall back to
 * neutral.
 */
const STATUS_TONE: Record<string, PillTone> = {
  requested: "ni",
  scheduled: "info",
  confirmed: "info",
  completed: "sat",
  cancelled: "gen",
};

export function statusTone(status: string): PillTone {
  return STATUS_TONE[status] ?? "neutral";
}

/** Capitalize the first letter only ("client" → "Client"). */
export function capitalize(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

/**
 * `<input type="datetime-local">` ⇄ ISO conversions.
 *
 * The control speaks `YYYY-MM-DDTHH:mm` with no zone and means "wall clock
 * time in the browser's zone"; the API stores a full ISO instant.
 * `new Date(iso).toISOString().slice(0,16)` is the tempting one-liner and it
 * is wrong — that renders the UTC wall clock, so an inspector west of
 * Greenwich opens the field and sees a time nobody scheduled.
 *
 * NOTE: these deliberately use the BROWSER's zone, not the tenant display
 * zone. A native datetime-local picker has no zone control and always
 * submits browser wall-clock, so reading it back in any other zone is what
 * creates an off-by-hours. The card's read-only line still renders in the
 * tenant zone.
 */

/** ISO instant → the `YYYY-MM-DDTHH:mm` the control wants. `''` for no date. */
export function toLocalInputValue(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** `YYYY-MM-DDTHH:mm` (browser wall clock) → ISO instant. `''` for unparseable input. */
export function fromLocalInputValue(local: string): string {
  if (!local) return "";
  const d = new Date(local);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString();
}
