import { useState, useMemo, useRef, useEffect } from "react";
import { useFetcher } from "react-router";
import type { CompanyProfile } from "./booking-constants";
import type { PublicAddressSuggestion } from "./PublicAddressAutocomplete";
import { validateBookingDate } from "./booking-date-rules";
import { resolveOrderDeposit } from "../../../server/lib/billing/deposit-policy";
import { m } from "~/paraglide/messages";

/** Where a returning visitor's own contact details are remembered (this device only). */
const REMEMBERED_CONTACT_KEY = "oi.booking.contact";

/**
 * Where an in-progress booking draft is kept while the visitor is away at
 * Stripe (3D Secure redirects back to this page). The booking itself does
 * not exist yet, so there is no id to resume from — the draft IS the resume.
 * Read only when the URL carries Stripe's return params; a stale draft
 * otherwise sits inert and is cleared on a successful booking.
 */
const BOOKING_DRAFT_KEY = "oi.booking.draft";

function newDraftToken(): string {
  // crypto.randomUUID is absent outside a secure context, and it must be
  // called on crypto itself — detached, it throws (its `this` must be a
  // Crypto). The same guard lives in field-ui's context and photo upload.
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `draft-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

interface UseBookingFormStateArgs {
  profile: CompanyProfile | null;
  preselected: { id: string; name: string } | null;
  /** The tenant slug from /book/:tenant — always present when the page renders. */
  tenant: string;
  agentRefSlug: string | null;
  /** Set when a signed-in agent is booking on behalf of a client. */
  agentBooking?: { agentName: string; tenantId: string } | null;
}

export function useBookingFormState({ profile, preselected, tenant, agentRefSlug, agentBooking }: UseBookingFormStateArgs) {
  const [step, setStep] = useState(0);

  // Form state
  const [address, setAddress] = useState("");
  // The structured half of the address, set only when the visitor picks a
  // suggestion. Null for a typed address — which is a real outcome the server
  // reports, not a value to invent.
  const [addressPick, setAddressPick] = useState<PublicAddressSuggestion | null>(null);
  const [selectedServices, setSelectedServices] = useState<Set<string>>(new Set());
  const [inspectionDate, setInspectionDate] = useState("");
  const [timeWindow, setTimeWindow] = useState("morning");
  const [customTime, setCustomTime] = useState("09:00");
  const [clientName, setClientName] = useState("");
  const [clientEmail, setClientEmail] = useState("");
  // Track L (D6, path A) — unchecked-by-default SMS opt-in (TCPA consent).
  const [smsOptin, setSmsOptin] = useState(false);
  // The language the client asked to be addressed in. Starts null and is only
  // ever set by them clicking an option: a default here would make every
  // booking look like a stated preference.
  const [locale, setLocale] = useState<string | null>(null);
  const [chosenInspectorId, setChosenInspectorId] = useState<string | null>(preselected?.id ?? null);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  // Bumped after each submit that spent a token, so the challenge is rendered again and the next attempt gets a fresh one.
  const [turnstileRound, setTurnstileRound] = useState(0);
  /** Set once the booking exists — the capability the deposit-intent route keys on. */
  const [bookedInspectionId, setBookedInspectionId] = useState<string | null>(null);
  const turnstileRef = useRef<HTMLDivElement>(null);

  // Issue #509 — the deposit is collected BEFORE the booking exists, as a
  // card hold against this draft. The token is generated once per booking
  // attempt and binds the hold to the draft: the mint stamps it in the
  // intent's metadata and the submission carries it back, so a hold minted
  // for one draft cannot pay for another booking.
  const [draftToken, setDraftToken] = useState<string>(() => newDraftToken());
  /** The authorized hold, once the visitor's card has been held. */
  const [preauth, setPreauth] = useState<{ paymentIntentId: string } | null>(null);
  // What the hold was authorized FOR. A hold is for an exact amount, so a
  // changed selection after authorizing voids it: the hold stays on the
  // card until it expires, but the booking must not be submitted on it.
  // The effect below clears it, and the visitor mints a fresh hold for the
  // new selection (same draft token, new amount, new intent).
  const preauthBasis = useMemo(
    () => JSON.stringify({ s: [...selectedServices].sort(), d: inspectionDate, w: timeWindow, c: customTime }),
    [selectedServices, inspectionDate, timeWindow, customTime],
  );
  const [authorizedBasis, setAuthorizedBasis] = useState<string | null>(null);
  useEffect(() => {
    if (preauth && authorizedBasis && preauthBasis !== authorizedBasis) {
      setPreauth(null);
      setAuthorizedBasis(null);
    }
  }, [preauth, authorizedBasis, preauthBasis]);
  /** What of the deposit this submission already collected, via the hold. */
  const [depositPrepaidCents, setDepositPrepaidCents] = useState(0);

  function authorizeDeposit(paymentIntentId: string) {
    setPreauth({ paymentIntentId });
    setAuthorizedBasis(preauthBasis);
  }

  /** "Use a different card": the old hold is abandoned (it expires unused)
      and the next mint — same attempt, new token — is a fresh hold. */
  function resetDepositDraft() {
    setPreauth(null);
    setAuthorizedBasis(null);
    setDraftToken(newDraftToken());
  }

  function saveDraft() {
    if (agentBooking) return;
    try {
      sessionStorage.setItem(BOOKING_DRAFT_KEY, JSON.stringify({
        address, addressPick, services: [...selectedServices], date: inspectionDate,
        timeWindow, customTime, clientName, clientEmail, smsOptin, locale,
        inspectorId: chosenInspectorId, tenant, agentRefSlug, draftToken,
      }));
    } catch {
      // Private mode / storage disabled — a 3D Secure redirect then lands
      // on an empty form instead of a restored one. The booking is unaffected.
    }
  }

  function clearDraft() {
    try {
      sessionStorage.removeItem(BOOKING_DRAFT_KEY);
    } catch {
      // Nothing to do: the value was never readable in the first place.
    }
  }

  // A Stripe redirect (3D Secure) reloads this page mid-booking. The draft
  // saved before the hold was minted restores the wizard to the confirm
  // step; the return params say whether the card was authorized. Runs once,
  // only when the URL carries Stripe's return params — a stale draft without
  // them sits inert. The agent branch never starts a payment, so it never
  // restores one either.
  const restoredRef = useRef(false);
  useEffect(() => {
    if (restoredRef.current || agentBooking) return;
    restoredRef.current = true;
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const paymentIntentId = params.get("payment_intent");
    const redirectStatus = params.get("redirect_status");
    if (!paymentIntentId || !redirectStatus) return;
    let draft: Record<string, unknown> | null = null;
    try {
      const raw = sessionStorage.getItem(BOOKING_DRAFT_KEY);
      draft = raw ? JSON.parse(raw) as Record<string, unknown> : null;
    } catch {
      // Corrupt draft — `draft` stays null and the restore is skipped.
    }
    if (!draft) return;
    if (typeof draft.address === "string") setAddress(draft.address);
    if (draft.addressPick && typeof draft.addressPick === "object") {
      setAddressPick(draft.addressPick as PublicAddressSuggestion);
    }
    // Filtered once, used twice: the selection and the authorized-basis
    // snapshot below must agree about which services the draft held.
    const draftServices = Array.isArray(draft.services)
      ? draft.services.filter((s): s is string => typeof s === "string")
      : [];
    if (Array.isArray(draft.services)) {
      setSelectedServices(new Set(draftServices));
    }
    if (typeof draft.date === "string") setInspectionDate(draft.date);
    if (typeof draft.timeWindow === "string") setTimeWindow(draft.timeWindow);
    if (typeof draft.customTime === "string") setCustomTime(draft.customTime);
    if (typeof draft.clientName === "string") setClientName(draft.clientName);
    if (typeof draft.clientEmail === "string") setClientEmail(draft.clientEmail);
    if (typeof draft.smsOptin === "boolean") setSmsOptin(draft.smsOptin);
    if (typeof draft.locale === "string") setLocale(draft.locale);
    if (typeof draft.inspectorId === "string") setChosenInspectorId(draft.inspectorId);
    if (typeof draft.draftToken === "string") setDraftToken(draft.draftToken);
    setAuthorizedBasis(JSON.stringify({
      s: [...draftServices].sort(),
      d: draft.date ?? "", w: draft.timeWindow ?? "", c: draft.customTime ?? "",
    }));
    setStep(3);
    if (redirectStatus === "succeeded") {
      setPreauth({ paymentIntentId });
    } else {
      setMessage({ text: m.booking_deposit_prepay_decline(), ok: false });
    }
    // The Stripe params have done their job; drop them so a reload does not
    // restore twice. Anything else on the URL (?ref=, ?inspector=) stays.
    const kept = new URLSearchParams(window.location.search);
    kept.delete("payment_intent");
    kept.delete("payment_intent_client_secret");
    kept.delete("redirect_status");
    const next = kept.toString();
    window.history.replaceState(null, "", window.location.pathname + (next ? `?${next}` : ""));
  }, [agentBooking]);

  // Repeat visitors re-typed their own name and email on every booking. Their
  // OWN contact details are remembered on this device only — never the address
  // or the services, which belong to one property, and never in an agent's
  // booking, where the fields hold someone else's client.
  const [prefilledFromDevice, setPrefilledFromDevice] = useState(false);
  const rememberContact = !agentBooking;
  useEffect(() => {
    if (!rememberContact) return;
    try {
      const raw = localStorage.getItem(REMEMBERED_CONTACT_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw) as { name?: string; email?: string };
      if (!saved.name && !saved.email) return;
      setClientName((current) => current || saved.name || "");
      setClientEmail((current) => current || saved.email || "");
      setPrefilledFromDevice(true);
    } catch {
      // A malformed or blocked store just means no prefill.
    }
  }, [rememberContact]);

  /** "Not you?" — a different person on a shared device starts clean. */
  function clearRememberedContact() {
    try {
      localStorage.removeItem(REMEMBERED_CONTACT_KEY);
    } catch {
      // Nothing to do: the value was never readable in the first place.
    }
    setClientName("");
    setClientEmail("");
    setPrefilledFromDevice(false);
  }

  function saveRememberedContact() {
    if (!rememberContact) return;
    try {
      localStorage.setItem(REMEMBERED_CONTACT_KEY, JSON.stringify({ name: clientName, email: clientEmail }));
    } catch {
      // Private mode / storage disabled — booking still succeeded.
    }
  }

  const toggleService = (id: string) =>
    setSelectedServices((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });

  const totalPrice = useMemo(() => {
    if (!profile) return 0;
    return profile.services
      .filter((s) => selectedServices.has(s.id))
      .reduce((sum, s) => sum + s.price / 100, 0);
  }, [selectedServices, profile]);

  // A QUOTE of what will be asked for up front, from the same arithmetic the
  // server runs. Shown before the client commits, because a charge discovered
  // after clicking Book is a chargeback and a review. The authoritative figure
  // comes back in the booking response and is what the payment step charges.
  // Quoted only when a card can actually be taken: a "deposit is collected when
  // you book" line above a Pay button that then fails is worse than no line. The
  // booking itself is unaffected; the server records what is owed either way.
  const paymentsAvailable = profile?.paymentsAvailable === true;
  const depositQuoteCents = useMemo(() => {
    if (!profile || !paymentsAvailable) return 0;
    return resolveOrderDeposit({
      tenant: profile.depositPolicy ?? null,
      lines: profile.services
        .filter((s) => selectedServices.has(s.id))
        .map((s) => ({ priceCents: s.price, policy: s.depositPolicy ?? null })),
    });
  }, [selectedServices, profile, paymentsAvailable]);

  // What the SERVER froze, once the booking exists. Null until then; 0 means it
  // asked for nothing, and the payment step is not rendered at all.
  const [depositDueCents, setDepositDueCents] = useState<number | null>(null);

  /** A deposit is due AND this company can take cards — and this visitor is
      the one paying it (an agent booking on behalf of a client never is).
      The booking cannot be confirmed until the hold is authorized. */
  const depositDueBeforeConfirm = depositQuoteCents > 0 && paymentsAvailable && !agentBooking;

  // An authenticated agent is not an anonymous visitor, so the bot challenge
  // does not apply to them; every anonymous submit still faces it.
  const needsTurnstile = !!profile?.turnstileSiteKey && !agentBooking;

  /**
   * F42 — why the chosen date cannot be submitted, or null.
   *
   * Recomputed on every render rather than stored: a value the visitor typed
   * (which several browsers accept past `min`), a tab left open across midnight
   * and a date pasted into the field all reach the same check this way. The
   * server re-decides in the company's timezone; this is what stops the visitor
   * filling in three more steps first.
   */
  const dateIssue = validateBookingDate(inspectionDate);
  /** Set by the schedule step from `/api/public/slots`: nothing bookable that day. */
  const [dateUnbookable, setDateUnbookable] = useState(false);

  const canNext =
    step === 0 ? address.length > 2 :
    step === 1 ? selectedServices.size > 0 :
    step === 2 ? inspectionDate.length > 0 && !dateIssue && !dateUnbookable
      && clientName.length > 0 && clientEmail.length > 0 :
    needsTurnstile ? !!turnstileToken : true;

  /**
   * F44 — what the total actually buys.
   *
   * The confirm step said `Services  1 selected` with `$450.00` on the next
   * line, so the one number the client is agreeing to had no subject. The names
   * come from the same catalogue rows the prices do.
   */
  const selectedServiceNames = useMemo(
    () => (profile?.services ?? []).filter((s) => selectedServices.has(s.id)).map((s) => s.name),
    [profile, selectedServices],
  );

  const inspectorOptions = useMemo(() => {
    const base = profile?.allowInspectorChoice && profile.inspectors.length > 0 ? [...profile.inspectors] : [];
    if (preselected && !base.some((i) => i.id === preselected.id)) {
      base.push({ id: preselected.id, name: preselected.name, photoUrl: null });
    }
    return base;
  }, [profile, preselected]);

  const chosenInspectorName = useMemo(() => {
    if (!chosenInspectorId) return m.helper_booking_inspector_first_available();
    const found = inspectorOptions.find((i) => i.id === chosenInspectorId);
    if (found) return found.name ?? m.helper_booking_inspector_default();
    return m.helper_booking_inspector_default();
  }, [chosenInspectorId, inspectorOptions]);

  // The agent branch submits through the route action: the hold endpoint is
  // authenticated and the session token never leaves the server side of this
  // app. The anonymous branch keeps posting to the public endpoint directly.
  const agentFetcher = useFetcher<{ ok?: boolean; error?: string }>();
  useEffect(() => {
    if (agentFetcher.state !== "idle" || !agentFetcher.data) return;
    if (agentFetcher.data.ok) {
      setMessage({ text: m.helper_booking_submit_success(), ok: true });
      setStep(3);
    } else {
      setMessage({ text: agentFetcher.data.error || m.helper_booking_submit_error(), ok: false });
    }
  }, [agentFetcher.state, agentFetcher.data]);

  function submitAgentHold() {
    const fd = new FormData();
    fd.append("_intent", "agent-book");
    fd.append("address", address);
    fd.append("date", inspectionDate);
    fd.append("timeSlot", timeWindow === "custom" ? customTime : timeWindow);
    if (chosenInspectorId) fd.append("inspectorId", chosenInspectorId);
    for (const id of selectedServices) fd.append("serviceId", id);
    fd.append("clientName", clientName);
    fd.append("clientEmail", clientEmail);
    agentFetcher.submit(fd, { method: "post" });
  }

  async function handleSubmit() {
    if (agentBooking) {
      submitAgentHold();
      return;
    }
    setSubmitting(true);
    setMessage(null);
    let succeeded = false;
    try {
      const res = await fetch(`/api/public/book`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenant,
          address,
          // Sent only when a suggestion was picked. The server re-resolves the
          // placeId through Places Details for the authoritative ZIP and the
          // coordinates; the zip here is the client-side hint and the fallback
          // when details cannot be reached.
          ...(addressPick?.zip ? { addressZip: addressPick.zip } : {}),
          ...(addressPick?.placeId ? { addressPlaceId: addressPick.placeId } : {}),
          date: inspectionDate,
          timeSlot: timeWindow === "custom" ? "custom" : timeWindow,
          ...(timeWindow === "custom" ? { customTime } : {}),
          ...(chosenInspectorId ? { inspectorId: chosenInspectorId } : {}),
          services: [...selectedServices].map(id => ({ serviceId: id })),
          clientName,
          clientEmail,
          ...(smsOptin ? { smsOptin: true } : {}),
          // Omitted entirely when unanswered — the server stores NULL, which
          // is not the same as storing 'en'.
          ...(locale ? { locale } : {}),
          ...(turnstileToken ? { turnstileToken } : {}),
          ...(agentRefSlug ? { agentRefSlug } : {}),
          // Issue #509 — the hold this booking is submitted with. Absent
          // when no deposit is due or the company cannot take cards; the
          // server refuses the booking without it when one is due.
          ...(preauth ? { depositPreauth: { paymentIntentId: preauth.paymentIntentId, draftToken } } : {}),
        }),
      });
      if (res.ok) {
        succeeded = true;
        saveRememberedContact();
        clearDraft();
        const created = (await res.json().catch(() => ({}))) as {
          data?: { inspectionId?: string; depositRequiredCents?: number; depositPrepaidCents?: number };
        };
        setBookedInspectionId(created.data?.inspectionId ?? null);
        setDepositDueCents(created.data?.depositRequiredCents ?? 0);
        setDepositPrepaidCents(created.data?.depositPrepaidCents ?? 0);
        setMessage({ text: m.helper_booking_submit_success(), ok: true });
        setStep(3);
      } else {
        // A company that cannot take another booking right now (for example, at its monthly inspection allowance)
        // answers 409 with a neutral message, and this is where the visitor first sees it. That is a deliberate
        // product choice: the public profile does not reveal a company's internal usage in advance, so the page
        // cannot know before the submit. Do not add a pre-submit hint without revisiting that choice.
        const d = await res.json().catch(() => ({}));
        setMessage({ text: (d as { error?: { message?: string } })?.error?.message || m.helper_booking_submit_error(), ok: false });
      }
    } catch {
      setMessage({ text: m.helper_booking_network_error(), ok: false });
    } finally {
      setSubmitting(false);
      // A challenge token is good for one request, whatever the answer was: drop it. After a refusal the challenge is rendered again
      // for the next attempt; after a booking nothing more is asked of this visitor, and the challenge is hidden instead.
      if (turnstileToken) {
        setTurnstileToken(null);
        if (!succeeded) setTurnstileRound((n) => n + 1);
      }
    }
  }

  return {
    step, setStep,
    address, setAddress,
    addressPick, setAddressPick,
    selectedServices,
    inspectionDate, setInspectionDate,
    timeWindow, setTimeWindow,
    customTime, setCustomTime,
    clientName, setClientName,
    clientEmail, setClientEmail,
    smsOptin, setSmsOptin,
    locale, setLocale,
    chosenInspectorId, setChosenInspectorId,
    submitting: submitting || agentFetcher.state === "submitting",
    message,
    turnstileToken, setTurnstileToken,
    turnstileRound,
    turnstileRef,
    toggleService,
    totalPrice,
    depositQuoteCents,
    depositDueCents,
    depositPrepaidCents,
    paymentsAvailable,
    bookedInspectionId,
    currency: profile?.currency ?? "USD",
    needsTurnstile,
    /** A deposit is due AND this company can take cards — and this visitor
        is the one paying it (an agent booking on behalf of a client never
        is). The booking cannot be confirmed until the hold is authorized. */
    depositDueBeforeConfirm,
    draftToken,
    preauth,
    authorizeDeposit,
    resetDepositDraft,
    saveDraft,
    canNext,
    dateIssue,
    dateUnbookable, setDateUnbookable,
    selectedServiceNames,
    inspectorOptions,
    chosenInspectorName,
    handleSubmit,
    tenant,
    prefilledFromDevice,
    clearRememberedContact,
    rememberContact,
  };
}
