import type { useFetcher } from "react-router";
import { HubUiProvider, SendSmsModal as HubSendSmsModal } from "@core/hub-ui";
import { useFetcherResult, useResultSinceMount } from "~/hooks/useFetcherResult";
import { useDeliveryResult } from "~/hooks/useDeliveryResult";
import { hubMessages } from "~/components/hub-ui-messages";
import type { action } from "~/routes/inspector-portal";
import type { PersonRow } from "./PeopleEditor";

/**
 * Web adapter for the hub-ui manual-SMS dialog: this app owns the fetcher;
 * the package owns the dialog.
 */
export function SendSmsModal({
  people,
  fetcher,
  onClose,
}: {
  people: PersonRow[];
  fetcher: ReturnType<typeof useFetcher<typeof action>>;
  onClose: () => void;
}) {
  // Only an answer that arrived while this dialog is open: the fetcher outlives it (see useResultSinceMount).
  const result = useResultSinceMount(fetcher.data);
  const error =
    result?.intent === "send-sms" && "ok" in result && !result.ok
      ? result.error
      : undefined;

  // The fetcher belongs to the parent and outlives this modal: only a result delivered while it is open acts.
  useFetcherResult(fetcher, (d) => {
    if (d.intent === "send-sms" && "ok" in d && d.ok) onClose();
  });

  const { delivery, back } = useDeliveryResult(fetcher, "send-sms");

  return (
    <HubUiProvider messages={hubMessages}>
      <HubSendSmsModal
        people={people}
        submitting={fetcher.state !== "idle"}
        error={error}
        delivery={delivery}
        onSend={(recipients) => {
          // busy-controls-allow: the hub-ui dialog latches the submit in its inFlight ref before calling onSend, so a same-frame double click reaches this once; the gate cannot see the latch across the package boundary
          fetcher.submit(
            { intent: "send-sms", recipients: JSON.stringify(recipients) },
            { method: "post" },
          );
        }}
        onDeliveryBack={back}
        onClose={onClose}
      />
    </HubUiProvider>
  );
}
