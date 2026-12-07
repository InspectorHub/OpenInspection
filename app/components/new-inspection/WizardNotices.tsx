import { Button } from "@core/shared-ui";
import { LoadFailedNotice } from "../LoadFailedNotice";
import type { WizardDraftState } from "~/lib/wizard-draft";
import { m } from "~/paraglide/messages";

/**
 * The notices that sit above the wizard's step, split out of
 * ../NewInspectionWizard.tsx so that file stays under the large-file ceiling.
 *
 * Both say something the step itself cannot: a saved draft from an
 * interrupted booking (#510), and a services load that failed so the
 * Services step is missing entirely (#502) — the wizard cannot tell a failed
 * fetch from "no catalog", so the failure has to be said here, on every
 * step, until a retry lands.
 */
export function WizardNotices({
  draftOffer,
  onResumeDraft,
  onDiscardDraft,
  servicesFailed,
  onRetryLoad,
  retryingLoad = false,
}: {
  /** A saved draft from an interrupted booking, or null when there is none. */
  draftOffer: WizardDraftState | null;
  onResumeDraft: () => void;
  onDiscardDraft: () => void;
  /** The services fetch failed (as opposed to returning an empty catalog). */
  servicesFailed: boolean;
  onRetryLoad?: () => void;
  retryingLoad?: boolean;
}) {
  if (!draftOffer && !servicesFailed) return null;

  return (
    <>
      {draftOffer && (
        <div className="mb-4 rounded-md border border-ih-watch/40 bg-ih-watch-bg px-3 py-2.5" role="status">
          <p className="text-[12px] font-bold text-ih-watch-fg">{m.newinsp_draft_resume_title()}</p>
          <p className="mt-0.5 text-[12px] text-ih-fg-2">{m.newinsp_draft_resume_body()}</p>
          <div className="mt-2 flex gap-2">
            <Button variant="primary" size="sm" onClick={onResumeDraft}>
              {m.newinsp_draft_resume()}
            </Button>
            <Button variant="secondary" size="sm" onClick={onDiscardDraft}>
              {m.newinsp_draft_discard()}
            </Button>
          </div>
        </div>
      )}
      {servicesFailed && (
        <div className="mb-4 space-y-2">
          <LoadFailedNotice what={m.newinsp_services_load_failed_what()} />
          {onRetryLoad && (
            <Button variant="secondary" size="sm" onClick={onRetryLoad} disabled={retryingLoad}>
              {m.common_retry()}
            </Button>
          )}
        </div>
      )}
    </>
  );
}
