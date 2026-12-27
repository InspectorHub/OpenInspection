/*
 * Item writes and Speed mode: the item-attribute handler, the save-indicator
 * effect, the single rating write path with auto-advance, and the Speed
 * mode queue, rating, undo and overlay element.
 */
import { useCallback, useMemo, useEffect, useState } from "react";
import type { FieldDataSource } from "../data-source";
import { findRatingLevel, ratingAdvanceDecision, ratingPauseKind, resolveItemLevels, isMonitorLevel, hasRatingCustom } from "../shared/rating-levels";
import { ratingUndoMessage } from "../components/editor-shared/rating-undo";
import { assessItemSummary, hasIncludedDrivingDefectComment, includedDefectRefs, type SummaryCheckCategory, type SummaryCheckItem } from "../shared/summary-check";
import { makeCustomDefect, type CustomDefect } from "../shared/custom-defects";
import { useInspectionState } from "../hooks/useInspection";
import { useFindings } from "../hooks/useFindings";
import { useInspectionPrefs } from "../hooks/useInspectionPrefs";
import { usePhotoBatchUpload } from "../hooks/usePhotoBatchUpload";
import { useSpeedRating } from "../hooks/useSpeedRating";
import { SpeedMode, type SpeedUndo } from "../components/editor/SpeedMode";
import { SpeedModeInlineArea } from "../components/editor/SpeedModeInlineArea";
import { SpeedModeUndoToast } from "../components/editor/SpeedModeUndoToast";
import { LeaveDefectPrompt } from "../components/editor/LeaveDefectPrompt";
import { SummaryCountBar } from "../components/editor/SummaryCountBar";
import { countUnratedItems } from "./speed-queue";
import { m } from "../i18n";
import type * as Y from "yjs";

export function useEditorInteraction(ctx: {
  state: ReturnType<typeof useInspectionState>;
  findings: ReturnType<typeof useFindings>;
  inspectionPrefs: ReturnType<typeof useInspectionPrefs>["prefs"];
  prefsLoaded: boolean;
  notify: FieldDataSource["notify"];
  writeDoc: Y.Doc | null;
  activeUnitId: string | null;
  dataSource: FieldDataSource;
  isMobile: boolean;
  readOnly: boolean;
  photoUpload: ReturnType<typeof usePhotoBatchUpload>;
  defectCategories?: SummaryCheckCategory[];
  /** Start a photo capture/pick pinned to one of the item's defects. */
  onAddDefectPhoto?: (itemId: string, target: { kind: "canned" | "custom"; id: string }) => void; onAddDefectPhotoCamera?: (itemId: string, target: { kind: "canned" | "custom"; id: string }) => void; onReuseDefectPhoto?: (itemId: string, target: { kind: "canned" | "custom"; id: string }) => void;
}) {
  const {
    state, findings, inspectionPrefs, prefsLoaded, notify, writeDoc, activeUnitId, dataSource,
    isMobile, readOnly, photoUpload, defectCategories, onAddDefectPhoto, onAddDefectPhotoCamera, onReuseDefectPhoto,
  } = ctx;
  /* ---------------------------------------------------------------- */
  /* Item attribute handler */
  /* ---------------------------------------------------------------- */

  // Through `findings`, exactly like a rating or a note. This used to submit a
  // `set-item-attribute` fetcher intent — an intent NO action ever handled, left
  // behind when Phase 5 retired the fetcher write path and made the collab doc
  // the only road. Every answer fell through the action's final `return { ok }`,
  // and a write that reached D1 by any other route was erased by the doc's next
  // flush. Measured 2026-08-30 on the FL Citizens roof pack.
  const handleItemAttribute = useCallback((itemId: string, attributeId: string, value: string | number | boolean | string[] | null) => {
   const sectionId = state.sectionIdForItem(itemId);
   if (sectionId) findings.setItemAttribute(sectionId, itemId, attributeId, value);
  }, [findings, state.sectionIdForItem]);

  /* ---------------------------------------------------------------- */
  /* Track fetcher state for save indicator */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
  // B-17: "the upload went idle" is NOT "saved" — check the batch's ok flag.
  // A failed write keeps dirty=true so the unsaved-changes blocker still arms.
  // FE-2: the photo upload participates too — otherwise a photo upload leaves
  // dirty=true forever and the beforeunload blocker traps the inspector.
  const submitting = photoUpload.busy;
  const failed = photoUpload.failedSinceIdle;
  if (submitting) {
  state.setSaveStatus("saving");
  } else if (state.saveStatus === "saving") {
  if (failed) {
  state.setSaveStatus("error");
  notify(m.editor_route_save_failed(), "error", { durationMs: 8000 });
  } else {
  state.setSaveStatus("saved");
  state.setDirty(false);
  const timer = setTimeout(() => state.setSaveStatus("idle"), 2000);
  return () => clearTimeout(timer);
  }
  }
  }, [photoUpload.busy]);

  /* ---------------------------------------------------------------- */
  /* Rating handler with auto-advance */
  /* ---------------------------------------------------------------- */

  // Rating-model scheme v11.6, §3 — how the current rating was entered,
  // so ItemEditor knows whether to open the defect form (keyboard) or
  // only expand the defects tab (pointer). Set by handleRating, read by
  // the item editor's rating-change effect.
  const [lastRatingSource, setLastRatingSource] = useState<'pointer' | 'keyboard' | null>(null);
  // Rating-model scheme v11.6, §3 — the leave-defect prompt. The target rating travels with it: pre-sync, the stored rating is still the old one when [Exclude] is chosen.
  const [leavePrompt, setLeavePrompt] = useState<{ itemId: string; sectionId: string; targetRating: string } | null>(null);
  // Leaving the item dismisses the prompt as "keep" (the comment is the
  // inspector's own words; the default never deletes it).
  useEffect(() => { setLeavePrompt(null); }, [state.activeItemId]);

  /** Rating-model scheme v11.6, §3 — leave-defect prompt [Exclude from summary]:
   *  switch every included defect comment on this item off. */
  const excludeLeaveDefects = useCallback(() => {
  if (!leavePrompt) return;
  const item = state.findItemById(leavePrompt.itemId);
  const result = state.getResult(leavePrompt.itemId, leavePrompt.sectionId);
  const refs = includedDefectRefs(
  { id: leavePrompt.itemId, sectionId: leavePrompt.sectionId, label: "", tabs: (item?.tabs ?? {}) as SummaryCheckItem["tabs"] },
  result, resolveItemLevels(state.ratingLevels, item ?? {}), leavePrompt.targetRating,
  );
  for (const ref of refs) {
  if (ref.kind === "canned") findings.toggleCannedComment(leavePrompt.sectionId, leavePrompt.itemId, "defects", ref.id, false);
  else findings.toggleCustomDefect(leavePrompt.sectionId, leavePrompt.itemId, ref.id, false);
  }
  setLeavePrompt(null);
  }, [leavePrompt, state.findItemById, state.getResult, state.ratingLevels, findings]);
  const dismissLeavePrompt = useCallback(() => setLeavePrompt(null), []);

  /**
  * Rating-model scheme v11.6, §3 — leave-defect prompt, shared by the
  * ordinary editor and Speed Mode: rated Defect, now rated something else,
  * with an included defect comment whose category drives the summary.
  * Repeats on every such transition; rating back to Defect clears it.
  * Read BEFORE the rating is written: the comment state is unchanged by
  * the rating itself. A non-driving comment triggers no prompt: it never
  * reaches the summary, so the prompt's "will still go into the report
  * summary" would be false and [Exclude from summary] meaningless.
  */
  const checkLeaveDefect = useCallback((itemId: string, sectionId: string, prevRating: string | null, newRating: string): boolean => {
  const item = state.findItemById(itemId);
  const itemLevels = resolveItemLevels(state.ratingLevels, item ?? {});
  const prevLevel = findRatingLevel(itemLevels, prevRating);
  const level = findRatingLevel(itemLevels, newRating);
  if (prevLevel?.isDefect !== true || level?.isDefect === true) return false;
  const prevResult = state.getResult(itemId, sectionId);
  // Inclusion is judged at the rating being moved TO (a when-satisfactory default joins then).
  return hasIncludedDrivingDefectComment(
  { id: itemId, sectionId, label: item?.label ?? "", tabs: (item?.tabs ?? {}) as SummaryCheckItem["tabs"] },
  prevResult, defectCategories ?? [], itemLevels, newRating,
  );
  }, [state.findItemById, state.ratingLevels, state.getResult, defectCategories]);

  /**
  * The ONE place a rating is written. The item editor's rating row, the 1-5 and N/A keys, clearing, Speed mode's
  * tap, its keys and its Undo, and the batch bar's Undo all end here, with the same (section, item, rating)
  * arguments, so a rating is the same entry in the results document, moves the same counters and dirties the
  * same state whichever way it was entered. What differs between entries is only what happens AFTER the write
  * (auto-advance in the item editor, queue handling in Speed mode), and that stays with the caller.
  */
  const commitRating = useCallback(
  (sectionId: string, itemId: string, rating: string | null) => findings.setRating(sectionId, itemId, rating),
  [findings],
  );

  /**
  * B-18 — two root causes lived here:
  * 1. `find(l => l.id === rating)` missed because the old hardcoded
  * buttons emitted 'DEF' while levels carry ids like 'Defect', so
  * `pausesAdvance` (Defect/Monitor stop for notes) never fired.
  * `findRatingLevel` normalises the lookup.
  * 2. Advance ran for every input source. Pointer clicks are the
  * deliberate-editing path (rate → describe → photo); only keyboard
  * rating speed-scans forward (configurable via prefs.autoAdvance).
  */
  const handleRating = useCallback(
  (rating: string, source: 'pointer' | 'keyboard' = 'pointer') => {
  if (!state.activeItemId || !state.currentSection) return;
  const sectionId = state.currentSection.id;
  const itemId = state.activeItemId;
  const prevResult = state.getResult(itemId, sectionId);
  const prevRating = typeof prevResult?.rating === "string" ? (prevResult.rating as string) : null;
  // Rating-model scheme v11.6, §2 — the old and new levels resolve
  // against THIS item's levels (a custom word's defect-ness is per-item).
  const itemLevels = resolveItemLevels(state.ratingLevels, state.activeItem ?? {});
  const level = findRatingLevel(itemLevels, rating);
  commitRating(sectionId, itemId, rating);
  setLastRatingSource(source);
  // Rating-model scheme v11.6, §3 — leave-defect prompt: Defect → non-defect with an included driving
  // defect comment. Defect clears it; a further non-defect rating refreshes the open prompt's target.
  if (level?.isDefect === true) {
  setLeavePrompt(null);
  } else if (checkLeaveDefect(itemId, sectionId, prevRating, rating)) {
  setLeavePrompt({ itemId, sectionId, targetRating: rating });
  } else {
  setLeavePrompt((prev) => prev?.itemId === itemId && prev.sectionId === sectionId ? { ...prev, targetRating: rating } : prev);
  }
  // Rating-model scheme v11.6, §3 — a Monitor rating that was told not
  // to pause advances like a plain level (the ignore survives rating
  // changes and is only voided by an explicit re-open).
  const effectiveLevel = isMonitorLevel(level) && prevResult?.monitorPauseDismissed === true
  ? { ...level, pausesAdvance: false }
  : level;
  const decision = ratingAdvanceDecision({
  source,
  level: effectiveLevel,
  // IA-130 — until the tenant's preference is actually known, do not
  // advance. Advancing moves the inspector off the item they just rated;
  // staying put is the recoverable direction (press the key again),
  // whereas a wrong auto-advance during a speed-scan silently loses their
  // place. `cloneDefault` below is left ungated on purpose: a clone is
  // user-initiated and its result is visible immediately, so a
  // wrong-scope clone announces itself in a way a stolen keystroke does not.
  mode: prefsLoaded ? inspectionPrefs.autoAdvance : 'off',
  // #493 — the tenant opted into advancing after a tap rating too.
  advanceOnPointer: prefsLoaded && inspectionPrefs.autoAdvanceTouch === true,
  // Rating-model scheme v11.6, §3 — before the collab doc syncs, a
  // rating queues invisibly and its button only checks once the flush
  // lands; advancing on the 200ms timer would move off the item before
  // the inspector can see the keypress registered (hotkeys e2e, PR #551
  // CI). `findings.ready` is false in that window; stay put instead.
  ready: findings.ready,
  });
  if (decision.focusNotes) {
  // Rating-model scheme v11.6, §3 — keyboard only, and only Monitor
  // focuses the notes field. A defect rating opens the defect form in
  // ItemEditor (its title input auto-focuses); focusing notes here
  // would steal the keyboard from the defect comment.
  if (level?.isDefect === true) return;
  const ta = document.getElementById('notes-textarea') as HTMLTextAreaElement | null;
  ta?.focus({ preventScroll: true });
  return;
  }
  if (!decision.advance) return;
  setTimeout(
  () => state.advanceToNextUnrated((newSectionTitle: string) => {
  notify(m.editor_route_entered_next_section({ section: newSectionTitle }), "info", { durationMs: 2500 });
  }),
  inspectionPrefs.autoAdvanceDelayMs,
  );
  },
  [state.activeItemId, state.currentSection, state.activeItem, state.getResult, commitRating, state.advanceToNextUnrated, state.ratingLevels, prefsLoaded, inspectionPrefs.autoAdvance, inspectionPrefs.autoAdvanceTouch, inspectionPrefs.autoAdvanceDelayMs, notify, checkLeaveDefect, findings.ready],
  );

  /* ---------------------------------------------------------------- */
  /* Speed mode helpers */
  /* ---------------------------------------------------------------- */

  // The flat list of every item in the inspection and the queue of the ones still unrated: what Speed mode walks.
  const buildSpeedQueue = useCallback(() => {
  const flatItems: typeof state.speedItemsRef.current = [];
  for (let s = 0; s < state.sections.length; s++) {
  const sec = state.sections[s];
  for (let i = 0; i < sec.items.length; i++) {
  const item = sec.items[i];
  const r = state.getResult(item.id, sec.id);
  flatItems.push({
  id: item.id,
  label: item.label || item.name || "",
  sectionName: sec.title || sec.name || "",
  sectionIdx: s,
  rating: (r?.rating as string) || null,
  // Rating-model scheme v11.6, §2 — the item's own words + override
  // marker travel with the queue entry, so the pause decision and the
  // button row resolve this item's levels, not the global standard's.
  ratingOptions: item.ratingOptions,
  ratingCustom: item.ratingCustom,
  });
  }
  }
  const queue = flatItems
  .map((it, idx) => ({ idx, rating: it.rating }))
  .filter((x) => !x.rating)
  .map((x) => x.idx);
  return { flatItems, queue };
  }, [state.sections, state.getResult]);

  // How many items Speed mode would walk: the label of its touch entry points, which are left out at zero. Only the
  // touch layouts show it, so only they count, and only as a number (the queue itself is built when Speed opens).
  const speedUnrated = useMemo(() => (isMobile && !readOnly ? countUnratedItems(state.sections, state.getResult) : 0), [isMobile, readOnly, state.sections, state.getResult, state.results]);

  const toggleSpeedMode = useCallback(() => {
  if (!state.speedMode) {
  const { flatItems, queue } = buildSpeedQueue();
  if (queue.length === 0) return;
  state.speedItemsRef.current = flatItems;
  state.setSpeedQueue(queue);
  state.setSpeedCurrent(0);
  state.setSpeedMode(true);
  } else {
  state.setSpeedMode(false);
  }
  }, [state, buildSpeedQueue]);
  // The touch entry points only OPEN Speed mode (the keyboard shortcut toggles): a press while it is already open must not close it.
  const openSpeedMode = useCallback(() => { if (!state.speedMode) toggleSpeedMode(); }, [state.speedMode, toggleSpeedMode]);

  // Rating and Undo in Speed mode (every write goes through `commitRating`); see the hook for the queue rules.
  const { speedRate, undoSpeedRating, restoreRating, finishedItem, pendingUndo, setPendingUndo, paused, speedContinue, speedSkip, speedIgnore, speedCollapseForm, speedExpandForm, clearPause } = useSpeedRating({
  state, commitRating, doc: writeDoc, activeUnitId,
  onUndoUnavailable: () => dataSource.notify(m.editor_speedmode_undo_unavailable(), "error"),
  // Rating-model scheme v11.6, §3 — [Ignore] persists per item per
  // inspection in the collab doc (same flags the ordinary editor uses).
  onIgnore: (itemId, kind) => {
  const sid = state.sectionIdForItem(itemId);
  if (sid) findings.setItemFlag(sid, itemId, kind === "defect" ? "defectPromptDismissed" : "monitorPauseDismissed", true);
  },
  });

  // Leaving a paused item without choosing is [Keep note] for the
  // leave-defect prompt (the note is the inspector's own words).
  const speedContinueExit = useCallback(() => { dismissLeavePrompt(); speedContinue(); }, [dismissLeavePrompt, speedContinue]);
  const speedSkipExit = useCallback(() => { dismissLeavePrompt(); speedSkip(); }, [dismissLeavePrompt, speedSkip]);
  const speedIgnoreExit = useCallback(() => { dismissLeavePrompt(); speedIgnore(); }, [dismissLeavePrompt, speedIgnore]);

  /* ---------------------------------------------------------------- */
  /* Mobile list rating (inline rows beside Speed Mode) */
  /* ---------------------------------------------------------------- */

  // The checklist's inline rows are a second presentation of the same
  // quick-rating flow, not a second flow: the write is `commitRating`,
  // the defect/monitor pause decision is `ratingPauseKind`, the pause
  // area is the same component Speed Mode expands, the leave-defect
  // prompt is the same state, and Undo restores through `restoreRating`
  // with the same toast wording. Only where it renders differs — under
  // the rated row, without leaving the list.
  const [inlinePause, setInlinePause] = useState<{ itemId: string; sectionId: string; kind: "defect" | "monitor"; formOpen: boolean } | null>(null);
  const [inlineUndo, setInlineUndo] = useState<SpeedUndo | null>(null);
  // Opening Speed Mode (or the report turning read-only) takes the screen:
  // an inline pause or toast left behind it would act on a list nobody is
  // looking at any more.
  useEffect(() => {
    if (state.speedMode || readOnly) {
      setInlinePause(null);
      setInlineUndo(null);
    }
  }, [state.speedMode, readOnly]);

  const handleInlineRating = useCallback((sectionId: string, itemId: string, rating: string) => {
    if (readOnly) return;
    const item = state.findItemById(itemId);
    const itemLevels = resolveItemLevels(state.ratingLevels, item ?? {});
    const level = findRatingLevel(itemLevels, rating);
    if (!level) return;
    const prevResult = state.getResult(itemId, sectionId);
    const prevRating = typeof prevResult?.rating === "string" ? (prevResult.rating as string) : null;
    // Re-tapping the stored rating is not a new rating: no write, no
    // toast, and an open pause area stays exactly as it was.
    if (prevRating === rating) return;
    // Read BEFORE the write, exactly as Speed Mode reads it.
    const triggersLeave = checkLeaveDefect(itemId, sectionId, prevRating, rating);
    commitRating(sectionId, itemId, rating);
    const ratedUnitId = activeUnitId;
    setInlineUndo({
      message: ratingUndoMessage(itemLevels, rating, prevRating),
      keep: true,
      onUndo: () => {
        if (!restoreRating(itemId, prevRating, ratedUnitId)) return;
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
  }, [readOnly, state.findItemById, state.ratingLevels, state.getResult, checkLeaveDefect, commitRating, activeUnitId, restoreRating]);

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

  /* ---------------------------------------------------------------- */
  /* Speed mode derived data */
  /* ---------------------------------------------------------------- */

  const speedItem = useMemo(() => {
  if (!state.speedMode) return null;
  if (state.speedCurrent >= state.speedQueue.length) return null;
  const idx = state.speedQueue[state.speedCurrent];
  return state.speedItemsRef.current.at(idx) ?? null;
  }, [state.speedMode, state.speedQueue, state.speedCurrent, state.speedItemsRef]);

  // Shared next/prev cursor moves for the SpeedMode overlay (clamped to the queue).
  // Leaving the item collapses the auto-expanded area (content kept).
  const speedNext = useCallback(() => {
  clearPause();
  if (state.speedCurrent < state.speedQueue.length - 1) {
  state.setSpeedCurrent(state.speedCurrent + 1);
  }
  }, [clearPause, state.speedCurrent, state.speedQueue.length, state.setSpeedCurrent]);

  const speedPrev = useCallback(() => {
  clearPause();
  if (state.speedCurrent > 0) {
  state.setSpeedCurrent(state.speedCurrent - 1);
  }
  }, [clearPause, state.speedCurrent, state.setSpeedCurrent]);

  /* Speed mode, mounted once by whichever tree renders. State and handlers live here, above the layout, so a
  * rotation keeps the item, the queue position and the toast. A rating tap does not also call onNext: speedRate
  * has already taken the rated item out of the queue, so the cursor points at the next one — unless the rating
  * pauses the queue, in which case the item stays put with its inline area. */
  const shownSpeedItem = speedItem ?? finishedItem;
  // Rating-model scheme v11.6, §2 — this item's own levels: the standard
  // levels, or the item's override words mapped through the shared resolver
  // (same pattern as ItemEditor / ReadOnlyItemView).
  const speedTemplateItem = shownSpeedItem ? state.findItemById(shownSpeedItem.id) : undefined;
  const speedItemLevels = resolveItemLevels(state.ratingLevels, speedTemplateItem ?? {});
  const speedResult = shownSpeedItem ? state.getResult(shownSpeedItem.id) : undefined;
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
    return (
      <SpeedModeInlineArea
        key={args.itemId}
        itemId={args.itemId}
        kind={args.kind}
        formOpen={args.formOpen}
        showSkip={args.showSkip}
        customDefects={customDefects}
        defectCategories={defectCategories}
        onAddCustomDefect={(input) => {
          // Forwarded and spread WHOLE — never destructured (same rule as
          // the ordinary editor's defect form: a dropped field is a lost `trade`).
          const d = makeCustomDefect(input);
          if (d) findings.addCustomDefect(args.sectionId, args.itemId, { ...d, comment: d.comment ?? "" });
        }}
        onToggleCustomDefect={(customId, included) => findings.toggleCustomDefect(args.sectionId, args.itemId, customId, included)}
        onAddDefectPhoto={(target) => onAddDefectPhoto?.(args.itemId, target)}
        onAddDefectPhotoCamera={(target) => onAddDefectPhotoCamera?.(args.itemId, target)}
        onReuseDefectPhoto={(target) => onReuseDefectPhoto?.(args.itemId, target)}
        photoUploading={photoUpload.busy}
        notes={typeof result?.notes === "string" ? (result.notes as string) : ""}
        onNotesChange={(notes) => findings.setNotes(args.sectionId, args.itemId, notes)}
        onNotesCommit={(notes) => findings.commitNotes(args.sectionId, args.itemId, notes)}
        hasDefectComment={summary?.hasAnyDefect === true}
        leavePrompt={leavePrompt?.itemId === args.itemId}
        onKeepDefectComment={dismissLeavePrompt}
        onExcludeDefectComment={excludeLeaveDefects}
        onContinue={args.onContinue}
        onSkip={args.onSkip}
        onIgnore={args.onIgnore}
        onExpandForm={args.onExpandForm}
      />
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

  const speedModeEl = state.speedMode && shownSpeedItem ? (
  <SpeedMode
  item={{
  id: shownSpeedItem.id,
  label: shownSpeedItem.label,
  type: "rich",
  }}
  sectionTitle={shownSpeedItem.sectionName}
  result={speedResult ?? {}}
  finished={!speedItem}
  pendingUndo={pendingUndo}
  onPendingUndoChange={setPendingUndo}
  onRating={(rating) => {
  const sectionId = state.sectionIdForItem(shownSpeedItem.id) ?? "";
  const prevResult = state.getResult(shownSpeedItem.id, sectionId);
  const prevRating = typeof prevResult?.rating === "string" ? (prevResult.rating as string) : null;
  const levelIdx = speedItemLevels.findIndex((l) => l.id === rating);
  if (levelIdx < 0) return;
  const newLevel = speedItemLevels[levelIdx];
  // The leave-defect prompt is read BEFORE the write; it only shows
  // while the item stays paused (Defect → Monitor). A rating that
  // advances leaves the item, which counts as [Keep note].
  const triggersLeave = checkLeaveDefect(shownSpeedItem.id, sectionId, prevRating, rating);
  const didPause = speedRate(levelIdx);
  if (newLevel.isDefect === true) setLeavePrompt(null);
  else if (triggersLeave && didPause) setLeavePrompt({ itemId: shownSpeedItem.id, sectionId, targetRating: rating });
  else setLeavePrompt((prev) => prev?.itemId === shownSpeedItem.id && prev.sectionId === sectionId ? { ...prev, targetRating: rating } : prev);
  }}
  onPrev={speedPrev}
  onNext={speedNext}
  onExit={() => { dismissLeavePrompt(); state.setSpeedMode(false); }}
  currentIndex={state.speedCurrent}
  totalCount={state.speedQueue.length}
  onNextItem={speedNext}
  onPrevItem={speedPrev}
  onJumpTo={(sectionId, itemId) => {
  clearPause();
  dismissLeavePrompt();
  state.selectSectionById(sectionId);
  state.setActiveItemId(itemId);
  state.setSpeedMode(false);
  }}
  sectionId={state.sectionIdForItem(shownSpeedItem.id) ?? ""}
  advanceOnRate={false}
  onUndoRating={undoSpeedRating}
  touch={isMobile}
  ratingLevels={speedItemLevels}
  isCustom={hasRatingCustom(speedTemplateItem ?? {})}
  paused={paused}
  onCollapseForm={speedCollapseForm}
  pauseArea={paused && paused.itemId === shownSpeedItem.id ? buildPauseArea({
  itemId: shownSpeedItem.id,
  sectionId: state.sectionIdForItem(shownSpeedItem.id) ?? "",
  kind: paused.kind,
  formOpen: paused.formOpen,
  showSkip: true,
  onContinue: speedContinueExit,
  onSkip: speedSkipExit,
  onIgnore: speedIgnoreExit,
  onExpandForm: speedExpandForm,
  }) : undefined}
  summaryBar={
  <SummaryCountBar
  state={state}
  defectCategories={defectCategories}
  alwaysVisible
  onJump={(row) => {
  // Rating-model scheme v11.6, §4 — a list row jumps to that item in
  // the ordinary editor (exit Speed Mode, select the item). Re-entering
  // Speed Mode rebuilds the queue from unrated items, which restores
  // the queue position: rated items were already removed.
  dismissLeavePrompt();
  state.setSpeedMode(false);
  state.selectSectionById(row.sectionId);
  state.setActiveItemId(row.itemId);
  }}
  />
  }
  sections={state.sections as Array<{ id: string; title?: string; name?: string; items?: Array<{ id: string; label?: string; name?: string }> }>}
  />
  ) : null;
  return {
    commitRating, handleRating, handleItemAttribute, speedUnrated, toggleSpeedMode, openSpeedMode,
    speedRate, speedModeEl, lastRatingSource, leavePrompt, excludeLeaveDefects, dismissLeavePrompt,
    handleInlineRating, inlineRatingExtra, inlineUndoEl,
    // Rating-model scheme v11.6, §3 — the keyboard needs the pause: while
    // the inline form is open, Tab walks into it and Enter is [Continue].
    speedInlineOpen: paused?.formOpen === true,
    speedContinue: speedContinueExit,
  };
}
