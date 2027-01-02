/*
 * Publish and finish-fieldwork: the pre-flight gate state, the sign modal
 * and auto-sign state, the publish flow, the publish click, the finish
 * confirmation, and the commercial subtype/tier save.
 */
import { useState, useCallback, useEffect, useRef } from "react";
import { INSPECTION_STATUS_COMPLETED } from "../shared/inspection-status";
import type { useFieldEnsureHuman } from "../context";
import type { EditorData, FieldDataSource } from "../data-source";
import type { useInspectionState } from "../hooks/useInspection";
import { usePublishFlow } from "../hooks/usePublishFlow";
import { useCommercialReportSave } from "../hooks/useCommercialReportSave";
import { useInspectorSignature } from "../hooks/useInspectorSignature";
import type { PublishReadiness } from "../shared/types";
import { m } from "../i18n";
import { useFinishFieldworkConfirm } from "../components/editor/FinishFieldworkConfirm";

export function useEditorPublish(ctx: {
  state: ReturnType<typeof useInspectionState>;
  data: EditorData;
  dataSource: FieldDataSource;
  ensureHuman: ReturnType<typeof useFieldEnsureHuman>;
  notify: FieldDataSource["notify"];
}) {
  const { state, data, dataSource, ensureHuman, notify } = ctx;
  /* ---------------------------------------------------------------- */
  /* Publish gate state (declared early — used in missingFields memo below) */
  /* ---------------------------------------------------------------- */

  const [publishReadiness, setPublishReadiness] = useState<PublishReadiness | null>(null);
  const [showPublishGate, setShowPublishGate] = useState(false);
  // #50 — the check may be unavailable (offline, blocked, host has none). Publishing still
  // proceeds, but the dialog must say the check did not run rather than silently skipping it.
  const [readinessUnavailable, setReadinessUnavailable] = useState(false);

  /* ---------------------------------------------------------------- */
  /* Auto-sign toggle + manual sign modal */
  /* ---------------------------------------------------------------- */

  const [autoSign, setAutoSign] = useState<boolean>(
   !!(state.inspection as Record<string, unknown>).autoSignOnPublish,
  );
  const [signModalOpen, setSignModalOpen] = useState(false);
  // #106 — applying the inspector signature writes an e-sign record, so it
  // goes through the guard. The pad closes the modal on submit, so there is no
  // control left on screen to carry a pending affordance; a failure comes back
  // through SignModal's `failed` prop, which reads `inspectorSignature.failed`.
  const inspectorSignature = useInspectorSignature(String(data.inspection.id), () => setSignModalOpen(false));
  // #181 — version-history panel (collab Phase 4). Inert when collab is off.
  const [versionHistoryOpen, setVersionHistoryOpen] = useState(false);

  // Sync autoSign local state from loader data when inspection changes
  useEffect(() => {
   setAutoSign(!!(state.inspection as Record<string, unknown>).autoSignOnPublish);
  }, [state.inspection]);

  // Ticking the box only moves LOCAL state now; the publish request carries
  // the value and the server writes it before publishing. Submitting here as
  // well would restore the race this replaced, and persisting a choice the
  // reader can still cancel out of was never the intent either.
  const handleAutoSignToggle = useCallback((checked: boolean) => setAutoSign(checked), []);

  /* Lifecycle writes: publish and finish fieldwork. The flow reloads the editor data on success. */
  // #49 — remember the status the local Completed patch replaced, so a refused publish can put it
  // back. Read inside the state updater: a pending structural edit may have changed the status since mount.
  const statusBeforeMarkComplete = useRef<string | null>(null);
  const publishFlow = usePublishFlow(String(state.inspection.id), {
   confirmHuman: ensureHuman,
   // The editor's inspection copy is frozen at mount (see useInspectionState), so revalidation alone
   // leaves the header badge and the toolbar button stale: patch the status locally as structural edits do.
   onMarkedComplete: () => state.setInspection((prev) => {
    statusBeforeMarkComplete.current = prev.status as string;
    return { ...prev, status: INSPECTION_STATUS_COMPLETED };
   }),
   onMarkedCompleteReverted: () => {
    const prior = statusBeforeMarkComplete.current;
    statusBeforeMarkComplete.current = null;
    if (prior) state.setInspection((prev) => ({ ...prev, status: prior }));
   },
   onFieldworkFinished: () => { state.setInspection((prev) => ({ ...prev, status: INSPECTION_STATUS_COMPLETED })); notify(m.editor_finish_fieldwork_done(), "success", { durationMs: 3000 }); },
   onPublished: () => state.setShowPublishModal(false),
  });

  /* ---------------------------------------------------------------- */
  /* Publish pre-flight */
  /* ---------------------------------------------------------------- */

  const handlePublishClick = useCallback(async () => {
   publishFlow.clearPublishError();
   // Track H (C-12): a fresh on-demand check through the host. It never rejects: `null` (the check could not
   // be made, or the host has none) falls through to publish, so a flaky readiness check never blocks the UX.
   // #50 — falling through is fine; HIDING the skip is not. Carry the null into the dialog as a notice.
   const readiness = await dataSource.resources.publishReadiness?.check(String(state.inspection.id), data.reportId) ?? null;
   setReadinessUnavailable(readiness === null);
   // IA-7: hard gaps block; soft gaps (below the tenant's required
   // threshold) surface as a yellow warning pass with "Publish anyway".
   // Rating-model scheme v11.6, §4 — pending summary items open the same
   // soft gate: they warn, they never block, and "Publish anyway" (the
   // gate's onProceed) publishes past them.
   const summaryPending = readiness?.summaryCheck?.pending.length ?? 0;
   // Equipment recall readiness rides the same soft gate: unchecked
   // equipment and duplicate serials prompt, they never block.
   const recallPrompt = (readiness?.recallCheck?.unchecked.length ?? 0)
    + (readiness?.recallCheck?.duplicateSerials.length ?? 0);
   if (readiness && (!readiness.ready || (readiness.warningDefects?.length ?? 0) > 0 || summaryPending > 0 || recallPrompt > 0)) {
    setPublishReadiness(readiness);
    setShowPublishGate(true);
    return;
   }
   state.setShowPublishModal(true);
  }, [dataSource, state.inspection.id, state.setShowPublishModal, publishFlow.clearPublishError]);

  // A refused "Finish fieldwork" used to say nothing; the flow hands the reason over once per attempt.
  useEffect(() => {
   if (publishFlow.finishError) notify(publishFlow.finishError, "error", { durationMs: 8000 });
  }, [publishFlow.finishError, notify]);

  const { request: handleFinishFieldwork, dialog: finishDialog } = useFinishFieldworkConfirm(publishFlow.finishFieldwork, publishFlow.finishing); // advisory lifecycle move, never a publish gate

  /* Commercial subtype + report tier (CommercialReportControls). */
  const commercialSave = useCommercialReportSave(String(state.inspection.id), (patch) => {
   state.setInspection((prev) => ({ ...prev, ...patch }));
  });
  return {
    publishReadiness, setPublishReadiness, readinessUnavailable, showPublishGate, setShowPublishGate, autoSign,
    handleAutoSignToggle, signModalOpen, setSignModalOpen, inspectorSignature, versionHistoryOpen,
    setVersionHistoryOpen, publishFlow, handlePublishClick, handleFinishFieldwork, finishDialog,
    commercialSave,
  };
}
