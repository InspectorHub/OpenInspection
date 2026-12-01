/*
 * Item writes and Speed mode: the item-attribute handler, the save-indicator
 * effect, the single rating write path with auto-advance, and the Speed
 * mode queue, rating, undo and overlay element.
 */
import { useCallback, useMemo, useEffect, useState } from "react";
import type { FieldDataSource } from "../data-source";
import { findRatingLevel, ratingAdvanceDecision, resolveItemLevels, isMonitorLevel } from "../shared/rating-levels";
import { hasIncludedDefectComment, includedDefectRefs, type SummaryCheckItem } from "../shared/summary-check";
import { useInspectionState } from "../hooks/useInspection";
import { useFindings } from "../hooks/useFindings";
import { useInspectionPrefs } from "../hooks/useInspectionPrefs";
import { usePhotoBatchUpload } from "../hooks/usePhotoBatchUpload";
import { useSpeedRating } from "../hooks/useSpeedRating";
import { SpeedMode } from "../components/editor/SpeedMode";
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
}) {
  const {
    state, findings, inspectionPrefs, prefsLoaded, notify, writeDoc, activeUnitId, dataSource,
    isMobile, readOnly, photoUpload,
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
  // Rating-model scheme v11.6, §3 — the leave-defect prompt: rated
  // Defect, now rated something else, with an included defect comment.
  const [leavePrompt, setLeavePrompt] = useState<{ itemId: string; sectionId: string } | null>(null);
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
  result,
  );
  for (const ref of refs) {
  if (ref.kind === "canned") findings.toggleCannedComment(leavePrompt.sectionId, leavePrompt.itemId, "defects", ref.id, false);
  else findings.toggleCustomDefect(leavePrompt.sectionId, leavePrompt.itemId, ref.id, false);
  }
  setLeavePrompt(null);
  }, [leavePrompt, state.findItemById, state.getResult, findings]);
  const dismissLeavePrompt = useCallback(() => setLeavePrompt(null), []);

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
  const prevLevel = findRatingLevel(itemLevels, prevRating);
  const level = findRatingLevel(itemLevels, rating);
  commitRating(sectionId, itemId, rating);
  setLastRatingSource(source);
  // Rating-model scheme v11.6, §3 — leave-defect prompt: Defect →
  // non-defect with an included defect comment. Repeats on every such
  // transition; rating back to Defect clears it.
  if (prevLevel?.isDefect === true && level?.isDefect !== true) {
  if (hasIncludedDefectComment(
  { id: itemId, sectionId, label: state.activeItem?.label ?? "", tabs: (state.activeItem?.tabs ?? {}) as SummaryCheckItem["tabs"] },
  prevResult,
  )) {
  setLeavePrompt({ itemId, sectionId });
  }
  } else if (level?.isDefect === true) {
  setLeavePrompt(null);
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
  [state.activeItemId, state.currentSection, state.activeItem, state.getResult, commitRating, state.advanceToNextUnrated, state.ratingLevels, prefsLoaded, inspectionPrefs.autoAdvance, inspectionPrefs.autoAdvanceDelayMs, notify],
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
  const { speedRate, undoSpeedRating, finishedItem, pendingUndo, setPendingUndo } = useSpeedRating({
  state, commitRating, doc: writeDoc, activeUnitId,
  onUndoUnavailable: () => dataSource.notify(m.editor_speedmode_undo_unavailable(), "error"),
  });

  /* ---------------------------------------------------------------- */
  /* Speed mode derived data */
  /* ---------------------------------------------------------------- */

  const speedItem = useMemo(() => {
  if (!state.speedMode) return null;
  const idx = state.speedQueue[state.speedCurrent];
  return idx != null ? state.speedItemsRef.current[idx] || null : null;
  }, [state.speedMode, state.speedQueue, state.speedCurrent]);

  // Shared next/prev cursor moves for the SpeedMode overlay (clamped to the queue).
  const speedNext = useCallback(() => {
  if (state.speedCurrent < state.speedQueue.length - 1) {
  state.setSpeedCurrent(state.speedCurrent + 1);
  }
  }, [state.speedCurrent, state.speedQueue.length, state.setSpeedCurrent]);

  const speedPrev = useCallback(() => {
  if (state.speedCurrent > 0) {
  state.setSpeedCurrent(state.speedCurrent - 1);
  }
  }, [state.speedCurrent, state.setSpeedCurrent]);

  /* Speed mode, mounted once by whichever tree renders. State and handlers live here, above the layout, so a
  * rotation keeps the item, the queue position and the toast. A rating tap does not also call onNext: speedRate
  * has already taken the rated item out of the queue, so the cursor points at the next one. */
  const shownSpeedItem = speedItem ?? finishedItem;
  const speedModeEl = state.speedMode && shownSpeedItem ? (
  <SpeedMode
  item={{
  id: shownSpeedItem.id,
  label: shownSpeedItem.label,
  type: "rich",
  }}
  sectionTitle={shownSpeedItem.sectionName}
  result={state.getResult(shownSpeedItem.id)}
  finished={!speedItem}
  pendingUndo={pendingUndo}
  onPendingUndoChange={setPendingUndo}
  onRating={(rating) => {
  const levelIdx = state.ratingLevels.findIndex(
  (l) => l.id === rating,
  );
  if (levelIdx >= 0) speedRate(levelIdx);
  }}
  onPrev={speedPrev}
  onNext={speedNext}
  onExit={() => state.setSpeedMode(false)}
  currentIndex={state.speedCurrent}
  totalCount={state.speedQueue.length}
  onNextItem={speedNext}
  onPrevItem={speedPrev}
  onJumpTo={(sectionId, itemId) => {
  state.selectSectionById(sectionId);
  state.setActiveItemId(itemId);
  state.setSpeedMode(false);
  }}
  advanceOnRate={false}
  onUndoRating={undoSpeedRating}
  touch={isMobile}
  ratingLevels={state.ratingLevels}
  sections={state.sections as Array<{ id: string; title?: string; name?: string; items?: Array<{ id: string; label?: string; name?: string }> }>}
  />
  ) : null;
  return {
    commitRating, handleRating, handleItemAttribute, speedUnrated, toggleSpeedMode, openSpeedMode,
    speedRate, speedModeEl, lastRatingSource, leavePrompt, excludeLeaveDefects, dismissLeavePrompt,
  };
}
