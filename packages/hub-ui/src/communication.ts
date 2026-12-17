/**
 * Pure view logic for the communication surfaces: delivery-reason wording and
 * message day-bucketing. No React, no fetch — the words arrive as the injected
 * `HubMessages` dictionary, so the same logic serves every host.
 */
import type { HubMessages } from "./messages";
import type { MessageRow } from "./types";
import { cachedDateTimeFormat } from "./format";

/* ------------------------------------------------------------------ */
/*  Reason mapping — raw stored string → words                         */
/* ------------------------------------------------------------------ */

/** The reasons a send path writes that this module can put into words, or null when it cannot. */
export function knownReasonText(messages: HubMessages, reasonCode: string): string | null {
  const norm = reasonCode.trim().toLowerCase();
  switch (norm) {
    case "no sms consent":          return messages.comm_reason_no_sms_consent();
    // Distinct from the above on purpose: "opted out" is an instruction from
    // the recipient that the operator must not work around, while "never opted
    // in" is a gap they may legitimately close by asking.
    case "sms opt-out":             return messages.comm_reason_sms_opt_out();
    case "review_url not configured": return messages.comm_reason_no_review_url();
    case "sms not configured":      return messages.comm_reason_sms_not_configured();
    case "email not configured":    return messages.comm_reason_email_not_configured();
    case "no sms template":         return messages.comm_reason_no_sms_template();
    case "no email template":       return messages.comm_reason_no_email_template();
    case "managed_not_approved":    return messages.comm_reason_managed_not_approved();
    case "managed_quota_exceeded":  return messages.comm_reason_managed_quota();
    case "recipient switched this off": return messages.comm_reason_recipient_muted();
    // The manual-send routes' own reasons.
    case "person is not on this inspection with that role": return messages.comm_reason_not_on_inspection();
    case "no phone on file for this recipient": return messages.comm_reason_no_phone();
    case "no email on file for this recipient": return messages.comm_reason_no_email();
    // The only reason here that is NOT a skip. The row is still pending and
    // still owed, so the fallback's "Skipped — " prefix would be a plain
    // untruth about a message that is going to arrive. The instant it arrives
    // is the row's own `sendAt`, already on screen beside it.
    case "waiting — new company, client email unlocks 24h after signup":
      return messages.comm_reason_cooling_window();
    // The email provider's own limits (see the automation provider-deferral module).
    // The first two are still owed and carry the same "waiting" meaning; the third
    // is final for the month and says so.
    case "waiting — email provider rate limit, retrying shortly":
      return messages.comm_reason_provider_rate_limit();
    case "waiting — daily email sending limit reached, retrying after the next utc midnight":
      return messages.comm_reason_provider_daily_quota();
    case "monthly email sending limit reached at the email provider; this message was not sent":
      return messages.comm_reason_provider_monthly_quota();
  }
  // Reasons that carry a place after a fixed opening.
  if (norm.startsWith("express written consent required in")) return messages.comm_reason_express_consent();
  if (norm.startsWith("no messaging rule for")) return messages.comm_reason_no_rule();
  return null;
}

/**
 * The raw `error` strings the send paths write today, mapped to sentences.
 * The fallback keeps the RAW value visible inside a sentence — never render a
 * bare machine string, and never render nothing. This is the outbox, which staff
 * read to diagnose; a send dialog uses `deliveryReasonText` and never shows it.
 */
export function reasonText(messages: HubMessages, reasonCode: string | null): string | null {
  if (!reasonCode) return null;
  return knownReasonText(messages, reasonCode) ?? messages.comm_reason_fallback({ raw: reasonCode });
}

/**
 * What a send dialog says about a recipient it did not reach. A reason this module does not know is
 * never echoed (it can be a provider's own wording, an account id, a statement from the database); the
 * outcome picks a generic sentence instead: "skipped" is a rule or a missing detail, "failed" means the
 * message was handed on and not delivered.
 */
export function deliveryReasonText(messages: HubMessages, reason: string | null | undefined, outcome: "skipped" | "failed" | undefined): string {
  const known = reason ? knownReasonText(messages, reason) : null;
  if (known) return known;
  return outcome === "failed" ? messages.comm_reason_failed_generic() : messages.comm_reason_skipped_generic();
}

/* ------------------------------------------------------------------ */
/*  Messages — day separators + consecutive grouping                   */
/* ------------------------------------------------------------------ */

export interface MessageDay<T extends MessageRow = MessageRow> {
  /** Civil date key in the viewer's zone (YYYY-MM-DD). */
  dayKey: string;
  /** Runs of consecutive messages from the same author. */
  groups: Array<{ authorKey: string; messages: T[] }>;
}

/** The civil date an instant falls on in a zone. */
export function dayKeyInZone(epochMs: number, timeZone: string): string {
  try {
    // i18n-lint-ok: machine-readable parts, never displayed
    const parts = cachedDateTimeFormat("en-CA", {
      timeZone: timeZone || "UTC",
      year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(new Date(epochMs));
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
    return `${get("year")}-${get("month")}-${get("day")}`;
  } catch {
    return new Date(epochMs).toISOString().slice(0, 10); // tz-lint-ok: unknown-zone fallback only
  }
}

/**
 * Bucket messages (assumed oldest-first) into days, then into runs of
 * consecutive messages from one author, so each run renders under a single
 * name header. The author key includes the contact for inbound rows because
 * the inspector view merges several threads — two contacts must never group
 * even if their display names collide.
 */
export function bucketMessages<T extends MessageRow>(messages: T[], timeZone: string): MessageDay<T>[] {
  const days: MessageDay<T>[] = [];
  for (const msg of messages) {
    const dayKey = dayKeyInZone(msg.createdAt, timeZone);
    let day = days[days.length - 1];
    if (!day || day.dayKey !== dayKey) {
      day = { dayKey, groups: [] };
      days.push(day);
    }
    const authorKey = msg.direction === "out" ? `staff:${msg.fromName ?? ""}` : `contact:${msg.contactId}`;
    let group = day.groups[day.groups.length - 1];
    if (!group || group.authorKey !== authorKey) {
      group = { authorKey, messages: [] };
      day.groups.push(group);
    }
    group.messages.push(msg);
  }
  return days;
}

/** `Today` / `Yesterday` / a localized date, for the day separator. */
export function dayLabel(messages: HubMessages, dayKey: string, today: string, yesterday: string, locale: string): string {
  if (dayKey === today) return messages.comm_day_today();
  if (dayKey === yesterday) return messages.comm_day_yesterday();
  const [y, mo, d] = dayKey.split("-").map(Number);
  return cachedDateTimeFormat(locale, { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" })
    .format(new Date(Date.UTC(y, mo - 1, d, 12)));
}
