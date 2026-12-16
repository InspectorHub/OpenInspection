/**
 * <StripePayPanel> — the Stripe Elements pay panel for an invoice, extracted from
 * <PaymentSection>. Client-only: rendered after a click. Owns its own <Elements>
 * provider and lazy-loads `loadStripe` only after the client clicks "Pay".
 *
 * Payment-intent / clientSecret / confirmPayment logic is keyed by INSPECTION
 * ID, POSTing `/api/public/inspections/:id/pay-intent`. That endpoint requires
 * a live client/co_client grant (IA-34), presented either as the `?token=` this
 * panel is handed or as the same-origin `__Host-portal_session` cookie.
 * gate -- ds — only `ih-*` tokens.
 */
import { useState } from "react";
import { loadStripe, type Stripe as StripeJs } from "@stripe/stripe-js";
import { Elements, PaymentElement, useStripe, useElements } from "@stripe/react-stripe-js";
import { useDisplayLocale } from "~/hooks/useSessionContext";
import { buildStripeElementsOptions } from "~/lib/stripe-elements-options";
import { m } from "~/paraglide/messages";
import { money } from "./payment-helpers";
import { pendingProps, PENDING_CLASS, useActionLatch } from "@core/shared-ui";

type PayPhase = "idle" | "loading" | "ready" | "unavailable" | "paid_already";

export function StripePayPanel({ id, portalToken, balanceDue, inspectorName, brandColor, currency }: { id: string; portalToken?: string | null; balanceDue: number; inspectorName: string; brandColor: string | null; currency?: string }) {
  // Phase B — amounts render in the invoice's snapshot currency (USD fallback).
  const cur = { currency };
  // Stripe renders its own copy inside the Elements iframe; without this it picks
  // the browser's language while the page around it uses the workspace's.
  const locale = useDisplayLocale();
  const [phase, setPhase] = useState<PayPhase>("idle");
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  // What the server actually minted the charge for. Wins over the page's own figure once known.
  const [chargedCents, setChargedCents] = useState<number | null>(null);
  const [stripePromise, setStripePromise] = useState<Promise<StripeJs | null> | null>(null);
  // The return target is captured at click time so `window` is never read during
  // render (SSR-safe). It is the CURRENT url — the invoice page standalone, or the
  // Hub's `?section=payment` tab when mounted inline — so Stripe redirects back to
  // wherever the client started paying.
  const [returnUrl, setReturnUrl] = useState("");
  const latch = useActionLatch(phase === "loading");

  async function startPayment() {
    setReturnUrl(typeof window !== "undefined" ? window.location.href : "");
    setPhase("loading");
    try {
      // IA-34 — the pay-intent endpoint requires a live client/co_client grant.
      // Standalone `/invoice/:id` has only the link's token; inside the Hub the
      // same-origin `__Host-portal_session` cookie rides along automatically, so
      // an absent token is not an error there.
      const qs = portalToken ? `?token=${encodeURIComponent(portalToken)}` : "";
      const res = await fetch(`/api/public/inspections/${id}/pay-intent${qs}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const body = (await res.json().catch(() => ({}))) as {
        data?: { clientSecret?: string; publishableKey?: string; amountCents?: number };
        error?: { code?: string };
      };
      if (res.ok && body.data?.clientSecret && body.data?.publishableKey) {
        setStripePromise(loadStripe(body.data.publishableKey));
        setClientSecret(body.data.clientSecret);
        if (typeof body.data.amountCents === "number") setChargedCents(body.data.amountCents);
        setPhase("ready");
        return;
      }
      setPhase(body.error?.code === "INVOICE_NOT_PAYABLE" ? "paid_already" : "unavailable");
    } catch {
      setPhase("unavailable");
    }
  }

  const shownDue = chargedCents != null ? chargedCents / 100 : balanceDue;

  return (
    <div className="rounded-xl border border-ih-border bg-ih-bg-muted p-4">
      <div className="flex items-center justify-between mb-3">
        <span className="text-[13px] font-semibold text-ih-fg-1">{m.portal_pay_this_invoice()}</span>
        <span className="font-serif text-[18px] font-semibold text-ih-fg-1">{money(shownDue, cur)}</span>
      </div>

      {(phase === "idle" || phase === "loading") && (
        <>
          <button
            type="button"
            {...pendingProps(phase === "loading", () => latch(startPayment))}
            className={`w-full h-11 rounded-lg bg-ih-primary text-ih-primary-fg font-bold text-sm hover:opacity-95 hover:-translate-y-px transition-all shadow-ih-card disabled:opacity-60 disabled:cursor-wait disabled:translate-y-0 ${PENDING_CLASS}`}
          >
            {phase === "loading" ? m.portal_pay_starting_checkout() : m.portal_pay_amount({ amount: money(shownDue, cur) })}
          </button>
          <div className="flex items-center justify-center gap-1.5 mt-3 text-[11px] text-ih-fg-2">
            <svg className="w-3 h-3" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              <rect x="3" y="7" width="10" height="6" rx="1" />
              <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
            </svg>
            {m.portal_pay_secured_no_signature()}
          </div>
        </>
      )}

      {phase === "ready" && clientSecret && stripePromise && (
        <Elements
          stripe={stripePromise}
          options={buildStripeElementsOptions({ clientSecret, brandColor, displayLocale: locale })}
        >
          <CheckoutForm balanceDue={shownDue} returnUrl={returnUrl} currency={currency} />
        </Elements>
      )}

      {phase === "paid_already" && (
        <p className="mt-1 text-[12px] text-ih-fg-3 leading-relaxed">
          {m.portal_pay_already_paid()}
        </p>
      )}

      {phase === "unavailable" && (
        <p className="mt-1 text-[12px] text-ih-fg-3 leading-relaxed">
          {m.portal_pay_unavailable_before()}{" "}
          <span className="font-semibold text-ih-fg-2">{inspectorName || m.portal_pay_inspector_fallback()}</span>{" "}{m.portal_pay_unavailable_after()}
        </p>
      )}
    </div>
  );
}

function CheckoutForm({ balanceDue, returnUrl, currency }: { balanceDue: number; returnUrl: string; currency?: string }) {
  const stripe = useStripe();
  const elements = useElements();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latch = useActionLatch(submitting);

  async function confirm() {
    if (!stripe || !elements) return;
    setSubmitting(true);
    setError(null);
    const { error: payErr } = await stripe.confirmPayment({
      elements,
      // Return to wherever the client started paying (invoice page standalone,
      // or the Hub payment tab inline). Captured at click time → SSR-safe.
      confirmParams: { return_url: returnUrl || (typeof window !== "undefined" ? window.location.href : "") },
    });
    // On success Stripe redirects to return_url; we only reach here on error.
    if (payErr) {
      setError(payErr.message ?? m.portal_pay_error_generic());
      setSubmitting(false);
    }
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
        className={`w-full h-11 rounded-lg bg-ih-primary text-ih-primary-fg font-bold text-sm hover:opacity-95 hover:-translate-y-px transition-all shadow-ih-card disabled:opacity-60 disabled:cursor-wait disabled:translate-y-0 ${PENDING_CLASS}`}
      >
        {submitting ? m.portal_pay_processing() : m.portal_pay_amount({ amount: money(balanceDue, { currency }) })}
      </button>
      {error && <p className="text-[12px] text-ih-bad-fg font-medium">{error}</p>}
      <div className="flex items-center justify-center gap-1.5 text-[11px] text-ih-fg-3">
        <svg className="w-3 h-3" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
          <rect x="3" y="7" width="10" height="6" rx="1" />
          <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
        </svg>
        {m.portal_pay_secured()}
      </div>
    </form>
  );
}
