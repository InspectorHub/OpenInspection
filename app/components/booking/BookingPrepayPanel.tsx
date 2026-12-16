/**
 * The deposit step, shown BEFORE the booking exists (issue #509).
 *
 * The ordering is the whole feature. The appointment is NOT saved yet, so
 * a declined card means no booking at all — there is nothing to chase.
 * The panel mints a card HOLD against the booking draft (manual capture:
 * funds reserved, nothing moved) and hands the authorized intent id to the
 * parent, which submits it with the booking. The server verifies the hold
 * and captures it once the rows exist; if the booking is refused for any
 * other reason, the hold simply expires.
 *
 * A redirect back from Stripe (3D Secure) reloads this page, so the parent
 * restores the wizard from sessionStorage and passes the authorized intent
 * id back in as `authorizedIntentId` — the panel then renders the
 * authorized state without minting again. "Use a different card" rotates
 * the draft token (via `onResetDraft`), so the re-mint is a fresh intent
 * and the abandoned hold expires unused.
 *
 * Modelled on `BookingDepositPanel` — same lazy `loadStripe` after a click,
 * same Elements-in-a-card shape — but the money semantics are inverted:
 * that one pays an existing booking, this one authorizes a booking that
 * does not exist yet, and its copy must never say the appointment is
 * already booked.
 * gate -- ds — only `ih-*` tokens.
 */
import { useState } from "react";
import { loadStripe, type Stripe as StripeJs } from "@stripe/stripe-js";
import { Elements, PaymentElement, useStripe, useElements } from "@stripe/react-stripe-js";
import { formatCurrency } from "@core/field-ui/shared/format";
import { useDisplayLocale } from "~/hooks/useSessionContext";
import { buildStripeElementsOptions } from "~/lib/stripe-elements-options";
import { m } from "~/paraglide/messages";
import { pendingProps, PENDING_CLASS, useActionLatch } from "@core/shared-ui";

type Phase = "idle" | "loading" | "ready" | "unavailable";

export function BookingPrepayPanel({
  tenant,
  serviceIds,
  depositCents,
  fullFee = false,
  currency,
  companyName,
  draftToken,
  authorizedIntentId,
  onAuthorized,
  onBeginPayment,
  onResetDraft,
}: {
  tenant: string;
  serviceIds: string[];
  depositCents: number;
  /** The amount is the whole fee, not a deposit: the copy must not say it comes off the total. */
  fullFee?: boolean;
  currency: string;
  companyName: string;
  /** Client-generated draft token the hold is minted for and bound to. */
  draftToken: string;
  /** Set when the card is already authorized — after an in-place confirm, or restored from a Stripe redirect. */
  authorizedIntentId: string | null;
  onAuthorized: (paymentIntentId: string) => void;
  /** Called before the hold is minted, so the parent can persist the draft for a redirect back from Stripe. */
  onBeginPayment: () => void;
  /** "Use a different card": rotates the draft token so the re-mint is a fresh hold. */
  onResetDraft: () => void;
}) {
  // No session on a public booking page, so this resolves to the default —
  // which is correct here: the visitor is anonymous and we have no preference
  // of theirs to honour.
  const locale = useDisplayLocale();
  const [phase, setPhase] = useState<Phase>("idle");
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [stripePromise, setStripePromise] = useState<Promise<StripeJs | null> | null>(null);
  const [returnUrl, setReturnUrl] = useState("");

  const amount = formatCurrency(depositCents, { locale, currency });
  const latch = useActionLatch(phase === "loading");

  async function startPayment() {
    onBeginPayment();
    setReturnUrl(typeof window !== "undefined" ? window.location.href : "");
    setPhase("loading");
    try {
      const res = await fetch(`/api/public/book/${tenant}/deposit-intent`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          services: serviceIds.map((serviceId) => ({ serviceId })),
          draftToken,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        data?: { clientSecret?: string; publishableKey?: string };
      };
      if (res.ok && body.data && body.data.clientSecret && body.data.publishableKey) {
        setStripePromise(loadStripe(body.data.publishableKey));
        setClientSecret(body.data.clientSecret);
        setPhase("ready");
        return;
      }
      setPhase("unavailable");
    } catch {
      setPhase("unavailable");
    }
  }

  // Authorized, in this render or restored from a redirect: the card is held
  // and the booking is one click away. The hold is released by the parent
  // rotating the draft if the visitor wants a different card.
  if (authorizedIntentId) {
    return (
      <div className="mt-6 rounded-lg border border-ih-border bg-ih-bg-muted p-4 text-left">
        <div className="flex items-center justify-between gap-3 mb-1">
          <span className="text-[13px] font-semibold text-ih-fg-1">{fullFee ? m.booking_deposit_prepay_heading_full() : m.booking_deposit_prepay_heading()}</span>
          <span className="text-[18px] font-semibold text-ih-fg-1 tabular-nums">{amount}</span>
        </div>
        <p className="text-[12px] text-ih-fg-3 leading-relaxed">
          {(fullFee ? m.booking_deposit_prepay_authorized_full : m.booking_deposit_prepay_authorized)()}
        </p>
        <button
          type="button"
          onClick={onResetDraft}
          className="mt-3 text-[12px] font-semibold text-ih-primary-text underline underline-offset-2"
        >
          {m.booking_deposit_prepay_change_card()}
        </button>
      </div>
    );
  }

  return (
    <div className="mt-6 rounded-lg border border-ih-border bg-ih-bg-muted p-4 text-left">
      <div className="flex items-center justify-between gap-3 mb-1">
        <span className="text-[13px] font-semibold text-ih-fg-1">{fullFee ? m.booking_deposit_prepay_heading_full() : m.booking_deposit_prepay_heading()}</span>
        <span className="text-[18px] font-semibold text-ih-fg-1 tabular-nums">{amount}</span>
      </div>
      <p className="text-[12px] text-ih-fg-3 leading-relaxed mb-3">
        {(fullFee ? m.booking_deposit_prepay_body_full : m.booking_deposit_prepay_body)({ company: companyName })}
      </p>

      {(phase === "idle" || phase === "loading") && (
        <button
          type="button"
          {...pendingProps(phase === "loading", () => latch(startPayment))}
          className={`w-full h-11 rounded-lg bg-ih-primary text-ih-primary-fg font-bold text-sm hover:bg-ih-primary-600 transition-colors disabled:opacity-60 disabled:cursor-wait ${PENDING_CLASS}`}
        >
          {phase === "loading" ? m.booking_deposit_starting() : (fullFee ? m.booking_deposit_pay_button_full : m.booking_deposit_pay_button)({ amount })}
        </button>
      )}

      {phase === "ready" && clientSecret && stripePromise && (
        <Elements
          stripe={stripePromise}
          options={buildStripeElementsOptions({ clientSecret, brandColor: null, displayLocale: locale })}
        >
          <PrepayForm amount={amount} returnUrl={returnUrl} fullFee={fullFee} onAuthorized={onAuthorized} />
        </Elements>
      )}

      {phase === "unavailable" && (
        <p className="text-[12px] text-ih-fg-3 leading-relaxed">
          {m.booking_deposit_prepay_failed({ company: companyName })}
        </p>
      )}
    </div>
  );
}

function PrepayForm({ amount, returnUrl, fullFee, onAuthorized }: {
  amount: string;
  returnUrl: string;
  fullFee: boolean;
  onAuthorized: (paymentIntentId: string) => void;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latch = useActionLatch(submitting);

  async function confirm() {
    if (!stripe || !elements) return;
    setSubmitting(true);
    setError(null);
    const result = await stripe.confirmPayment({
      elements,
      confirmParams: { return_url: returnUrl || (typeof window !== "undefined" ? window.location.href : "") },
      // 'if_required': a plain card resolves in place (the hold below), while
      // a method that needs 3D Secure still redirects to return_url, where
      // the draft restore hands the intent id back. Without this Stripe
      // defaults to always redirecting, and the in-place hold below would
      // never run — and the call's type would be error-only, with no
      // paymentIntent to read at all.
      redirect: 'if_required',
    });
    // On success Stripe either resolves in place (no 3D Secure) or
    // redirects to return_url, which restores the wizard and hands the
    // intent id back through `authorizedIntentId`. A manual-capture hold
    // resolves as `requires_capture` — funds reserved, nothing moved — and
    // only that status authorizes the booking. Anything else is not a hold
    // to book on, and the visitor stays on the card form.
    // The result is a union: error OR paymentIntent, never both. The error
    // return above narrows it, so paymentIntent is present from here on.
    if (result.error) {
      setError(result.error.message ?? m.booking_deposit_error_generic());
      setSubmitting(false);
      return;
    }
    if (result.paymentIntent.status === "requires_capture") {
      onAuthorized(result.paymentIntent.id);
      return;
    }
    setError(m.booking_deposit_error_generic());
    setSubmitting(false);
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    latch(confirm);
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <PaymentElement />
      <button
        type="submit"
        disabled={!stripe} {...pendingProps(submitting)}
        className={`w-full h-11 rounded-lg bg-ih-primary text-ih-primary-fg font-bold text-sm hover:bg-ih-primary-600 transition-colors disabled:opacity-60 disabled:cursor-wait ${PENDING_CLASS}`}
      >
        {submitting ? m.booking_deposit_processing() : (fullFee ? m.booking_deposit_pay_button_full : m.booking_deposit_pay_button)({ amount })}
      </button>
      {error && (
        <div className="rounded-md bg-ih-bad-bg px-3 py-2">
          <p className="text-[12px] font-semibold text-ih-bad-fg">{error}</p>
          {/* A decline here means NO booking was made — the opposite of the
              post-booking panel's copy, and the distinction is the feature. */}
          <p className="mt-0.5 text-[11px] text-ih-bad-fg">{m.booking_deposit_prepay_decline()}</p>
        </div>
      )}
    </form>
  );
}
