import { GateToggle as PackageGateToggle, HubUiProvider } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";
import { saveOrderError, useHubSubmitPort } from "~/components/hub-ui-submit";

/**
 * Web adapter: the gate toggle lives in @inspectorhub/hub-ui; this side owns
 * the guarded save-order submit and reads the optimistic value back out of
 * the pending submission so the switch doesn't snap back mid-round-trip.
 */
export function GateToggle(props: {
  field: "agreementRequired" | "paymentRequired";
  checked: boolean;
  label: string;
  testId: string;
  canEdit?: boolean;
}) {
  const { port, fetcher } = useHubSubmitPort(saveOrderError);
  const pending = fetcher.formData?.get("payload");
  const pendingValue =
    typeof pending === "string"
      ? (JSON.parse(pending) as Record<string, boolean>)[props.field]
      : undefined;
  return (
    <HubUiProvider messages={hubMessages}>
      <PackageGateToggle
        {...props}
        submitPort={port}
        pendingValue={pendingValue}
        failed={port.error !== undefined}
      />
    </HubUiProvider>
  );
}
