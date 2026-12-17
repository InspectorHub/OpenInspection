import type { ComponentProps } from "react";
import { HubUiProvider, InvoiceCard as PackageInvoiceCard } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";
import { saveOrderError, useHubSubmitPort } from "~/components/hub-ui-submit";

type Props = Omit<
  ComponentProps<typeof PackageInvoiceCard>,
  "pricePort" | "gatePort" | "gatePendingValue" | "gateFailed"
>;

/**
 * Web adapter: the invoice card lives in @inspectorhub/hub-ui; this side
 * owns the two guarded save-order submits (price and payment gate — separate
 * guards, as the gate toggle carried its own before).
 */
export function InvoiceCard(props: Props) {
  const { port: pricePort } = useHubSubmitPort(saveOrderError);
  const { port: gatePort, fetcher: gateFetcher } = useHubSubmitPort(saveOrderError);
  const pending = gateFetcher.formData?.get("payload");
  const gatePendingValue =
    typeof pending === "string"
      ? (JSON.parse(pending) as Record<string, boolean>).paymentRequired
      : undefined;
  return (
    <HubUiProvider messages={hubMessages}>
      <PackageInvoiceCard
        {...props}
        pricePort={pricePort}
        gatePort={gatePort}
        gatePendingValue={gatePendingValue}
        gateFailed={gatePort.error !== undefined}
      />
    </HubUiProvider>
  );
}
