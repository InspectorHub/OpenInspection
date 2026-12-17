import type { AdHocRecipient, DeliveryOutcome, HubPerson } from "./types";
import { deliveryReasonText } from "./communication";
import { useHubMessages } from "./messages";

/**
 * What a send did, when it did not reach everyone: how many were reached and, for each person who was
 * not, who they are and why in words. A person is found by the contact id the route echoes back; an
 * ad-hoc recipient by the email it echoes back. One it cannot place is shown as "A recipient" rather
 * than by an id.
 */
export function SendDeliveryResult({ delivery, people, adHoc }: { delivery: DeliveryOutcome; people: HubPerson[]; adHoc?: AdHocRecipient[] }) {
  const messages = useHubMessages();
  const nameOf = (recipient: string) =>
    people.find((p) => p.contactId === recipient || p.email === recipient)?.name
    ?? adHoc?.find((a) => a.email === recipient)?.email
    ?? messages.inspections_hub_send_result_someone();
  return (
    <div className="space-y-3" data-testid="send-delivery-result">
      <p className="text-[13px] font-semibold text-ih-fg-1">
        {delivery.sent === 0 ? messages.inspections_hub_send_result_none() : messages.inspections_hub_send_result_summary({ sent: delivery.sent, total: delivery.sent + delivery.skipped.length })}
      </p>
      <p className="text-[11px] font-bold uppercase tracking-[0.1em] text-ih-fg-3">{messages.inspections_hub_send_result_not_reached()}</p>
      <ul className="space-y-2">
        {delivery.skipped.map((s, i) => (
          <li key={`${s.recipient}-${i}`} className="text-[13px]">
            <span className="font-medium text-ih-fg-1">{nameOf(s.recipient)}</span>
            <span className="block text-[12px] text-ih-bad-fg">{deliveryReasonText(messages, s.reason, s.outcome)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The spoken half of the result. A live region only announces what changes INSIDE a region that was
 * already on the page, so this one is rendered permanently (empty) and gets its text when the result
 * arrives; mounting a status region together with its content is announced unreliably. The visible
 * result is not a live region, so nothing is announced twice.
 */
export function DeliveryAnnouncement({ delivery }: { delivery: DeliveryOutcome | null }) {
  const messages = useHubMessages();
  const text = !delivery ? "" : delivery.sent === 0
    ? messages.inspections_hub_send_result_none()
    : messages.inspections_hub_send_result_summary({ sent: delivery.sent, total: delivery.sent + delivery.skipped.length });
  return <div role="status" className="sr-only" data-testid="delivery-announcement">{text}</div>;
}
