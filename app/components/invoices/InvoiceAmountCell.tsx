import { HubUiProvider, InvoiceAmountCell as HubInvoiceAmountCell } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";

/** Web adapter for the hub-ui invoice amount cell (the package owns the rendering). */
export function InvoiceAmountCell(props: {
  invoice: { amountCents: number; amountPaidCents: number | null; status: string; currency: string };
  currency: string;
  locale: string;
}) {
  return (
    <HubUiProvider messages={hubMessages}>
      <HubInvoiceAmountCell {...props} />
    </HubUiProvider>
  );
}
