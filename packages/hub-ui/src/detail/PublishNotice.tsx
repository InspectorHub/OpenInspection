/**
 * <PublishNotice> — confirmation that publishing happened, shown after the
 * publish modal closes.
 *
 * Publishing gave no feedback at all: the modal closed and the only sign it had
 * worked was the Report card flipping to a sentence claiming the client had the
 * report — regardless of whether anyone was emailed.
 *
 * F79 — it no longer names WHO was emailed. It used to, computed from the
 * `notifyClient` / `notifyAgent` checkboxes the modal submitted, and those flags
 * reached a service that never read them: delivery is decided by the workspace's
 * `report.published` automation rules. So "Nobody has been emailed yet" was
 * printed over a publish that had just mailed the client. The banner states what
 * this surface can actually know — the report is published — and names the
 * authority that decides the rest, which is the same thing the publish dialog
 * says before the act.
 *
 * Item 3 — one exception, for amendments the choice was offered for: the
 * server DOES honour `notifyClient` there (it decides whether the
 * `report.amended` rules fire at all), so the banner restates which way the
 * submitted choice went, in the editor receipt's own words. A first publish,
 * and a republish after a retract, keep the single sentence: no choice was
 * offered, so there is nothing to restate.
 *
 * #505 — the sentence says delivery follows the automation rules but never
 * said where to check it, so the banner actively invited the inspector to
 * stop checking. The link goes to the Communication section's Outbox —
 * the per-recipient delivery record — which is the answer to "does my
 * client have it yet".
 */
import { useState } from "react";
import { Banner } from "@inspectorhub/shared-ui";
import { useHubMessages } from "../messages";

/** What the publish submit chose, snapshotted by the modal at submit time. */
export interface PublishNoticeChoice {
    /** The amendment notice box was offered for this publish. */
    offered: boolean;
    /** The inspector ticked it. */
    notified: boolean;
}

export function PublishNotice({
    show,
    notice,
    deliveryHref = "#hub-communication",
}: {
    show: boolean;
    notice?: PublishNoticeChoice | null;
    /** Where the delivery record lives on the host's page. */
    deliveryHref?: string;
}) {
    const messages = useHubMessages();
    const [dismissed, setDismissed] = useState(false);
    if (!show || dismissed) return null;
    return (
        <Banner
            tone="success"
            dismissible
            onDismiss={() => setDismissed(true)}
            actions={(
                <a href={deliveryHref} className="font-bold text-ih-primary hover:underline whitespace-nowrap">
                    {messages.inspections_hub_publish_check_delivery()}
                </a>
            )}
        >
            {messages.inspections_hub_publish_ok()}
            {notice?.offered && (
                <> {" "}{notice.notified ? messages.report_publish_receipt_amendment_notified() : messages.report_publish_receipt_amendment_not_notified()}</>
            )}
        </Banner>
    );
}
