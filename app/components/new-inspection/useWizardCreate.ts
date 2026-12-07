import { useEffect, useState } from "react";
import { useGuardedSubmit } from "~/hooks/useGuardedSubmit";
import { clearWizardDraft } from "~/lib/wizard-draft";
import { m } from "~/paraglide/messages";

/**
 * The wizard's Create submit, split out of ../NewInspectionWizard.tsx so
 * that file stays under the large-file ceiling. Guard, quota gate, failure
 * reporting and close-on-success are verbatim.
 *
 * The create POST is guarded, not bare (portal #105): one in-flight submit
 * at a time, carrying an idempotency key the server dedupes on. A tenant
 * created three byte-identical inspections seconds apart because Create was
 * a plain `fetcher.submit` behind a button that stayed live.
 *
 * A successful create returns a redirect from the action, which React Router
 * follows directly — fetcher.data never populates on that path, so the
 * settle effect below only ever fires for a completed (non-redirect)
 * response: either the free-tier cap panel, or a failed create (#482) that
 * keeps the wizard open and shows the server's message on the Confirm step
 * instead of closing and discarding the filled form.
 */
export function useWizardCreate(
  onClose: () => void,
  buildPayload: () => Record<string, string>,
) {
  const { fetcher, submit: submitCreate, busy: creating } = useGuardedSubmit();
  // Free-tier usage quotas — when the create POST comes back 402
  // QUOTA_EXHAUSTED, the wizard stays open and shows an upgrade panel instead
  // of silently closing. `undefined` = not exceeded; `null` = exceeded with no
  // configured billing portal (CTA hidden); a string is the billingPortalUrl.
  const [quotaExceeded, setQuotaExceeded] = useState<string | null | undefined>(undefined);
  const [quotaWindow, setQuotaWindow] = useState<{ cap: number; resetsAt: string | null } | undefined>(undefined);
  const [createError, setCreateError] = useState<string | null>(null);

  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data) return;
    const data = fetcher.data as {
      intent?: string;
      ok?: boolean;
      error?: { code?: string; message?: string; details?: { billingPortalUrl?: string | null; cap?: number; resetsAt?: string } };
    };
    if (data.intent !== "create") return;
    if (data.ok === false && data.error?.code === "QUOTA_EXHAUSTED") {
      setQuotaExceeded(data.error.details?.billingPortalUrl ?? null);
      setQuotaWindow({ cap: data.error.details?.cap ?? 0, resetsAt: data.error.details?.resetsAt ?? null });
      return;
    }
    if (data.ok === false) {
      setCreateError(data.error?.message ?? m.new_inspection_create_failed());
      return;
    }
    // #510 — the booking exists now; the draft it came from must not be
    // offered again the next time the wizard opens.
    clearWizardDraft();
    onClose();
  // onClose is re-created every render (inline arrow at the call site) but is
  // always functionally equivalent (`() => setWizardOpen(false)`, and setState
  // setters are referentially stable) — intentionally omitted to avoid
  // re-running this effect on every parent render, mirroring the
  // conflictFetcher effect above.
  }, [fetcher.state, fetcher.data]);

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
    // A retry starts clean — a stale failure message must not linger while
    // the new submit is in flight (#482).
    setCreateError(null);
    // Returns false and does nothing if a create is already in flight — the
    // button below is disabled too, but that only takes effect on the NEXT
    // render, which a double click beats.
    submitCreate(buildPayload(), { method: "post", action: "/inspections" });
    // Closing happens once the fetcher settles (see the effect above) — a
    // QUOTA_EXHAUSTED rejection keeps the wizard open to show the upgrade
    // panel instead of closing immediately on submit.
  }

  return { creating, quotaExceeded, quotaWindow, createError, handleSubmit, seedQuota, resetCreate };
}
