import { useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "@core/field-ui/components/ConfirmDialog";
import { m } from "~/paraglide/messages";
import { ApplyTemplateModal } from "./ApplyTemplateModal";

/**
 * #519 — apply-to-inspection, gated on a clean editor.
 *
 * Apply snapshots the SAVED template, so a dirty editor must save (or say
 * so) before the apply modal opens; never silently apply the stale saved
 * version. Confirming saves through the route's manual path (its cleanup
 * dialog included) and the modal opens once that save lands clean. A failed
 * save, or cancelling the route's cleanup dialog, clears the intent instead
 * of opening apply later on a save the author did not ask to apply from.
 */
export function useTemplateApplyFlow(input: {
  dirty: boolean;
  saving: boolean;
  /** The save action's last result, as the route reads it. */
  saveResult: { ok?: boolean; error?: string } | undefined;
  onSave: () => void;
}) {
  const { dirty, saving, saveResult, onSave } = input;
  const [applyModalOpen, setApplyModalOpen] = useState(false);
  const [dirtyPrompt, setDirtyPrompt] = useState(false);
  const [applyAfterSave, setApplyAfterSave] = useState(false);
  // The save result as it stood when this intent was armed. Only a NEW
  // result may cancel it: an error left over from an earlier save is still
  // sitting in `saveResult` while `onSave` opens the route's cleanup dialog
  // without submitting, and treating that stale error as this save's failure
  // dropped the intent — the template then saved and Apply never opened.
  // Arming while a save is already in flight is the opposite case: the
  // result on show may BE that save's error (the fetcher stays busy through
  // revalidation after the action answers), so it must not be recorded as
  // stale — arm with `undefined` and whatever settles counts as its result.
  const armedSaveResult = useRef<typeof saveResult>(undefined);

  function requestApply() {
    if (dirty || saving) setDirtyPrompt(true);
    else setApplyModalOpen(true);
  }
  function saveThenApply() {
    setDirtyPrompt(false);
    armedSaveResult.current = saving ? undefined : saveResult;
    setApplyAfterSave(true);
    if (!saving) onSave();
  }
  useEffect(() => {
    if (!applyAfterSave || saving) return;
    if (saveResult !== armedSaveResult.current && saveResult?.error) { setApplyAfterSave(false); return; }
    if (!dirty && saveResult?.ok) {
      setApplyAfterSave(false);
      setApplyModalOpen(true);
    }
  }, [applyAfterSave, saving, dirty, saveResult]);

  return {
    requestApply,
    saveThenApply,
    dirtyPrompt,
    dismissDirtyPrompt: () => setDirtyPrompt(false),
    applyModalOpen,
    closeApplyModal: () => setApplyModalOpen(false),
    /** The route's save gate was cancelled; drop any pending apply. */
    cancelPendingApply: () => setApplyAfterSave(false),
  };
}

export type TemplateApplyFlow = ReturnType<typeof useTemplateApplyFlow>;

export function TemplateApplyDialogs({ flow, templateId, templateName }: {
  flow: TemplateApplyFlow;
  templateId: string;
  templateName: string;
}) {
  return (
    <>
      {flow.dirtyPrompt && (
        <ConfirmDialog
          open
          title={m.templates_apply_dirty_title()}
          message={m.templates_apply_dirty_body()}
          confirmLabel={m.templates_apply_save_first()}
          tone="default"
          onConfirm={flow.saveThenApply}
          onCancel={flow.dismissDirtyPrompt}
        />
      )}
      <ApplyTemplateModal
        open={flow.applyModalOpen}
        onClose={flow.closeApplyModal}
        templateId={templateId}
        templateName={templateName}
      />
    </>
  );
}
