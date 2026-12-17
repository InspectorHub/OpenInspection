/**
 * Pure view logic for the Communication section (design §2/§3.3). No React, no
 * fetch — unit-testable shaping of the two payload arrays.
 */
import {
  bucketMessages as hubBucketMessages,
  dayKeyInZone as hubDayKeyInZone,
  dayLabel as hubDayLabel,
  deliveryReasonText as hubDeliveryReasonText,
  reasonText as hubReasonText,
  type DeliveryRow,
  type MessageDay,
  type MessageRow,
} from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";

export type { DeliveryRow, MessageDay, MessageRow };

/**
 * OI #271 — one report-link recipient's delivery state. Mirrors
 * `ReportLinkSchema` in `server/api/inspections/communication.ts`.
 *
 * THREE states, and the third is the point: `queued` means a notice exists with
 * a future `send_at`, so nothing has been sent and no open status is possible.
 * Collapsing it into "delivered, not opened" is what makes an inspector chase a
 * client about a report that never left the building — the failure LIA
 * condition 6 exists to prevent.
 */
export interface ReportLinkRow {
  accessTokenId: string;
  recipient: string;
  roleKey: string | null;
  roleLabel: string | null;
  state: "queued" | "delivered" | "opened";
  scheduledAt: number | null;
  sentAt: number | null;
  viewCount: number;
  firstViewedAt: number | null;
  lastViewedAt: number | null;
  /** Art. 21 — a zero count here means "we stopped counting", not "nothing happened". */
  trackingObjected: boolean;
}

/* ------------------------------------------------------------------ */
/*  Outbox — one row per NOTICE, not per log line                      */
/* ------------------------------------------------------------------ */

export interface NoticeChannel {
  channel: string;
  delivered: number;
  total: number;
  /** Worst state within this channel drives its colour. */
  tone: "ok" | "watch" | "bad" | "quiet";
}

export interface NoticeGroup {
  key: string;
  automationId: string | null;
  sendAt: number;
  channels: NoticeChannel[];
  recipients: DeliveryRow[];
  /** True when anything in the group skipped or failed. */
  needsAttention: boolean;
}

/**
 * Group log rows into notices. The REAL key is `notice_id` (C1, design §3.13):
 * one header per recipient x notice, so a stamped row groups with its
 * recipient's other channel attempts. Legacy rows (`notice_id` NULL — written
 * before C1, or a recipient that resolves to neither a user nor a contact)
 * fall back to the interim `(automation_id, send_at)` key: one firing computes
 * `sendAt` once outside both its loops, so every row it emits shares the
 * value. Do NOT group on `event_id`: it is set for `report.published` and
 * nothing else, deliberately, so every other trigger's rows carry NULL and
 * would collapse into one giant group. The `n:`/`f:` prefixes keep the two key
 * spaces disjoint — a stamped row must never join a fallback group.
 */
export function groupDeliveries(rows: DeliveryRow[]): NoticeGroup[] {
  const byKey = new Map<string, DeliveryRow[]>();
  for (const row of rows) {
    const key = row.noticeId ? `n:${row.noticeId}` : `f:${row.automationId}:${row.sendAt}`;
    const list = byKey.get(key) ?? [];
    list.push(row);
    byKey.set(key, list);
  }

  const groups: NoticeGroup[] = [];
  for (const [key, recipients] of byKey) {
    const byChannel = new Map<string, DeliveryRow[]>();
    for (const r of recipients) {
      const list = byChannel.get(r.channel) ?? [];
      list.push(r);
      byChannel.set(r.channel, list);
    }
    const channels: NoticeChannel[] = [...byChannel.entries()].map(([channel, list]) => {
      const delivered = list.filter((r) => r.status === "sent").length;
      const failed = list.some((r) => r.status === "failed");
      const skipped = list.some((r) => r.status === "skipped");
      return {
        channel,
        delivered,
        total: list.length,
        // Everything not delivered is what takes colour; a clean row stays quiet.
        tone: failed ? "bad" : skipped ? "watch" : delivered === list.length ? "quiet" : "ok",
      };
    });
    groups.push({
      key,
      automationId: recipients[0].automationId,
      sendAt: recipients[0].sendAt,
      channels,
      recipients,
      needsAttention: recipients.some((r) => r.status === "failed" || r.status === "skipped"),
    });
  }
  return groups.sort((a, b) => b.sendAt - a.sendAt);
}

/* ------------------------------------------------------------------ */
/*  Reason mapping + message bucketing — the logic lives in            */
/*  @inspectorhub/hub-ui with the surfaces that render it; these       */
/*  wrappers bind this app's message dictionary.                       */
/* ------------------------------------------------------------------ */

/**
 * The raw `error` strings the send paths write today, mapped to sentences.
 * The fallback keeps the RAW value visible inside a sentence — never render a
 * bare machine string, and never render nothing. This is the outbox, which staff
 * read to diagnose; a send dialog uses `deliveryReasonText` and never shows it.
 */
export function reasonText(reasonCode: string | null): string | null {
  return hubReasonText(hubMessages, reasonCode);
}

/**
 * What a send dialog says about a recipient it did not reach. A reason that is
 * not known is never echoed (it can be a provider's own wording, an account id,
 * a statement from the database); the outcome picks a generic sentence instead.
 */
export function deliveryReasonText(reason: string | null | undefined, outcome: "skipped" | "failed" | undefined): string {
  return hubDeliveryReasonText(hubMessages, reason, outcome);
}

/** The civil date an instant falls on in a zone. */
export function dayKeyInZone(epochMs: number, timeZone: string): string {
  return hubDayKeyInZone(epochMs, timeZone);
}

/**
 * Bucket messages (assumed oldest-first) into days, then into runs of
 * consecutive messages from one author, so each run renders under a single
 * name header.
 */
export function bucketMessages<T extends MessageRow>(messages: T[], timeZone: string): MessageDay<T>[] {
  return hubBucketMessages(messages, timeZone);
}

/** `Today` / `Yesterday` / a localized date, for the day separator. */
export function dayLabel(dayKey: string, today: string, yesterday: string, locale: string): string {
  return hubDayLabel(hubMessages, dayKey, today, yesterday, locale);
}
