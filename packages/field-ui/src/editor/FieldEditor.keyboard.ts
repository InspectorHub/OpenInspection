/*
 * Keyboard shortcuts: the handler map (rate, clear, N/A, navigate, Speed
 * mode, library, photo, save, publish, clone, snippets, cheatsheet,
 * sections, tag picker, fullscreen) wired to `useKeyboard`. Returns
 * nothing; the handlers live only in this map.
 */
import { useMemo } from "react";
import { useInspectionState } from "../hooks/useInspection";
import { useFindings } from "../hooks/useFindings";
import { useInspectionPrefs } from "../hooks/useInspectionPrefs";
import { useKeyboard } from "../hooks/useKeyboard";
import { useEditorCapabilities } from "../hooks/useEditorCapabilities";
import { readOnlyKeyboard } from "../read-only-guards";
import type { useEditorInteraction } from "./FieldEditor.interaction";
import type { useEditorComments } from "./FieldEditor.comments";
import type { useEditorMedia } from "./FieldEditor.media";
import type { useEditorTags } from "./FieldEditor.tags";
import type { useEditorPublish } from "./FieldEditor.publish";

export function useEditorKeyboard(ctx: {
  state: ReturnType<typeof useInspectionState>;
  findings: ReturnType<typeof useFindings>;
  handleRating: ReturnType<typeof useEditorInteraction>["handleRating"];
  commitRating: ReturnType<typeof useEditorInteraction>["commitRating"];
  toggleSpeedMode: ReturnType<typeof useEditorInteraction>["toggleSpeedMode"];
  speedRate: ReturnType<typeof useEditorInteraction>["speedRate"];
  /** Rating-model scheme v11.6, §3 — the pause's inline form is open. */
  speedInlineOpen?: boolean;
  speedContinue?: () => void;
  openSnippets: ReturnType<typeof useEditorComments>["openSnippets"];
  caps: ReturnType<typeof useEditorCapabilities>;
  comments: ReturnType<typeof useEditorComments>["comments"];
  commentLibraryItems: ReturnType<typeof useEditorComments>["commentLibraryItems"];
  serverComments: ReturnType<typeof useEditorComments>["serverComments"];
  isMobile: boolean;
  readOnly: boolean;
  pendingPhotoTargetRef: ReturnType<typeof useEditorMedia>["pendingPhotoTargetRef"];
  setAddMediaChooser: ReturnType<typeof useEditorMedia>["setAddMediaChooser"];
  libraryInputRef: ReturnType<typeof useEditorMedia>["libraryInputRef"];
  handleCloneLast: ReturnType<typeof useEditorTags>["handleCloneLast"];
  inspectionPrefs: ReturnType<typeof useInspectionPrefs>["prefs"];
  publishFlow: ReturnType<typeof useEditorPublish>["publishFlow"];
  setTagPickerOpen: (v: boolean) => void;
}) {
  const {
    state, findings, handleRating, commitRating, toggleSpeedMode, speedRate, openSnippets, caps,
    comments, commentLibraryItems, serverComments, isMobile, readOnly, pendingPhotoTargetRef,
    setAddMediaChooser, libraryInputRef, handleCloneLast, inspectionPrefs, publishFlow,
    setTagPickerOpen, speedInlineOpen, speedContinue,
  } = ctx;
  /* ---------------------------------------------------------------- */
  /* Keyboard shortcuts */
  /* ---------------------------------------------------------------- */

  const keyboardHandlers = useMemo(
  () => ({
  onRate: (level: number) => {
  if (state.activeItemId && state.currentSection && state.ratingLevels[level - 1]) {
  handleRating(state.ratingLevels[level - 1].id, 'keyboard');
  }
  },
  onClearRating: () => {
  if (state.activeItemId && state.currentSection) {
  commitRating(state.currentSection.id, state.activeItemId, null);
  }
  },
  onNARating: () => {
  if (!state.activeItemId || !state.currentSection) return;
  const naLevel = state.ratingLevels.find((l) => {
  const ab = (l.abbreviation || "").toUpperCase();
  const nm = (l.name || l.label || "").toLowerCase();
  return ab === "NA" || ab === "N/A" || nm.includes("not applicable");
  });
  if (naLevel) {
  handleRating(naLevel.id, 'keyboard');
  }
  },
  onNextItem: () => state.navigateItem(1),
  onPrevItem: () => state.navigateItem(-1),
  onToggleSpeed: toggleSpeedMode,
  speedMode: state.speedMode,
  onSpeedRate: speedRate,
  speedInlineOpen,
  onSpeedContinue: speedContinue,
  onSpeedNext: () => {
  if (state.speedCurrent < state.speedQueue.length - 1) {
  state.setSpeedCurrent(state.speedCurrent + 1);
  } else {
  state.setSpeedCurrent(0);
  }
  },
  onSpeedPrev: () => {
  if (state.speedCurrent > 0) {
  state.setSpeedCurrent(state.speedCurrent - 1);
  }
  },
  onSpeedOpenEditor: () => {
  if (!state.speedMode) return;
  const qi = state.speedQueue[state.speedCurrent];
  if (qi == null) return;
  const item = state.speedItemsRef.current[qi];
  if (!item) return;
  state.setSpeedMode(false);
  state.setActiveItemId(item.id);
  state.setCurrentSectionIdx(item.sectionIdx);
  },
  onOpenLibrary: !caps.commentsLibrary ? undefined : () => {
  if (!state.activeItemId) return;
  const r = state.getResult(state.activeItemId);
  state.setCommentLibraryFilter(
  state.severityForRatingId(r?.rating as string),
  );
  state.setCommentLibrarySearch("");
  state.setCommentLibrarySelectedIdx(0);
  state.setShowCommentLibrary(true);
  },
  onOpenSnippets: caps.commentsLibrary ? openSnippets : undefined,
  showCommentLibrary: state.showCommentLibrary,
  onLibraryDown: () => {
  state.setCommentLibrarySelectedIdx(
  Math.min(
  state.commentLibrarySelectedIdx + 1,
  Math.max(serverComments.length, commentLibraryItems.length) - 1,
  ),
  );
  },
  onLibraryUp: () => {
  state.setCommentLibrarySelectedIdx(
  Math.max(state.commentLibrarySelectedIdx - 1, 0),
  );
  },
  onLibrarySelect: () => {
  const sel = serverComments[state.commentLibrarySelectedIdx]
  ?? commentLibraryItems[state.commentLibrarySelectedIdx];
  if (sel && state.activeItemId && state.currentSection) {
  findings.insertComment(
  state.currentSection.id,
  state.activeItemId,
  sel.text,
  );
  if ('id' in sel && sel.id) comments.touchSnippet(sel.id as string);
  state.setShowCommentLibrary(false);
  }
  },
  onLibraryClose: () => state.setShowCommentLibrary(false),
  onPhoto: () => {
  if (!state.activeItemId) return;
  // An item-level add starts with no defect target: a defect picker that was cancelled leaves its target behind.
  pendingPhotoTargetRef.current = null;
  // Task 16 — desktop file pickers already offer camera-vs-library choice
  // natively, so go straight to the multi-select library input; mobile
  // still needs the explicit chooser (camera capture has no multi-select).
  if (isMobile) {
  setAddMediaChooser({ itemId: state.activeItemId });
  } else {
  libraryInputRef.current?.click();
  }
  },
  onSave: () => findings.saveNow(),
  onPublish: () => { publishFlow.clearPublishError(); state.setShowPublishModal(true); },
  onCloneLast: () => handleCloneLast(inspectionPrefs.cloneDefault),
  onSaveAsSnippet: !caps.commentsLibrary ? undefined : () => {
  if (!state.activeItemId) return;
  const r = state.getResult(state.activeItemId);
  const notes = ((r?.notes as string) || "").trim();
  if (!notes) return;
  const severity = state.severityForRatingId(r?.rating as string);
  const section = state.currentSection?.title || "";
  comments.saveSnippet(notes, severity, section, undefined, (state.activeItem?.label || state.activeItem?.name || undefined) as string | undefined);
  },
  onToggleCheatsheet: () =>
  state.setShowCheatsheet(!state.showCheatsheet),
  onGotoSection: (idx: number) => {
  if (idx >= 0 && idx < state.sections.length) {
  state.selectSection(idx);
  }
  },
  onOpenSectionPicker: () => state.openSectionPicker(),
  onOpenTagPicker: () => {
  if (!state.activeItemId) return;
  setTagPickerOpen(true);
  },
  onToggleFullscreen: () => state.setItemFullscreen(!state.itemFullscreen),
  onExitFullscreen: () => { if (state.itemFullscreen) state.setItemFullscreen(false); }, // guard: bare Escape (not fullscreen) = no-op
  }),
  [
  state,
  findings,
  handleRating,
  toggleSpeedMode,
  speedRate,
  speedInlineOpen,
  speedContinue,
  openSnippets,
  caps.commentsLibrary,
  comments,
  commentLibraryItems,
  serverComments,
  isMobile,
  ],
  );

  useKeyboard(readOnly ? readOnlyKeyboard(keyboardHandlers) : keyboardHandlers, true);
}
