import { useRef, useState } from "react";
import { useHubMessages } from "../messages";
import type { WizardDraftStore } from "./wizard-draft";

/** What the host's create port answers with; `undefined` is a success with no body (a redirect the host followed). */
export interface WizardCreateResult {
  intent?: string;
  ok?: boolean;
  error?: {
    code?: string;
    message?: string;
    details?: { billingPortalUrl?: string | null; cap?: number; resetsAt?: string };
  };
}

/**
 * The wizard's Create submit: quota gate, failure reporting and
 * close-on-success. The post itself is the host's port — the host owns the
 * guarded, idempotent transport (a tenant created three byte-identical
 * inspections seconds apart because Create was a plain submit behind a
 * button that stayed live, so the host's submit must refuse a second
 * in-flight call; this hook's own latch is the first line, not the only).
 */
export function useWizardCreate(
  onClose: () => void,
  buildPayload: () => Record<string, string>,
  ports: {
    createInspection: (payload: Record<string, string>) => Promise<WizardCreateResult | undefined>;
    draftStore: WizardDraftStore;
  },
) {
  const messages = useHubMessages();
  const [creating, setCreating] = useState(false);
  const inFlight = useRef(false);
  // Free-tier usage quotas — when the create POST comes back 402
  // QUOTA_EXHAUSTED, the wizard stays open and shows an upgrade panel instead
  // of silently closing. `undefined` = not exceeded; `null` = exceeded with no
  // configured billing portal (CTA hidden); a string is the billingPortalUrl.
  const [quotaExceeded, setQuotaExceeded] = useState<string | null | undefined>(undefined);
  const [quotaWindow, setQuotaWindow] = useState<{ cap: number; resetsAt: string | null } | undefined>(undefined);
  const [createError, setCreateError] = useState<string | null>(null);

  function settle(data: WizardCreateResult | undefined) {
    // No body is a success, not an unknown: a successful create answers with
    // a redirect the host follows without ever producing a result body, so
    // only a completed (non-redirect) response carries one — either the
    // free-tier cap panel, or a failed create (#482) that keeps the wizard
    // open and shows the server's message on the Confirm step instead of
    // closing and discarding the filled form.
    if (data && data.intent !== "create") return;
    if (data?.ok === false && data.error?.code === "QUOTA_EXHAUSTED") {
      setQuotaExceeded(data.error.details?.billingPortalUrl ?? null);
      setQuotaWindow({ cap: data.error.details?.cap ?? 0, resetsAt: data.error.details?.resetsAt ?? null });
      return;
    }
    if (data?.ok === false) {
      setCreateError(data.error?.message ?? messages.new_inspection_create_failed());
      return;
    }
    // #510 — the booking exists now; the draft it came from must not be
    // offered again the next time the wizard opens.
    ports.draftStore.clear();
    onClose();
  }

  /**
   * Seed the at-open free-tier quota gate from the caller-supplied props:
   * a tenant already at the monthly cap sees the upgrade panel the instant
   * the wizard opens, instead of walking all four steps and hitting the 402
   * on Create. Deliberately called only on `open`, not on every parent
   * re-render: a background loader revalidation must not stomp on a 402
   * that just set quotaExceeded to a different value.
   */
  function seedQuota(
    exceededAtOpen: string | null | undefined,
    allowance: { cap: number; resetsAt: string | null } | undefined,
  ) {
    setQuotaExceeded(exceededAtOpen);
    setQuotaWindow(allowance);
  }

  /** Reset the submit outcome, for the wizard's close/reset effect. */
  function resetCreate() {
    setQuotaExceeded(undefined);
    setCreateError(null);
  }

  function handleSubmit() {
    // Two clicks in one frame both run before `creating` renders.
    if (inFlight.current) return;
    inFlight.current = true;
    setCreating(true);
    // A retry starts clean — a stale failure message must not linger while
    // the new submit is in flight (#482).
    setCreateError(null);
    ports.createInspection(buildPayload()).then(
      (data) => {
        inFlight.current = false;
        setCreating(false);
        settle(data);
      },
      () => {
        inFlight.current = false;
        setCreating(false);
        setCreateError(messages.new_inspection_create_failed());
      },
    );
    // Closing happens once the create settles (see settle above) — a
    // QUOTA_EXHAUSTED rejection keeps the wizard open to show the upgrade
    // panel instead of closing immediately on submit.
  }

  return { creating, quotaExceeded, quotaWindow, createError, handleSubmit, seedQuota, resetCreate };
}
