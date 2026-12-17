import { useEffect, useState } from "react";
import { Button, Modal, PENDING_CLASS, pendingProps } from "@inspectorhub/shared-ui";
import { useSubmitLatch } from "../useSubmitLatch";
import { useHubMessages } from "../messages";

export interface RetractResult {
    ok?: boolean;
    error?: string;
}

const FORM_ID = "retract-report-form";

/**
 * Retract: take a published report back from clients. It is deliberately not "Edit and republish": that keeps the
 * last published version in front of clients while the inspector edits, and this withdraws the report and expires
 * every link they were sent. Because it cannot be undone by the inspector alone, it asks first, in a dialog that
 * says exactly that (never `window.confirm`).
 *
 * The retract itself is the host's port (`onRetract`); the host reports the
 * in-flight state and the settled result back.
 */
export function RetractReportControl({
    submitting,
    result,
    onRetract,
}: {
    submitting: boolean;
    /** The last retract's settled result, when one has settled. */
    result?: RetractResult;
    onRetract: () => void;
}) {
    const messages = useHubMessages();
    const [open, setOpen] = useState(false);
    const latch = useSubmitLatch(submitting);
    const busy = submitting;
    const done = !submitting && result?.ok === true;

    useEffect(() => {
        if (done) setOpen(false);
    }, [done]);

    const failure = !submitting && result?.ok === false ? result.error : null;

    return (
        <>
            <button
                type="button"
                onClick={() => setOpen(true)}
                className="px-3 py-1.5 rounded-md border border-ih-border text-[12px] font-bold text-ih-fg-2 hover:bg-ih-bg-muted"
            >
                {messages.inspections_hub_report_unpublish()}
            </button>
            <Modal
                open={open}
                onClose={() => { if (!busy) setOpen(false); }}
                title={messages.inspections_hub_retract_title()}
                footer={
                    <>
                        <Button variant="secondary" onClick={() => { if (!busy) setOpen(false); }}>{messages.inspections_hub_retract_cancel()}</Button>
                        <button
                            type="submit"
                            form={FORM_ID}
                            {...pendingProps(busy)}
                            className={`px-3 py-2 rounded-ih-button bg-ih-bad text-ih-fg-inverse text-sm font-bold ${PENDING_CLASS}`}
                        >
                            {busy ? messages.inspections_hub_report_unpublishing() : messages.inspections_hub_retract_confirm()}
                        </button>
                    </>
                }
            >
                <form id={FORM_ID} method="post" onSubmit={latch(() => onRetract())}>
                    <input type="hidden" name="intent" value="unpublish" />
                    <p className="text-sm text-ih-fg-2">{messages.inspections_hub_retract_body()}</p>
                </form>
                {failure && <p className="mt-3 text-sm text-ih-bad-fg" role="alert">{failure}</p>}
            </Modal>
        </>
    );
}
