/**
 * #505 — the double-notify warning for Send report.
 *
 * Publishing does not email anyone by itself — delivery is the workspace's
 * `report.published` automation rules' decision, queued for the next flush
 * (up to ~5 min) — but nothing in the hub said whether the automation had
 * already emailed the client, so an inspector who also clicked Send report
 * could email the client twice about the same report. This is the check
 * that warning is built on: which of the people currently ticked in the
 * dialog the automation already reached (or queued) for THIS version.
 *
 * "This version" is approximated by the latest publish time: an automation
 * row is a delivery for the current version when its send time is at or
 * after it — less a grace window, because the trigger fires DURING the
 * publish, before the version row is stamped: the version's publishedAt
 * can land a few seconds after the rows this publish enqueued (observed
 * 1.6s on a first publish). Rows from earlier versions predate it by far
 * more, so amending and re-sending does not warn about the version the
 * client already has. When no publish time is known the filter is off and
 * any automation row warns — a stale warning beats a missed one.
 *
 * Only email-channel automation rows count: an SMS is not a report delivery.
 * A row is matched to a person by contact id, falling back to the email
 * address for rows that carry none.
 */
import type { DeliveryRow } from "~/lib/communication-view";
import type { PersonRow } from "~/components/inspection/PeopleEditor";

/**
 * The trigger fires during the publish, before the version row is stamped,
 * so this version's rows can predate the stamp by the publish duration
 * (observed 1.6s). A row from an earlier version predates it by far more.
 */
const VERSION_GRACE_MS = 60_000;

export interface AutomationDeliveryWarning {
    contactId: string;
    name: string;
    /** `sent` — the email went out. `queued` — scheduled for the next flush, nothing sent yet. */
    state: "sent" | "queued";
}

export function automationWarningsForSelected(
    deliveries: readonly DeliveryRow[],
    people: readonly PersonRow[],
    selectedIds: ReadonlySet<string>,
    publishedAtMs?: number | null,
): AutomationDeliveryWarning[] {
    const warnings: AutomationDeliveryWarning[] = [];
    for (const person of people) {
        if (!selectedIds.has(person.id) || !person.email) continue;
        const email = person.email.toLowerCase();
        const rows = deliveries.filter(
            (d) =>
                d.source === "automation" &&
                d.channel === "email" &&
                (d.status === "sent" || d.status === "pending") &&
                (d.recipientContactId === person.contactId ||
                    (d.recipientContactId == null && d.recipient.toLowerCase() === email)) &&
                (publishedAtMs == null || d.sendAt >= publishedAtMs - VERSION_GRACE_MS),
        );
        if (rows.length === 0) continue;
        warnings.push({
            contactId: person.contactId,
            name: person.name,
            state: rows.some((r) => r.status === "sent") ? "sent" : "queued",
        });
    }
    return warnings;
}
