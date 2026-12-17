import { Pill, type PillTone } from "@inspectorhub/shared-ui";
import { useHubMessages, type HubMessages } from "./messages";
import { formatCurrency } from "./format";

/**
 * The Status and Amount columns of the invoices table.
 *
 * The status pill states the lifecycle status, and for a PAID invoice it also
 * states HOW — "PAID · Cheque". That second half is not decoration: on a page
 * whose job is chasing money, "we have it" and "we have it as a cheque somebody
 * still has to bank" are different facts, and the method is the only place the
 * distinction shows without opening the ledger.
 *
 * The amount column states what was BILLED. On a partially paid invoice that
 * is not what is owed, and the status pill beside it can only say "partial" —
 * so the outstanding figure goes here, under the total. Both figures render in
 * the invoice's OWN snapshot currency, never the viewer's live default: a
 * historical record must not get re-labelled when the tenant switches
 * currency, and two amounts in one cell disagreeing about their unit would be
 * worse than showing one. The balance is omitted — not zeroed — whenever it is
 * unknowable: money redacted for this viewer, or a partial with no recorded
 * amount. See `remainingCents`.
 */

/**
 * What is still owed on an invoice, or null when it is unknowable: money
 * redacted for this viewer, or a partial with no recorded amount.
 *
 * Clamped at zero: an external system can report more received than our total
 * after a divergent edit, and a negative balance shown to a client is never the
 * right answer to that — it reads as a refund we are not promising.
 */
export function remainingCents(inv: {
  amountCents?: number | undefined;
  amountPaidCents?: number | null | undefined;
}): number | null {
  if (typeof inv.amountCents !== "number") return null;
  if (typeof inv.amountPaidCents !== "number") return null;
  return Math.max(0, inv.amountCents - inv.amountPaidCents);
}

/** Only the invoice fields the status cell reads; the page passes its own row. */
export type StatusInvoice = {
  status: "draft" | "sent" | "paid" | "partial" | "void";
  paymentMethod: "card" | "check" | "cash" | "offline" | "other" | null;
};

const STATUS_TONE: Record<StatusInvoice["status"], PillTone> = {
  paid: "sat",
  partial: "monitor",
  sent: "info",
  draft: "neutral",
  void: "neutral",
};

export function paymentMethodLabel(messages: HubMessages, method: string): string {
  const labels: Record<string, string> = {
    card: messages.invoices_method_label_card(),
    check: messages.invoices_method_label_check(),
    cash: messages.invoices_method_label_cash(),
    offline: messages.invoices_method_label_offline(),
    other: messages.invoices_method_label_other(),
  };
  return labels[method];
}

export function InvoiceStatusCell({ invoice }: { invoice: StatusInvoice }) {
  const messages = useHubMessages();
  const isPaid = invoice.status === "paid";
  return (
    <Pill tone={STATUS_TONE[invoice.status] ?? "neutral"} className="uppercase tracking-wide">
      {invoice.status}
      {isPaid && invoice.paymentMethod && (
        <span className="font-medium normal-case tracking-normal opacity-80">· {paymentMethodLabel(messages, invoice.paymentMethod)}</span>
      )}
    </Pill>
  );
}

export function InvoiceAmountCell({
  invoice,
  currency: fallbackCurrency,
  locale,
}: {
  /** Structural — any row carrying these four fields, so the table's own
   *  row type stays private to the route. */
  invoice: { amountCents: number; amountPaidCents: number | null; status: string; currency: string };
  /** Used only when the row carries no snapshot currency of its own. */
  currency: string;
  locale: string;
}) {
  const messages = useHubMessages();
  const { amountCents, status } = invoice;
  const currency = invoice.currency || fallbackCurrency;
  const remaining = status === "partial" ? remainingCents(invoice) : null;
  return (
    <div>
      <span className="font-mono text-ih-fg-1">{formatCurrency(amountCents, { locale, currency })}</span>
      {remaining !== null && (
        <span className="block font-mono text-[11px] text-ih-watch-fg">
          {messages.label_hub_invoice_remaining({ amount: formatCurrency(remaining, { locale, currency }) })}
        </span>
      )}
    </div>
  );
}
