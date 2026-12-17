import { useState } from "react";
import { Modal, Button, Input, Select, Banner } from "@inspectorhub/shared-ui";
import { formatCurrency, formatDate } from "./format";
import { civilToInstantISO, todayInZone } from "./civil-time";
import { useHubMessages, type HubMessages } from "./messages";
import { paymentMethodLabel } from "./InvoiceCells";

/**
 * The staff payment surface for one invoice.
 *
 * Deliberately the STAFF list, not the client portal or checkout. Recording
 * money is capability-gated on `companyFinance` and attributed to the acting user;
 * the client-facing surfaces have no such actor and must never offer the form.
 * Those two also deliberately quote the full invoice total, which is a settled
 * payment-collection decision this surface does not touch.
 *
 * A form, not a modal chain: amount, method, date and an optional note are all
 * visible at once, because a chain hides the field that matters most.
 */

export type PaymentRow = {
  id: string;
  kind: "deposit" | "balance" | "adjustment" | "refund";
  amountCents: number;
  method: string;
  provider: string | null;
  note: string | null;
  /** ISO-8601 instant the money MOVED, not when the row was written. */
  occurredAt: string;
  recordedBy: string | null;
  recordedByName: string | null;
  refundsId: string | null;
};

/** Only the invoice fields this surface reads; the page passes its own row. */
type PaymentsInvoice = {
  id: string;
  clientName: string | null;
  amountCents: number;
  currency: string;
};

/** The last write's outcome, as the host's mutation reports it. */
export interface PaymentsResult {
  intent?: unknown;
  ok?: boolean;
  error?: string | null;
  /**
   * The server refused the amount as an unconfirmed overpayment, as a fact
   * rather than a sentence. A host that localizes its own error text sets
   * this; the modal then offers the deliberate confirm without having to
   * recognize the refusal in any particular language.
   */
  overpaymentRefused?: boolean;
}

/** What recording a payment hands the host. `occurredAt` is the ISO instant the money moved. */
export interface RecordPaymentInput {
  invoiceId: string;
  amount: string;
  method: string;
  occurredAt: string;
  note: string;
  allowOverpayment: boolean;
}

/** What correcting a payment hands the host. */
export interface CorrectPaymentInput {
  invoiceId: string;
  paymentId: string;
  amount: string;
  reason: string;
}

interface Props {
  invoice: PaymentsInvoice | null;
  payments: PaymentRow[];
  loading: boolean;
  /** The last write's outcome: drives the error banner and the overpayment confirm. */
  result?: PaymentsResult;
  /**
   * Both writes on this surface move money, so neither may go out unguarded:
   * the host holds the guard (duplicate-submit latch, human check) and these
   * ports only fire it. Each returns whether the guard accepted the call.
   */
  onRecordPayment: (input: RecordPaymentInput) => boolean;
  onCorrectPayment: (input: CorrectPaymentInput) => boolean;
  /** The guard's own in-flight flag — the pending affordance on both buttons. */
  busy: boolean;
  locale: string;
  /**
   * The COMPANY's IANA timezone — the authority for the date on this surface.
   * A prop rather than a hook call inside, so the one thing this component must
   * not guess is supplied by its owner and is visible in every test that renders
   * it.
   */
  companyTimeZone: string;
  onClose: () => void;
}

function payMethodOptions(messages: HubMessages) {
  return [
    { value: "cash", label: messages.invoices_pay_method_cash() },
    { value: "check", label: messages.invoices_pay_method_check() },
    { value: "offline", label: messages.invoices_pay_method_offline() },
    { value: "other", label: messages.invoices_pay_method_other() },
  ];
}

/**
 * The picker gives a calendar DAY; the ledger stores an INSTANT. The conversion
 * happens in the browser because that is where the picker is — but the zone it
 * converts in is the COMPANY's, never the browser's.
 *
 * THE ZONE IS NOT A DISPLAY CHOICE HERE. This instant is a financial record: it
 * decides which day, month and accounting period the money landed in, and it is
 * what the QuickBooks push and every ledger roll-up read back. Converting in the
 * recorder's own zone made the answer depend on where the person was sitting —
 * a payment entered as today by a member of staff one zone east of the office
 * was stored as the office's YESTERDAY, and two people recording the same cash
 * the same afternoon from different cities disagreed about the date.
 *
 * Midnight of a day that has already begun IN THAT ZONE is always in the past,
 * so "today" still cannot trip the endpoint's no-future rule — that property is
 * a fact about midnight, not about which zone was picked, and it holds for any
 * company zone, ahead of the recorder or behind.
 */
function civilDayToInstant(day: string, companyTz: string): string {
  return civilToInstantISO(day, "00:00", companyTz);
}

export function PaymentsModal({ invoice, payments, loading, result, onRecordPayment, onCorrectPayment, busy, locale, companyTimeZone, onClose }: Props) {
  const messages = useHubMessages();
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("cash");
  const [occurredOn, setOccurredOn] = useState(() => todayInZone(companyTimeZone));
  const [note, setNote] = useState("");
  const [correcting, setCorrecting] = useState<string | null>(null);
  const [correctedAmount, setCorrectedAmount] = useState("");
  const [reason, setReason] = useState("");

  if (!invoice) return null;
  const currency = invoice.currency;
  const data = result;

  // Receipts add, refunds subtract — the same one rule the ledger applies. A
  // correction is a refund-kind row, so it lands here without a special case.
  const receivedCents = payments.reduce(
    (sum, p) => sum + (p.kind === "refund" ? -p.amountCents : p.amountCents),
    0,
  );
  // The inspector's question is "how much is still owed", not "how much has
  // been paid" — so this is the figure that gets the size.
  const remainingCents = invoice.amountCents - receivedCents;

  // The endpoint refuses an overpayment until it is confirmed, because the same
  // input is far more often a decimal-point typo than a client rounding up.
  // The structured flag is the contract; the message match stays for hosts
  // that forward the server's English refusal verbatim.
  const overpaymentRefused =
    data?.intent === "record-payment" && data.ok === false &&
    (data.overpaymentRefused === true || /exceeds/i.test(data.error ?? ""));

  function submitPayment(allowOverpayment: boolean) {
    onRecordPayment({
      invoiceId: invoice!.id,
      amount,
      method,
      occurredAt: occurredOn ? civilDayToInstant(occurredOn, companyTimeZone) : "",
      note,
      allowOverpayment,
    });
  }

  function submitCorrection(paymentId: string) {
    // Only clear the form when the guard actually accepted the call. Clearing
    // on a refused second click would wipe the amount and reason the user is
    // still waiting on an answer for.
    const sent = onCorrectPayment({ invoiceId: invoice!.id, paymentId, amount: correctedAmount, reason });
    if (!sent) return;
    setCorrecting(null);
    setCorrectedAmount("");
    setReason("");
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`${messages.invoices_payments_title()} — ${invoice.clientName || "—"}`}
      footer={<Button variant="secondary" onClick={onClose}>{messages.common_close()}</Button>}
    >
      <div className="space-y-4">
        {/* Step 3 — the remaining balance is the prominent figure, formatted
            through the shared money formatter with the INVOICE's own currency
            snapshot rather than the tenant's live setting. */}
        <div className="rounded-lg border border-ih-border bg-ih-bg-muted px-4 py-3">
          {/* fg-2, not fg-3: on the MUTED panel rather than the card, fg-3
              measures 4.34:1 in light mode — under AA for text this size. */}
          <div className="text-[11px] font-bold uppercase tracking-wide text-ih-fg-2">
            {messages.invoices_payments_remaining()}
          </div>
          <div className="text-2xl font-bold text-ih-fg-1 tabular-nums">
            {formatCurrency(remainingCents, { locale, currency })}
          </div>
          <div className="mt-1 text-[12px] text-ih-fg-2">
            {messages.invoices_payments_total_label()} {formatCurrency(invoice.amountCents, { locale, currency })}
            {" · "}
            {messages.invoices_payments_received_label()} {formatCurrency(receivedCents, { locale, currency })}
          </div>
        </div>

        {data?.ok === false && data.error && <Banner tone="danger">{data.error}</Banner>}
        {overpaymentRefused && (
          <Button variant="secondary" onClick={() => submitPayment(true)} pending={busy}>
            {messages.invoices_payments_record_anyway()}
          </Button>
        )}

        {/* Step 2 — the rows, not just a total. Once an invoice can hold several
            payments, "paid $250" stops being the whole story, and a disputed
            payment is only answerable if amount, method, date and recorder are
            all on the page. */}
        <section>
          <h3 className="text-xs font-bold uppercase tracking-wide text-ih-fg-3 mb-2">
            {messages.invoices_payments_ledger_title()}
          </h3>
          {loading && payments.length === 0 ? (
            <p className="text-[13px] text-ih-fg-3">{messages.common_loading()}</p>
          ) : payments.length === 0 ? (
            <p className="text-[13px] text-ih-fg-3">{messages.invoices_payments_empty()}</p>
          ) : (
            <ul className="divide-y divide-ih-border rounded-lg border border-ih-border">
              {payments.map((p) => {
                const isCorrection = p.kind === "refund";
                // A payment can be corrected once. Offering the control on a row
                // that already carries a correction would only earn a 409, and
                // the correction is right there on the page saying so.
                const corrected = payments.some((other) => other.refundsId === p.id);
                return (
                  <li key={p.id} className="px-3 py-2.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                      <span className={`text-[15px] font-bold tabular-nums ${isCorrection ? "text-ih-bad-fg" : "text-ih-fg-1"}`}>
                        {isCorrection ? "−" : ""}
                        {formatCurrency(p.amountCents, { locale, currency })}
                      </span>
                      <span className="text-[12px] text-ih-fg-3">
                        {paymentMethodLabel(messages, p.method) ?? p.method} · {formatDate(p.occurredAt, { locale })}
                      </span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                      <span className="text-[12px] text-ih-fg-3">
                        {p.recordedByName
                          ? messages.invoices_payments_recorded_by({ name: p.recordedByName })
                          : messages.invoices_payments_recorded_automatically()}
                      </span>
                      {!isCorrection && !p.provider && !corrected && (
                        <button
                          type="button"
                          onClick={() => setCorrecting(correcting === p.id ? null : p.id)}
                          className="text-[12px] font-bold text-ih-fg-2 hover:underline"
                        >
                          {messages.invoices_payments_correct()}
                        </button>
                      )}
                    </div>
                    {/* A long note must not break the row — it wraps and the
                        row grows, rather than pushing the amount off the end. */}
                    {p.note && (
                      <p className="mt-1 text-[12px] text-ih-fg-3 break-words whitespace-pre-wrap">{p.note}</p>
                    )}
                    {correcting === p.id && (
                      <div className="mt-2 space-y-2 rounded-md border border-ih-border bg-ih-bg-muted p-3">
                        <p className="text-[12px] text-ih-fg-3">{messages.invoices_payments_correct_hint()}</p>
                        <Input
                          label={messages.invoices_payments_corrected_amount_label()}
                          type="number" min="0" step="0.01" inputMode="decimal"
                          value={correctedAmount}
                          onChange={(e) => setCorrectedAmount(e.target.value)}
                        />
                        <Input
                          label={messages.invoices_payments_reason_label()}
                          placeholder={messages.invoices_payments_reason_placeholder()}
                          value={reason}
                          onChange={(e) => setReason(e.target.value)}
                        />
                        <div className="flex justify-end gap-2">
                          <Button variant="secondary" onClick={() => setCorrecting(null)}>{messages.common_cancel()}</Button>
                          <Button variant="primary" pending={busy} onClick={() => submitCorrection(p.id)}>
                            {messages.invoices_payments_correct_submit()}
                          </Button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Step 1 — the date is VISIBLE and EDITABLE, pre-filled with today
            rather than assumed to be today. Tuesday's cash is recorded on
            Thursday, and a hidden date makes every reporting period wrong. */}
        <section className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wide text-ih-fg-3">
            {messages.invoices_payments_record_title()}
          </h3>
          <div className="grid gap-2 sm:grid-cols-3">
            <Input
              label={messages.invoices_payments_amount_label()}
              type="number" min="0" step="0.01" inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
            <Select
              label={messages.invoices_payments_method_label()}
              options={payMethodOptions(messages)}
              value={method}
              onChange={(e) => setMethod(e.target.value)}
            />
            <Input
              label={messages.invoices_payments_date_label()}
              type="date"
              max={todayInZone(companyTimeZone)}
              value={occurredOn}
              onChange={(e) => setOccurredOn(e.target.value)}
            />
          </div>
          <Input
            label={messages.invoices_payments_note_label()}
            placeholder={messages.invoices_payments_note_placeholder()}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="flex justify-end">
            <Button variant="primary" pending={busy} onClick={() => submitPayment(false)}>
              {busy ? messages.invoices_payments_submitting() : messages.invoices_payments_submit()}
            </Button>
          </div>
        </section>
      </div>
    </Modal>
  );
}
