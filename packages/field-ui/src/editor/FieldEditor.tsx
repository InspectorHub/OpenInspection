import { useState, useCallback, useEffect, useRef } from "react";
import { useFieldDataSource, useFieldEnsureHuman, useFieldSlots } from "../context";
import type { EditorData, FieldDataSource } from "../data-source";
import { usePropertyFactsSave } from "../hooks/usePropertyFactsSave";
import { useEditorCapabilities } from "../hooks/useEditorCapabilities";
import { useHostActions } from "../hooks/useHostActions";
import { unsavedChangesAtRisk } from "../hooks/unsaved-changes-risk";
import { SaveStatusIndicator } from "../components/editor/SaveStatusIndicator";
import { WithHostStatus } from "../components/editor/HostStatus";
import { BreadcrumbDropdown } from "../components/editor/BreadcrumbDropdown";
import { m } from "../i18n";
import { ReadOnlyScope, useReadOnly } from "../read-only";
import { useScrollTopOnDetails } from "../hooks/useScrollTopOnDetails";
import { usePhonePositionUrl } from "./usePhonePositionUrl";
import { useEditorCore } from "./FieldEditor.core";
import { useEditorDerived } from "./FieldEditor.derived";
import { useEditorComments } from "./FieldEditor.comments";
import { useEditorPublish } from "./FieldEditor.publish";
import { useEditorUnits } from "./FieldEditor.units";
import { useEditorOffline } from "./FieldEditor.offline";
import { useEditorMedia } from "./FieldEditor.media";
import { useEditorInteraction } from "./FieldEditor.interaction";
import { OrphanNoticeBar } from "../components/editor/OrphanNoticeBar";
import { useEditorKeyboard } from "./FieldEditor.keyboard";
import { useEditorTags } from "./FieldEditor.tags";
import { focusJumpDefect, type EditorJump } from "./editor-jump";
import { useEditorPanels } from "./FieldEditor.panels";
import { EditorItemPane } from "./FieldEditor.item-editor";
import { EditorOverlays } from "./FieldEditor.overlays";
import { PhoneLayout, TabletLayout, DesktopLayout } from "./FieldEditor.layouts";
import type { EditorPage } from "./FieldEditor.page";
import { SessionExpiredGate } from "./SessionExpiredGate";

function FieldEditorInner({ data, pageReadOnly, liveWhenReadOnly, onServerLocked, initialJump }: { data: EditorData; pageReadOnly: boolean; liveWhenReadOnly: boolean; onServerLocked: (locked: boolean) => void; initialJump?: EditorJump | null }) {

 const dataSource = useFieldDataSource();
 const readOnly = useReadOnly();
 const slots = useFieldSlots();
 const caps = useEditorCapabilities();
 // The host's own values (tenant, video backend, collab flag, display language), read once per render.
 const fieldSession = dataSource.session();
 const displayLocale = fieldSession.locale;
 const notify = useCallback<FieldDataSource["notify"]>(
  (message, variant, opts) => dataSource.notify(message, variant, opts),
  [dataSource],
 );
 // The lifecycle writes (publish, finish fieldwork) and the commercial subtype/tier selectors go
 // through `usePublishFlow` / `useCommercialReportSave`, which sit below `state`. Each write owns its
 // own command guard, so a tier click is never swallowed by an in-flight subtype save and a publish never
 // waits behind autosave. The commercial narrative panel keeps one guard per block (PcaNarrativePanel).
 const ensureHuman = useFieldEnsureHuman();
 // Property Facts strip (PropertyInfoForm) durable save. ONE latest-wins channel
 // is lossless here — unlike subtype/tier — because onCommit hands us a
 // FULL snapshot of every field each time, so a later PATCH is a strict superset
 // of any earlier one. A commit made while another is in flight replaces any
 // older queued one and is sent when the in-flight one settles, so the server
 // sees the writes in order and the last one is the newest snapshot (the fetcher
 // this replaced cancelled the superseded submit; mirrors PsqPanel.commitResponses).
 // Rides the same "save-property-facts" command (PATCHes
 // /api/inspections/:id/property-facts). The form's onSave keeps the optimistic
 // local-state update; onCommit (this) persists.
 const savePropertyFacts = usePropertyFactsSave(String(data.inspection.id));

 /* ---------------------------------------------------------------- */
 /* Core state (useInspection) */
 /* ---------------------------------------------------------------- */

 // Commercial PCA Phase U — the active per-unit scope threaded through the
 // editor's result keying. `null` = the `_default` common scope. In `tagged`
 // mode the scope switcher is hidden, so this stays null and behavior is
 // byte-identical to before. Batch C2b wires the switcher (per_unit mode).
 const [activeUnitId, setActiveUnitId] = useState<string | null>(null);

  const {
    state, activePropertyPreset, collab, collabSynced, discardedCopy, writeDoc, photoUpload,
    findings, inspectionPrefs, prefsLoaded, patchPrefs, prefsSaveFailed, prefsSaving, presence, structure, layout, isPhone, isMobile,
    mobileDrawer, setMobileDrawer, phoneSectionId, setPhoneSectionId, itemUi, notesFlushRef, stepper,
    mediaDrain, mediaDrainStatus,
  } = useEditorCore({
  data, dataSource, displayLocale, activeUnitId, liveWhenReadOnly, pageReadOnly, readOnly, slots,
 });

 // A preference save that failed rolls the value back (see
 // useInspectionPrefs); say so, or the rating-mode switch flipping back
 // on its own reads as the editor ignoring the inspector.
 useEffect(() => {
  if (prefsSaveFailed) notify(m.editor_route_save_failed(), "error", { durationMs: 8000 });
 }, [prefsSaveFailed, notify]);

 // #489 — the phone stack's position in the URL (inspection → section →
 // item). Reads the position back on mount; back walks up a level.
 const { phoneGoBack } = usePhonePositionUrl({
  isPhone, inspectionId: String(data.inspection.id), state, phoneSectionId, setPhoneSectionId,
 });

 useScrollTopOnDetails(state.activeView);

 // #496 — a deep link from the hub's publish gate: open at the defect's
 // section/item and focus its missing field, the same landing the editor's
 // own gate modal gives. Once only: the guard survives re-renders and
 // revalidations, so the inspector is never yanked back after fixing the
 // item and moving on. Unknown ids are inert (selectSectionById no-ops,
 // the focus query finds nothing).
 const jumpApplied = useRef(false);
 useEffect(() => {
  if (!initialJump || jumpApplied.current) return;
  jumpApplied.current = true;
  state.selectSectionById(initialJump.sectionId);
  state.setActiveItemId(initialJump.itemId);
  if (initialJump.defectId) {
   // The defect's fields live in the item's Defects tab — open it, or the
   // row the focus query looks for never renders (the tab defaults to
   // Information). Same for the editor's own gate-modal Jump.
   itemUi(initialJump.itemId).patch({ activeTab: "defects" });
   const { defectId, field } = initialJump;
   setTimeout(() => focusJumpDefect(defectId, field), 100);
  }
  // The jump is mount input, not live state: it applies once, on arrival.
  // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [initialJump]);

  const {
    publishReadiness, readinessUnavailable, showPublishGate, setShowPublishGate, autoSign,
    handleAutoSignToggle, signModalOpen, setSignModalOpen, inspectorSignature, versionHistoryOpen,
    setVersionHistoryOpen, publishFlow, handlePublishClick, handleFinishFieldwork, finishDialog,
    commercialSave,
  } = useEditorPublish({
  state, data, dataSource, ensureHuman, notify,
 });

  const {
    tagLibrary, catColor, pinnedTags, activeTagIds, defectStates, inspectionPhotoCount,
    locationSuggestions, missingFields, requiredDefectFields, statutoryGroups, canEditStructure,
    addingToGroup, setAddingToGroup, statutoryInstance, formProgress, revisionBannerEl,
  } = useEditorDerived({
  state, findings, publishReadiness, data, inspectionPrefs, readOnly,
 });

  const {
    comments, serverComments, setLibrarySideOpen, commentLibraryItems, openSnippets, onInsert,
  } = useEditorComments({
  state, findings,
 });

  const {
    units, unitInspectionMode, isPerUnit, unitsManagerOpen, setUnitsManagerOpen, showUnitsSurface,
    costItemsOpen, setCostItemsOpen, requestScope,
  } = useEditorUnits({
  data, state, collabSynced, activeUnitId, setActiveUnitId,
 });

  const { offlineBannerEl } = useEditorOffline({
  dataSource, state, notify,
 });

 /* ---------------------------------------------------------------- */
 /* Unsaved changes guard */
 /* ---------------------------------------------------------------- */

 // `state.dirty` alone armed this forever — see `unsavedChangesAtRisk` for why.
 // The host renders the guard itself (`renderUnsavedGuard`); the editor only says when something is at risk.
 const unsavedGuardEl = slots.renderUnsavedGuard?.({
  atRisk: unsavedChangesAtRisk({ hasLocalEdits: state.dirty, collabSynced, uploadInFlight: photoUpload.busy }),
 });

 /* ---------------------------------------------------------------- */
 /* Tag picker */
 /* ---------------------------------------------------------------- */

 const [tagPickerOpen, setTagPickerOpen] = useState(false);

  // The host's publish-state banner (published / editing again / published elsewhere), ahead of the revision banner.
  const serverLocked = collab?.locked === true;
  useEffect(() => { if (serverLocked) onServerLocked(true); }, [serverLocked, onServerLocked]);
  const topBannersEl = <>{offlineBannerEl}{slots.renderPublishBanner?.({ openPublish: () => void handlePublishClick(), locked: serverLocked })}{revisionBannerEl}<OrphanNoticeBar state={state} /></>;

 /* Plan 7 — Stream customer subdomain (from loader env). Null ⇒ fail closed:
  * video posters/players render a graceful "unavailable" state, never a
  * fabricated subdomain. */
 const streamCustomerSubdomain = fieldSession.streamCustomerSubdomain;
 /* Plan 7 — resolved video backend provider for this tenant ('r2' by default).
  * Drives VideoCapture checkbox gating and VideoPlayer branch selection. */
 const videoProvider = fieldSession.videoProvider;
 // The preview entry points need an address and a host that can open it; either missing leaves them out.
 const { openPreview, previewReportUrl } = useHostActions(String(state.inspection.id));

  const {
    libraryInputRef, cameraInputRef, openPhotoEntry, handleBurstCommit, pendingPhotoTargetRef, pendingPhotoItemRef, setReusePicker, photoStudioOpen,
    setPhotoStudioOpen, photoStudioUrl, photoStudioKey, photoStudioIndex, photoStudioTotal,
    photoStudioItem, openPhotoStudio, coverWrites, photoInputsEl, addMediaOverlaysEl, viewer,
    setViewer, photoCropTarget, setPhotoCropTarget, recropWarn, setRecropWarn, galleryCropSource,
    setGalleryCropSource, sessionCoverCrop, setSessionCoverCrop, posterTarget, setPosterTarget,
    coverKey, videoPosterUrl, pendingPhotoUrl, itemGalleryPhotos, onOpenPhoto, onReorderPhotos,
    onBulkDetachPhotos, moveTargets, onBulkMovePhotos, onViewerAction, getItemPhotos,
    performPhotoCropSave, performPhotoAnnotationSave, setAddMediaChooser, setVideoCaptureTarget,
  } = useEditorMedia({
  state, findings, dataSource, photoUpload, notify, writeDoc, reportId: data.reportId, readOnly, activeUnitId, caps,
  videoProvider, streamCustomerSubdomain,
 });

  const {
    commitRating, handleRating, handleItemAttribute, speedUnrated, toggleSpeedMode, openSpeedMode,
    speedRate, speedModeEl, lastRatingSource, leavePrompt, excludeLeaveDefects, dismissLeavePrompt,
    speedInlineOpen, speedContinue, handleInlineRating, inlineRatingExtra, inlineUndoEl,
  } = useEditorInteraction({
  state, findings, inspectionPrefs, prefsLoaded, notify, writeDoc, activeUnitId, dataSource,
  isMobile, readOnly, photoUpload, defectCategories: data.defectCategories,
  onAddDefectPhoto: (itemId, target) => {
  // Same camera/library split as the ordinary editor's defect photo
  // entry, scoped to the Speed Mode item instead of the active item.
  // #494 — on a phone the remembered source opens straight away.
  pendingPhotoTargetRef.current = target;
  pendingPhotoItemRef.current = itemId;
  if (isMobile) {
  openPhotoEntry(itemId);
  } else {
  libraryInputRef.current?.click();
  }
  },
  onAddDefectPhotoCamera: (itemId, target) => {
  pendingPhotoTargetRef.current = target;
  pendingPhotoItemRef.current = itemId;
  cameraInputRef.current?.click();
  },
  onReuseDefectPhoto: (itemId, target) => {
  if (dataSource.media.copyPhotos && writeDoc) setReusePicker({ itemId, target });
  },
 });

  const { tagChipRow, toggleTag, handleCloneLast, PRESET_TAGS } = useEditorTags({
  state, findings, tagLibrary, pinnedTags, activeTagIds, readOnly, setTagPickerOpen,
 });

 useEditorKeyboard({
  state, findings, handleRating, commitRating, toggleSpeedMode, speedRate, openSnippets, caps,
  comments, commentLibraryItems, serverComments, isMobile, readOnly, pendingPhotoTargetRef,
  setAddMediaChooser, libraryInputRef, handleCloneLast, inspectionPrefs, publishFlow,
  setTagPickerOpen, speedInlineOpen, speedContinue,
 });

  const {
    sectionRailEl, itemListEl, sideRailEl, propertyOverviewEl, emptyTemplateEl, itemFilterBarEl,
  } = useEditorPanels({
  state, data, structure, canEditStructure, statutoryGroups, readOnly, isMobile, isPhone, layout,
  activeUnitId, setMobileDrawer, setAddingToGroup, displayLocale, serverComments, comments,
  onInsert, setLibrarySideOpen, catColor, inspectionPhotoCount, getItemPhotos, coverKey,
  onOpenPhoto, videoPosterUrl, pendingPhotoUrl, onViewerAction, setGalleryCropSource,
  commercialSave, savePropertyFacts, activePropertyPreset, formProgress, setPhoneSectionId,
  inspectionPrefs, prefsLoaded, patchPrefs, prefsSaving, handleInlineRating, dismissLeavePrompt, inlineRatingExtra, openSpeedMode,
 });

 // The per-unit scope switcher (commercial, per_unit mode only: the desktop header's `perUnitControls`), for the
 // phone's Items drawer and the tablet's list pane, and the save indicator both app bars carry.
 const scopeSwitcherEl = showUnitsSurface && isPerUnit ? <BreadcrumbDropdown units={units} activeUnitId={activeUnitId} onSelect={requestScope} /> : null;
 const saveStatusEl = <WithHostStatus indicator={<SaveStatusIndicator status={state.saveStatus} held={collab?.lineageHold === true} />} renderStatus={slots.renderStatus} />;

 // Back: the overview to the items, then — on a phone — up the stack
 // (item → section → inspection, #489) and only then out through the
 // host's exit (the unsaved-changes guard runs). An open item is no
 // longer a dead end on a phone, and Android's back button does the same
 // through the history entries the URL hook pushes.
 const goBack = () => {
  notesFlushRef.current?.();
  if (state.activeView === "property") { state.setActiveView("items"); return; }
  if (phoneGoBack()) return;
  dataSource.exit();
 };
 const openSpeedFromDrawer = () => { setMobileDrawer(null); openSpeedMode(); };
 const appBarTitles = {
  sectionTitle: state.activeView === "property" ? "" : state.currentSection?.title ?? "",
  // On the phone's section level there is no open item: the bar names the
  // list, not the "select an item" placeholder the item level uses.
  itemLabel: state.activeView === "property"
   ? m.editor_shared_inspection_details()
   : isPhone && !state.activeItemId && phoneSectionId
     ? m.editor_route_drawer_items()
     : ((state.activeItem?.label || state.activeItem?.name) as string | undefined) ?? m.editor_route_select_an_item(),
 };

 const page: EditorPage = {
  PRESET_TAGS, activeUnitId, addMediaOverlaysEl, appBarTitles, addingToGroup, autoSign, caps, catColor, collab,
  collabSynced, comments, commitRating, costItemsOpen, coverKey, coverWrites, data, dataSource,
  defectStates, discardedCopy, dismissLeavePrompt, emptyTemplateEl, excludeLeaveDefects, fieldSession, findings, finishDialog,
  galleryCropSource, getItemPhotos, goBack, handleAutoSignToggle, handleBurstCommit,
  handleCloneLast, handleFinishFieldwork, handleItemAttribute, handlePublishClick, handleRating,
  inspectionPrefs, inspectorSignature, isMobile, isPerUnit, isPhone, itemFilterBarEl,
  itemGalleryPhotos, itemListEl, itemUi, lastRatingSource, leavePrompt, libraryInputRef, locationSuggestions, missingFields,
  mediaDrain, mediaDrainStatus,
  mobileDrawer, moveTargets, notesFlushRef, notify, onBulkDetachPhotos, onBulkMovePhotos, onInsert, onOpenPhoto,
  onReorderPhotos, onViewerAction, openPhotoStudio, openPreview, openSnippets, openSpeedFromDrawer, openSpeedMode,
  pendingPhotoTargetRef, pendingPhotoUrl, performPhotoAnnotationSave, performPhotoCropSave,
  phoneGoBack, phoneSectionId, setPhoneSectionId,
  photoCropTarget, photoInputsEl, photoStudioIndex, photoStudioItem, photoStudioKey,
  photoStudioOpen, photoStudioTotal, photoStudioUrl, photoUpload, posterTarget, presence,
  previewReportUrl, propertyOverviewEl, publishFlow, publishReadiness, readinessUnavailable, readOnly, recropWarn,
  requestScope, requiredDefectFields, saveStatusEl, scopeSwitcherEl, sectionRailEl, serverComments,
  sessionCoverCrop, setAddMediaChooser, setReusePicker, setAddingToGroup, setCostItemsOpen, setGalleryCropSource,
  setMobileDrawer, setPhotoCropTarget, setPhotoStudioOpen, setPosterTarget, setRecropWarn,
  inlineUndoEl,
  setSessionCoverCrop, setShowPublishGate, setSignModalOpen, setTagPickerOpen, setUnitsManagerOpen,
  setVersionHistoryOpen, setVideoCaptureTarget, setViewer, showPublishGate, showUnitsSurface,
  sideRailEl, signModalOpen, slots, speedModeEl, speedUnrated, state, statutoryGroups,
  statutoryInstance, stepper, streamCustomerSubdomain, structure, canEditStructure, tagChipRow, tagPickerOpen,
  toggleSpeedMode, toggleTag, topBannersEl, unitInspectionMode, units, unitsManagerOpen,
  unsavedGuardEl, versionHistoryOpen, videoPosterUrl, viewer, writeDoc, cameraInputRef, openPhotoEntry,
 };

 const itemEditorEl = <EditorItemPane page={page} />;

 // Everything that is not part of one layout's frame: file inputs, the capture and annotate overlays, every
 // dialog and sheet, Speed mode, the keyboard help and the drawers. It is rendered ONCE, as the first child of
 // the fragment every layout returns, so its position in the element tree never depends on the layout. A
 // rotation across a breakpoint swaps only the tree below it: a burst camera holding captured frames, a video
 // capture, an annotator mid-stroke, a modal with typed text and an open drawer all stay mounted.

 if (isPhone) {
  return (
   <>
    <EditorOverlays page={page} />
    <PhoneLayout page={page} itemEditorEl={itemEditorEl} />
   </>
  );
 }
 if (layout === "tablet") {
  return (
   <>
    <EditorOverlays page={page} />
    <TabletLayout page={page} itemEditorEl={itemEditorEl} />
   </>
  );
 }
 return (
  <>
   <EditorOverlays page={page} />
   <DesktopLayout page={page} itemEditorEl={itemEditorEl} />
  </>
 );
}

/** The inspection editor page. `readOnly` shows it for reading only: nothing in it can write, and the write controls are not offered. `initialJump` (#496) opens the editor at one section/item — the hub's publish-gate Jump — and focuses the defect's missing field. */
export function FieldEditor({ data, readOnly = false, liveWhenReadOnly = true, initialJump }: { data: EditorData; readOnly?: boolean; liveWhenReadOnly?: boolean; initialJump?: EditorJump | null }) {
 // The live document can close because the report was published from another tab or device: from then on the editor is read-only too.
 const [serverLocked, setServerLocked] = useState(false);
 // The latch describes a connection, and the page changing between read-only and editable replaces that connection.
 useEffect(() => { setServerLocked(false); }, [readOnly, data.inspection.id, data.reportId]);
 // One editor instance per report: switching reports remounts, so no
 // queued finding, discarded-copy backup or version comparison from the
 // previous report can land in the next one's document.
 return <ReadOnlyScope readOnly={readOnly || serverLocked}><FieldEditorInner key={`${data.inspection.id}:${data.reportId ?? ""}`} data={data} pageReadOnly={readOnly} liveWhenReadOnly={liveWhenReadOnly} onServerLocked={setServerLocked} initialJump={initialJump} />{!readOnly && <SessionExpiredGate />}</ReadOnlyScope>;
}
