import type { HubSubmitPort } from "../types";
import { useHubMessages } from "../messages";

/**
 * A per-inspection delivery gate: "the client can't open the report until this
 * has happened."
 *
 * The two gates (`agreementRequired`, `paymentRequired`) sat in a "Pricing &
 * gates" section of the report editor's settings sheet, where the only clue
 * they existed was a gear icon with no label. They do more than default the
 * publish dialog's checkboxes: `agreementRequired` decides whether
 * agreement-URL automations fire at all, and `paymentRequired` is what turns a
 * signing link into a sign-and-pay link. Each one belongs on the card for the
 * artifact it gates — the agreement gate with the agreements, the payment gate
 * with the invoice — because that is where somebody would look for it.
 *
 * It renders as a switch, not a button, and sits at the foot of the card BODY,
 * above the action row: it is a piece of this card's state, not one of the
 * card's actions. Saving is immediate; there is nothing to confirm and nothing
 * to lose by flipping it back.
 */
export function GateToggle({
    field,
    checked,
    label,
    testId,
    canEdit = true,
    submitPort,
    pendingValue,
    failed = false,
}: {
    field: "agreementRequired" | "paymentRequired";
    checked: boolean;
    label: string;
    testId?: string;
    /**
     * False for a viewer whose change the API refuses (office staff may switch a
     * requirement on, never off). The switch is then not rendered: a read-only
     * checkbox would still invite the click.
     */
    canEdit?: boolean;
    /**
     * The host's guarded submit. #106 — the toggle writes an order-level
     * gate; it goes through the guard. The checkbox ignores changes
     * (aria-disabled) while in flight, so the guard never has to refuse a
     * second change the user could still make.
     */
    submitPort: HubSubmitPort;
    /**
     * The value the in-flight submission carries, when the host can read it
     * back. Optimistic: the switch follows the pending submission so it
     * doesn't snap back for the length of a round trip.
     */
    pendingValue?: boolean;
    /** The last settled save failed. */
    failed?: boolean;
}) {
    const messages = useHubMessages();
    const saving = submitPort.submitting;
    const shown = pendingValue ?? checked;

    if (!canEdit) return null;

    // #497 — the id is the publish modal's gate-state link target: the
    // modal states a held gate and links here, to the control that writes it.
    return (
        <div id={testId} className="mt-4 pt-3 border-t border-ih-border">
            <label className="flex items-start gap-2 text-[12px] text-ih-fg-3 cursor-pointer">
                <input
                    type="checkbox"
                    checked={shown}
                    // aria-disabled, not native: a focused checkbox that became disabled drops focus to <body>.
                    // The change is ignored while saving and the controlled value stays put.
                    aria-disabled={saving || undefined}
                    data-testid={testId}
                    onChange={(e) => {
                        if (saving) return;
                        submitPort.submit({
                            intent: "save-order",
                            payload: JSON.stringify({ [field]: e.target.checked }),
                        });
                    }}
                    className="mt-0.5 h-4 w-4 rounded border-ih-border-strong text-ih-primary focus:ring-ih-primary/30 aria-disabled:opacity-50"
                />
                <span>{label}</span>
            </label>
            {failed && <p className="mt-1 text-[12px] text-ih-bad-fg">{messages.inspections_hub_error_save_order()}</p>}
        </div>
    );
}
