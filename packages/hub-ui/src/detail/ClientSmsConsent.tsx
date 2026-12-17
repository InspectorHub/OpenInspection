import { Button } from "@inspectorhub/shared-ui";
import { BlockHeading } from "./BlockHeading";
import type { PillTone } from "@inspectorhub/shared-ui";
import { useHubMessages } from "../messages";
import { useSubmitLatch } from "../useSubmitLatch";

/**
 * Client SMS consent status + attestation (Track L (E)).
 *
 * It carries a heading, because every other card on this page has one and
 * without it this card read as a divider between two others. And a button
 * rather than an 11px text link, because recording that a client agreed to be
 * texted is a claim the operator stands behind — the weakest control on the
 * page was carrying the page's only legal attestation.
 */
export function ClientSmsConsent({
    consent,
    attesting,
    error,
    onAttest,
}: {
    consent: "granted" | "revoked" | "none";
    attesting: boolean;
    /** The last attestation's failure message, when it failed. */
    error?: string;
    /** Record the attestation; the host owns the write. */
    onAttest: () => void;
}) {
    const messages = useHubMessages();
    const latch = useSubmitLatch(attesting);

    const label =
        consent === "granted"
            ? messages.inspections_hub_sms_granted()
            : consent === "revoked"
              ? messages.inspections_hub_sms_revoked()
              : messages.inspections_hub_sms_not_recorded();
    const tone: PillTone = consent === "granted" ? "sat" : consent === "revoked" ? "defect" : "neutral";

    return (
        <div className="space-y-2">
            <BlockHeading title={messages.inspections_hub_sms_heading()} pill={{ tone, label }} />
            {consent !== "granted" && (
                <>
                    <p className="text-[12px] text-ih-fg-3">{messages.inspections_hub_sms_explainer()}</p>
                    <form method="post" onSubmit={latch(() => onAttest())}>
                        <input type="hidden" name="intent" value="attest-sms" />
                        <Button type="submit" variant="secondary" size="sm" pending={attesting}>
                            {attesting ? messages.inspections_hub_sms_recording() : messages.inspections_hub_sms_confirm()}
                        </Button>
                    </form>
                </>
            )}
            {error && <p className="text-[12px] text-ih-bad-fg">{error}</p>}
        </div>
    );
}
