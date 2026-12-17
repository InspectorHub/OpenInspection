/**
 * When a monthly allowance renews: the UTC date it is defined by, and the same
 * instant in the viewer's own zone, both visible (a hover-only hint is not
 * reachable on a phone). `resetsAt` is the ISO instant the server sends.
 */
import { formatDate, formatDateTime } from "./format";
import { useHubMessages } from "./messages";

export function AllowanceResetNote({
  resetsAt,
  className,
  locale,
  timeZone,
}: {
  resetsAt: string;
  className?: string;
  /** The viewer's display locale and zone, supplied by the host. */
  locale: string;
  timeZone: string;
}) {
  const messages = useHubMessages();
  const utcDate = formatDate(resetsAt, { locale, timeZone: "UTC", month: "short" });
  if (!utcDate) return null;
  return (
    <span className={className}>
      {messages.allowance_resets_utc({ date: utcDate })}
      {timeZone !== "UTC" && (
        <>
          {" · "}
          {messages.allowance_resets_local({ when: formatDateTime(resetsAt, { locale, timeZone }) })}
        </>
      )}
    </span>
  );
}
