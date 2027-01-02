/**
 * Pure report-action helpers for the inspector portal, extracted from
 * app/routes/inspector-portal.tsx. The route re-exports them so existing
 * import sites keep working. Behavior unchanged.
 */
import type { PublishReadiness } from "@core/field-ui/shared/types";
import { REPORT_STATUS } from "~/lib/status";

/*  Report action matrix (pure — testable)                            */
/* ------------------------------------------------------------------ */

/**
 * Report action buttons for the current user's capabilities and report status.
 * The order lifecycle is deliberately not an input: it tracks the job, not the
 * report, and gating on it here left the card empty for every inspection that
 * was never marked completed. Returns an ordered array of action identifiers.
 *
 * `editingAgain` — a published report reopened with "Edit and republish" — is
 * an amendment in progress, not a finished one: the inspector is mid-correction
 * and the hub offers the same Publish the editor does, opening the same modal
 * with the same notify-client choice (#484). Without it, the amendment could
 * only leave through the editor, and the hub's checkbox was unreachable.
 */
export function reportActions(
  caps: { publish: boolean; edit: boolean },
  reportStatus: string,
  editingAgain = false,
): Array<'submit' | 'publish' | 'return' | 'unpublish'> {
  if (reportStatus === REPORT_STATUS.PUBLISHED) {
    return caps.publish ? (editingAgain ? ['publish', 'unpublish'] : ['unpublish']) : [];
  }
  if (reportStatus === REPORT_STATUS.SUBMITTED) return caps.publish ? ['publish', 'return'] : [];
  // in_progress (or unknown). Submitting for review writes to the report, so it needs the same access the report editor does.
  if (caps.publish) return ['publish'];
  return caps.edit ? ['submit'] : [];
}

/**
 * Publish pre-flight verdict (review item 1): whether the readiness the hub
 * fetched on demand should open the gate modal instead of the publish dialog.
 * Null — the check could not be made — falls through to publish, so a flaky
 * pre-flight never blocks the act. The editor's handlePublishClick reads the
 * same verdict.
 */
export function shouldShowPublishGate(readiness: PublishReadiness | null): boolean {
  if (readiness === null) return false;
  // Equipment recall readiness rides the same soft gate as in the editor:
  // unchecked equipment and duplicate serials prompt, never block. Without
  // this the hub published straight past a prompt the editor would show.
  const recallPrompt = (readiness.recallCheck?.unchecked.length ?? 0)
    + (readiness.recallCheck?.duplicateSerials.length ?? 0);
  // Pending summary items ride the same soft gate: the modal is where
  // they are shown, so publishing past them from the hub would skip a
  // prompt the editor shows.
  const summaryPrompt = readiness.summaryCheck?.pending.length ?? 0;
  return !readiness.ready || (readiness.warningDefects?.length ?? 0) > 0
    || recallPrompt > 0 || summaryPrompt > 0;
}
