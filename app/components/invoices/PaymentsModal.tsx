import type { useFetcher } from "react-router";
import { HubUiProvider, PaymentsModal as HubPaymentsModal, type PaymentRow } from "@core/hub-ui";
import type { GuardedSubmit } from "~/hooks/useGuardedSubmit";
import { hubMessages } from "~/components/hub-ui-messages";

export type { PaymentRow };

/** Only the invoice fields this surface reads; the page passes its own row. */
type PaymentsInvoice = {
  id: string;
  clientName: string | null;
  amountCents: number;
  currency: string;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Fetcher = ReturnType<typeof useFetcher<any>>;

interface Props {
  invoice: PaymentsInvoice | null;
  payments: PaymentRow[];
  loading: boolean;
  /** Read-only here: `data` drives the error banner, `state` the busy affordance. */
  fetcher: Fetcher;
  /**
   * Both writes on this surface move money, so neither may go out as a raw
   * `fetcher.submit`. The owner (`/invoices`) holds the guard; this adapter
   * only fires it, translating the package's ports into the route's intents.
   */
  submit: GuardedSubmit;
  /** The guard's own in-flight flag — the pending affordance on both buttons. */
  busy: boolean;
  locale: string;
  /** The COMPANY's IANA timezone — the authority for the date on this surface. */
  companyTimeZone: string;
  onClose: () => void;
}

/**
 * Web adapter for the hub-ui staff payment surface: this app owns the guarded
 * submit and the fetcher; the package owns the modal.
 */
export function PaymentsModal({ invoice, payments, loading, fetcher, submit, busy, locale, companyTimeZone, onClose }: Props) {
  return (
    <HubUiProvider messages={hubMessages}>
      <HubPaymentsModal
        invoice={invoice}
        payments={payments}
        loading={loading}
        result={fetcher.data}
        onRecordPayment={(input) => submit(
          {
            intent: "record-payment",
            id: input.invoiceId,
            amount: input.amount,
            method: input.method,
            occurredAt: input.occurredAt,
            note: input.note,
            allowOverpayment: input.allowOverpayment ? "1" : "",
          },
          { method: "post" },
        )}
        onCorrectPayment={(input) => submit(
          { intent: "correct-payment", id: input.invoiceId, paymentId: input.paymentId, amount: input.amount, reason: input.reason },
          { method: "post" },
        )}
        busy={busy}
        locale={locale}
        companyTimeZone={companyTimeZone}
        onClose={onClose}
      />
    </HubUiProvider>
  );
}
