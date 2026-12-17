import { HubUiProvider, InvoiceStatusCell as HubInvoiceStatusCell, type StatusInvoice } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";

/** Web adapter for the hub-ui invoice status cell (the package owns the rendering). */
export function InvoiceStatusCell({ invoice }: { invoice: StatusInvoice }) {
  return (
    <HubUiProvider messages={hubMessages}>
      <HubInvoiceStatusCell invoice={invoice} />
    </HubUiProvider>
  );
}
