/*
 * Mobile list rating: the checklist's inline rows beside Speed Mode.
 *
 * A second presentation of the same quick-rating flow, not a second flow:
 * the write is the interaction hook's `commitRating`, the defect/monitor
 * pause decision is `ratingPauseKind`, the pause area is the same
 * component Speed Mode expands (built here once for both surfaces), the
 * leave-defect prompt is the same state, and Undo restores through
 * `restoreRating` with the same toast wording. Only where it renders
 * differs — under the rated row, without leaving the list.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type MutableRefObject, type ReactNode } from "react";
import { findRatingLevel, ratingPauseKind, resolveItemLevels } from "../shared/rating-levels";
import { ratingUndoMessage } from "../components/editor-shared/rating-undo";
import { assessItemSummary, type SummaryCheckCategory, type SummaryCheckItem } from "../shared/summary-check";
import { makeCustomDefect, type CustomDefect } from "../shared/custom-defects";
import { useInspectionState } from "../hooks/useInspection";
import { useFindings } from "../hooks/useFindings";
import { usePhotoBatchUpload } from "../hooks/usePhotoBatchUpload";
import type { SpeedUndo } from "../components/editor/SpeedMode";
import { EMPTY_DEFECT_DRAFT, SpeedModeInlineArea, type SpeedDefectDraft } from "../components/editor/SpeedModeInlineArea";
import { SpeedModeUndoToast } from "../components/editor/SpeedModeUndoToast";
import { LeaveDefectPrompt } from "../components/editor/LeaveDefectPrompt";

/**
 * Subscribes ONE mounted pause form to the shared draft store. The phone
 * mounts the checklist twice (stack + Items drawer, both kept mounted),
 * so two copies of the same form can be alive: typing in one must show
 * in the other, or the second copy's next keystroke overwrites the
 * stored draft with its stale fields. Only the subscribed forms
 * re-render per keystroke — never the editor tree around them.
 */
export function SyncedDraft(props: {
  draftKey: string;
  draftsRef: MutableRefObject<Record<string, SpeedDefectDraft>>;
  listenersRef: MutableRefObject<Set<() => void>>;
  children: (draft: SpeedDefectDraft, onChange: (draft: SpeedDefectDraft | null) => void) => ReactNode;
}) {
  const { draftKey, draftsRef, listenersRef } = props;
  const draft = useSyncExternalStore(
    useCallback((onStoreChange: () => void) => {
      listenersRef.current.add(onStoreChange);
      return () => { listenersRef.current.delete(onStoreChange); };
    }, [listenersRef]),
    () => draftsRef.current[draftKey] ?? EMPTY_DEFECT_DRAFT,
    // The pause only appears after client interaction, but every other
    // useSyncExternalStore in the repo passes a server snapshot; the
    // empty draft is a module-level constant, so this is stable.
    () => EMPTY_DEFECT_DRAFT,
  );
  const onChange = useCallback((next: SpeedDefectDraft | null) => {
    if (next === null) delete draftsRef.current[draftKey];
    else draftsRef.current[draftKey] = next;
    for (const listener of listenersRef.current) listener();
  }, [draftKey, draftsRef, listenersRef]);
  return <>{props.children(draft, onChange)}</>;
}

export interface LeavePromptState {
  itemId: string;
  sectionId: string;
  targetRating: string;
}

export function useInlineRating(ctx: {
  state: ReturnType<typeof useInspectionState>;
  findings: ReturnType<typeof useFindings>;
  readOnly: boolean;
  activeUnitId: string | null;
  commitRating: (sectionId: string, itemId: string, rating: string | null) => void;
  checkLeaveDefect: (itemId: string, sectionId: string, prevRating: string | null, newRating: string) => boolean;
  restoreRating: (itemId: string, previous: string | null, ratedUnitId?: string | null, expectedCurrent?: string) => boolean;
  leavePrompt: LeavePromptState | null;
  setLeavePrompt: (next: LeavePromptState | null | ((prev: LeavePromptState | null) => LeavePromptState | null)) => void;
  dismissLeavePrompt: () => void;
  excludeLeaveDefects: () => void;
  defectCategories?: SummaryCheckCategory[];
  photoUpload: ReturnType<typeof usePhotoBatchUpload>;
  onAddDefectPhoto?: (itemId: string, target: { kind: "canned" | "custom"; id: string }) => void;
  onAddDefectPhotoCamera?: (itemId: string, target: { kind: "canned" | "custom"; id: string }) => void;
  onReuseDefectPhoto?: (itemId: string, target: { kind: "canned" | "custom"; id: string }) => void;
}) {
  const {
    state, findings, readOnly, activeUnitId, commitRating, checkLeaveDefect,
    restoreRating, leavePrompt, setLeavePrompt, dismissLeavePrompt,
    excludeLeaveDefects, defectCategories, photoUpload,
    onAddDefectPhoto, onAddDefectPhotoCamera, onReuseDefectPhoto,
  } = ctx;

  const [inlinePause, setInlinePause] = useState<{ itemId: string; sectionId: string; kind: "defect" | "monitor"; formOpen: boolean } | null>(null);
  const [inlineUndo, setInlineUndo] = useState<SpeedUndo | null>(null);
  // Unsubmitted defect-note drafts, held here — above both surfaces — per
  // unit, section and item. Rating another row, switching mode or
  // switching unit unmounts the pause form; the words typed into it must
  // come back when that item's pause reopens, on either surface, instead
  // of being silently dropped with the form. The unit is part of the key:
  // the same item in another unit is another result, and its pause starts
  // empty rather than offering the first unit's words to submit there.
  // A ref, not state: a keystroke in the defect form must not re-render
  // the whole editor tree. The pause area echoes typing from its own
  // local state and reports each change here for storage; the stored
  // draft is read back only when a pause (re)mounts.
  const defectDraftsRef = useRef<Record<string, SpeedDefectDraft>>({});
  const defectDraftListenersRef = useRef(new Set<() => void>());
  // Ratings tapped before first sync only queue: neither doc nor state
  // carries them, so a second tap on the same row would capture the
  // stored (stale) value as Undo's previous instead of the queued first
  // tap. Track the latest queued rating per finding until sync lands.
  const pendingRatingsRef = useRef(new Map<string, string | null>());
  useEffect(() => {
    if (findings.ready) pendingRatingsRef.current.clear();
  }, [findings.ready]);
  // Opening Speed Mode (or the report turning read-only) takes the screen:
  // an inline pause or toast left behind it would act on a list nobody is
  // looking at any more. The leave-defect prompt goes with them: left
  // parked, it would revive under the row when the inspector returns to
  // the list, asking about a rating change they have moved on from.
  // (Choosing Speed Mode with an empty queue opens no overlay at all, so
  // nothing else dismisses it on that path.) The defect drafts above are
  // deliberately kept — they are the inspector's typed words, restored
  // when the item's pause reopens.
  useEffect(() => {
    if (state.speedMode || readOnly) {
      setInlinePause(null);
      setInlineUndo(null);
      dismissLeavePrompt();
    }
  }, [state.speedMode, readOnly, dismissLeavePrompt]);
  // The pause belongs to the unit it was rated in. A unit switch rebinds
  // `findings` to the new unit, so a pause left open would save its
  // Ignore flag into the wrong unit. Close it (the typed draft is kept
  // under its own unit's key above and restored on return)
  // (and the leave-defect prompt, whose Exclude writes the same way)
  // rather than render another unit's pause here.
  const pauseUnitRef = useRef(activeUnitId);
  useEffect(() => {
    if (pauseUnitRef.current === activeUnitId) return;
    pauseUnitRef.current = activeUnitId;
    setInlinePause(null);
    dismissLeavePrompt();
  }, [activeUnitId, dismissLeavePrompt]);
  // Undo must call the CURRENT restoration callback: a rating made before
  // the collab doc syncs captures the pre-sync write API, whose queue no
  // longer flushes once sync has landed. The item, previous rating and
  // unit stay captured; only the callback is read fresh.
  const restoreRatingRef = useRef(restoreRating);
  restoreRatingRef.current = restoreRating;

  const handleInlineRating = useCallback((sectionId: string, itemId: string, rating: string) => {
    if (readOnly) return;
    const item = state.findItemById(itemId);
    const itemLevels = resolveItemLevels(state.ratingLevels, item ?? {});
    const level = findRatingLevel(itemLevels, rating);
    if (!level) return;
    const prevResult = state.getResult(itemId, sectionId);
    const storedRating = typeof prevResult?.rating === "string" ? (prevResult.rating as string) : null;
    const pendingKey = `${activeUnitId ?? ""}:${sectionId}:${itemId}`;
    const prevRating = !findings.ready && pendingRatingsRef.current.has(pendingKey)
      ? pendingRatingsRef.current.get(pendingKey) ?? null
      : storedRating;
    // Re-tapping the stored rating is not a new rating: no write, no
    // toast, and an open pause area stays exactly as it was.
    if (prevRating === rating) return;
    // Read BEFORE the write, exactly as Speed Mode reads it.
    const triggersLeave = checkLeaveDefect(itemId, sectionId, prevRating, rating);
    commitRating(sectionId, itemId, rating);
    if (!findings.ready) pendingRatingsRef.current.set(pendingKey, rating);
    const ratedUnitId = activeUnitId;
    setInlineUndo({
      message: ratingUndoMessage(itemLevels, rating, prevRating),
      keep: true,
      onUndo: () => {
        if (!restoreRatingRef.current(itemId, prevRating, ratedUnitId, rating)) return;
        pendingRatingsRef.current.set(pendingKey, prevRating);
        setInlinePause((p) => (p?.itemId === itemId ? null : p));
        setLeavePrompt((p) => (p?.itemId === itemId ? null : p));
      },
    });
    const pauseKind = ratingPauseKind(level, prevResult);
    if (pauseKind) {
      setInlinePause({ itemId, sectionId, kind: pauseKind, formOpen: true });
    } else {
      setInlinePause((p) => (p?.itemId === itemId ? null : p));
    }
    if (level.isDefect === true) {
      setLeavePrompt(null);
    } else if (triggersLeave) {
      setLeavePrompt({ itemId, sectionId, targetRating: rating });
    } else {
      setLeavePrompt((prev) => prev?.itemId === itemId && prev.sectionId === sectionId ? { ...prev, targetRating: rating } : prev);
    }
  }, [readOnly, state.findItemById, state.ratingLevels, state.getResult, checkLeaveDefect, commitRating, activeUnitId, setLeavePrompt, findings.ready]);

  const inlineContinue = useCallback(() => {
    dismissLeavePrompt();
    setInlinePause(null);
  }, [dismissLeavePrompt]);
  const inlineIgnore = useCallback(() => {
    if (!inlinePause) return;
    findings.setItemFlag(inlinePause.sectionId, inlinePause.itemId, inlinePause.kind === "defect" ? "defectPromptDismissed" : "monitorPauseDismissed", true);
    dismissLeavePrompt();
    setInlinePause(null);
  }, [inlinePause, findings, dismissLeavePrompt]);
  const inlineExpandForm = useCallback(() => {
    setInlinePause((p) => (p && !p.formOpen ? { ...p, formOpen: true } : p));
  }, []);

  // One pause-area builder for both quick-rating surfaces: Speed Mode
  // renders it in the overlay (with [Skip], which re-queues), the mobile
  // checklist renders it under the rated row (without [Skip] — no queue).
  // The defect form, photo entry, notes and leave-defect prompt inside
  // are the same component with the same wiring either way.
  const buildPauseArea = (args: {
    itemId: string;
    sectionId: string;
    kind: "defect" | "monitor";
    formOpen: boolean;
    showSkip: boolean;
    onContinue: () => void;
    onSkip: () => void;
    onIgnore: () => void;
    onExpandForm: () => void;
  }) => {
    const item = state.findItemById(args.itemId);
    const result = state.getResult(args.itemId, args.sectionId);
    const summary = item ? assessItemSummary(
      { id: args.itemId, sectionId: args.sectionId, label: item.label ?? "", ratingOptions: item.ratingOptions, ratingCustom: item.ratingCustom, tabs: (item.tabs ?? {}) as SummaryCheckItem["tabs"] },
      result,
      resolveItemLevels(state.ratingLevels, item),
      defectCategories ?? [],
    ) : null;
    const customDefects = (((result?.customComments as { defects?: CustomDefect[] } | undefined)?.defects) ?? []);
    const draftKey = `${activeUnitId ?? ""}:${args.sectionId}:${args.itemId}`;
    return (
      <SyncedDraft key={draftKey} draftKey={draftKey} draftsRef={defectDraftsRef} listenersRef={defectDraftListenersRef}>
        {(syncedDraft, onSyncedDraftChange) => (
      <SpeedModeInlineArea
        itemId={args.itemId}
        kind={args.kind}
        formOpen={args.formOpen}
        showSkip={args.showSkip}
        customDefects={customDefects}
        defectCategories={defectCategories}
        defectDraft={syncedDraft}
        onDefectDraftChange={onSyncedDraftChange}
        onAddCustomDefect={(input) => {
          // Forwarded and spread WHOLE — never destructured (same rule as
          // the ordinary editor's defect form: a dropped field is a lost `trade`).
          const d = makeCustomDefect(input);
          if (d) {
            findings.addCustomDefect(args.sectionId, args.itemId, { ...d, comment: d.comment ?? "" });
            // Submitted: the stored draft has done its job. The form's
            // reset also reports null, which deletes the same key.
            onSyncedDraftChange(null);
          }
        }}
        onToggleCustomDefect={(customId, included) => findings.toggleCustomDefect(args.sectionId, args.itemId, customId, included)}
        onAddDefectPhoto={(target) => onAddDefectPhoto?.(args.itemId, target)}
        onAddDefectPhotoCamera={(target) => onAddDefectPhotoCamera?.(args.itemId, target)}
        onReuseDefectPhoto={(target) => onReuseDefectPhoto?.(args.itemId, target)}
        photoUploading={photoUpload.busy}
        notes={typeof result?.notes === "string" ? (result.notes as string) : ""}
        onNotesChange={(notes) => findings.setNotes(args.sectionId, args.itemId, notes)}
        onNotesCommit={(notes) => findings.commitNotes(args.sectionId, args.itemId, notes)}
        notesCommitScope={draftKey}
        hasDefectComment={summary?.hasAnyDefect === true}
        leavePrompt={leavePrompt?.itemId === args.itemId}
        onKeepDefectComment={dismissLeavePrompt}
        onExcludeDefectComment={excludeLeaveDefects}
        onContinue={args.onContinue}
        onSkip={args.onSkip}
        onIgnore={args.onIgnore}
        onExpandForm={args.onExpandForm}
      />
        )}
      </SyncedDraft>
    );
  };

  // What renders under an inline-rated row: its pause area while one is
  // open, otherwise the leave-defect prompt when the rating just left
  // Defect with a driving comment behind it.
  const inlineRatingExtra = (sectionId: string, itemId: string) => {
    if (inlinePause?.itemId === itemId && inlinePause.sectionId === sectionId) {
      return (
        <div className="mt-2">
          {buildPauseArea({
            itemId, sectionId, kind: inlinePause.kind, formOpen: inlinePause.formOpen,
            showSkip: false, onContinue: inlineContinue, onSkip: inlineContinue,
            onIgnore: inlineIgnore, onExpandForm: inlineExpandForm,
          })}
        </div>
      );
    }
    if (leavePrompt?.itemId === itemId && leavePrompt.sectionId === sectionId) {
      return (
        <LeaveDefectPrompt
          testId="inline-leave-prompt"
          className="mt-2"
          touch
          onKeep={dismissLeavePrompt}
          onExclude={excludeLeaveDefects}
        />
      );
    }
    return null;
  };

  // The inline Undo toast, held above the layouts like Speed Mode's, so a
  // rotation across a breakpoint does not lose the chance to undo.
  const inlineUndoEl = (
    <SpeedModeUndoToast pending={inlineUndo} onDismiss={() => setInlineUndo(null)} />
  );

  return { handleInlineRating, inlineRatingExtra, inlineUndoEl, buildPauseArea };
}
