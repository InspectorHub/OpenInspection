/*
 * The overlay layer: finish actions, the shared overlays (publish /
 * sign / version history / units / tags / snippets / photo studio),
 * the mobile drawers, the read-only close effect and the keyboard HUD.
 * Rendered above the layout switch in FieldEditorInner so the overlays
 * stay mounted when the layout flips (phone <-> tablet <-> desktop).
 */
import { useEffect } from "react";
import { KeyboardHud } from "../components/editor/KeyboardHud";
import { PublishGateModal } from "../components/editor/PublishGateModal";
import { PublishModal } from "../components/editor/PublishModal";
import { SignModal } from "../components/editor/SignModal";
import { SharedOverlays } from "./SharedOverlays";
import { SpeedEntryButton } from "../components/editor/SpeedEntryButton";
import { MobileFinishDrawer } from "../components/editor/MobileFinishDrawer";
import { MobileBottomDrawer } from "../components/MobileBottomDrawer";
import type { PublishBlockingDefect } from "../shared/types";
import { m } from "../i18n";
import type { EditorPage } from "./FieldEditor.page";

export function EditorOverlays({ page }: { page: EditorPage }) {
  const {
    state, publishFlow, data, autoSign, handleAutoSignToggle, signModalOpen, inspectorSignature,
    setSignModalOpen, showPublishGate, publishReadiness, readinessUnavailable, setShowPublishGate, caps, structure,
    coverWrites, comments, statutoryInstance, statutoryGroups, writeDoc, isMobile,
    streamCustomerSubdomain, dataSource, handleBurstCommit, photoStudioOpen, photoStudioUrl,
    photoStudioKey, photoStudioIndex, photoStudioTotal, photoStudioItem, setPhotoStudioOpen, viewer,
    setViewer, itemGalleryPhotos, onViewerAction, posterTarget, setPosterTarget, photoCropTarget,
    setPhotoCropTarget, recropWarn, setRecropWarn, galleryCropSource, setGalleryCropSource,
    sessionCoverCrop, setSessionCoverCrop, performPhotoCropSave, performPhotoAnnotationSave,
    getItemPhotos, addingToGroup, setAddingToGroup, versionHistoryOpen, setVersionHistoryOpen,
    discardedCopy, serverComments, onInsert, tagPickerOpen, setTagPickerOpen, PRESET_TAGS,
    toggleTag, showUnitsSurface, unitsManagerOpen, setUnitsManagerOpen, units, unitInspectionMode,
    costItemsOpen, setCostItemsOpen, slots, setMobileDrawer, sectionRailEl, isPhone,
    scopeSwitcherEl, speedUnrated, openSpeedFromDrawer, itemListEl, sideRailEl, handlePublishClick,
    readOnly, previewReportUrl, openPreview, fieldSession, setAddMediaChooser,
    setVideoCaptureTarget, photoInputsEl, addMediaOverlaysEl, speedModeEl, finishDialog,
    unsavedGuardEl, mobileDrawer, handleFinishFieldwork, openSpeedMode, notify, libraryInputRef, inlineUndoEl,
  } = page;
  /* ---------------------------------------------------------------- */
  /* Render */
  /* ---------------------------------------------------------------- */

  /**
   * The four dialogs that END a job: report settings, sign, the publish
   * readiness gate, and publish itself.
   *
   * Held in a fragment rendered by BOTH the mobile and the desktop tree. They
   * used to live only in the desktop one, below the `isMobile` early return —
   * so on a phone there was no Publish, no Sign, and no way to reach them: the
   * mobile app bar's own "More actions" button was a comment reading
   * `future: open more menu`. An inspector could complete the entire
   * walkthrough on the device they carry and then not finish it.
   */
  const finishActionsEl = (
  <>
  {/* Publish confirmation modal */}
  <PublishModal
  open={state.showPublishModal}
  inspectionId={String(state.inspection.id)}
  progress={{ rated: state.progress.rated, total: state.progress.total, pct: state.progress.pct }}
  status={state.inspection.status as string}
  publishError={publishFlow.publishError} isSubmitting={publishFlow.publishing}
  readinessUnavailable={readinessUnavailable}
  onViewWaitingUploads={slots.viewWaitingUploads}
  isAmendment={data.nextPublishIsAmendment}
  noticeChoice={data.reopenedForEditing === true} unchangedSinceVersion={publishFlow.unchangedSinceVersion}
  // A named (non-primary) report has no report-view or send channel of its
  // own yet: both would open or email the primary deliverable, so the
  // receipt offers neither until they can carry the report id.
  reportViewHref={data.reportId ? null : previewReportUrl}
  publishedReportUrl={data.reportId ? null : publishFlow.publishedReportUrl}
  // A publish that just succeeded was made by someone the server let publish
  // this inspection, which is the same standing Send report asks for; the
  // inspection page re-checks before opening its send dialog.
  canSendReport={!data.reportId}
  coolingUnlockAtMs={data.outboundCoolingWindow?.unlockAtMs ?? null}
  onClose={() => { publishFlow.clearPublishError(); state.setShowPublishModal(false); }}
  onPublish={(markComplete, extras) => { void publishFlow.publish(markComplete, extras, autoSign); }}
  autoSign={autoSign}
  onAutoSignToggle={handleAutoSignToggle}
  courtesyTranslationEnabled={data.courtesyTranslationEnabled ?? false}
  courtesyTranslationLocale={data.courtesyTranslationLocale ?? "es-419"}
  clientPrefersTranslation={data.clientLocale === (data.courtesyTranslationLocale ?? "es-419")}
  />
  {/* Inspector sign modal */}
  <SignModal
  open={signModalOpen}
  onSubmit={inspectorSignature.submit}
  onCancel={() => setSignModalOpen(false)}
  failed={inspectorSignature.failed}
  />
  {/* Publish gate modal */}
  <PublishGateModal
   open={showPublishGate}
   readiness={publishReadiness}
   onClose={() => setShowPublishGate(false)}
   onProceed={() => {
    // IA-7 warning mode — user acknowledged the soft gaps.
    publishFlow.clearPublishError();
    setShowPublishGate(false);
    state.setShowPublishModal(true);
   }}
   onJump={(b: PublishBlockingDefect) => {
    state.selectSectionById(b.sectionId);
    state.setActiveItemId(b.itemId);
    // The defect's fields live in the item's Defects tab — open it, or the
    // row the focus query looks for never renders (the tab defaults to
    // Information). Same as the hub deep link (#496).
    page.itemUi(b.itemId).patch({ activeTab: "defects" });
    setShowPublishGate(false);
    setTimeout(() => {
     const sel = b.missing[0] === 'trade' ? 'select' : 'input[type="text"]';
     const el = document.querySelector<HTMLElement>(`[data-defect-id="${b.cannedId}"] ${sel}`);
     if (el) el.focus();
    }, 100);
   }}
   // Rating-model scheme v11.6, §4 — the summary-check section. NC is the
   // loader's statutory determination (statutoryDetails/statutoryCoverage
   // present); the jump lands on the item card, where the inline Defect
   // prompt is waiting — no defect-field focus, the prompt is the fix.
   summaryNc={data.statutoryDetails != null || data.statutoryCoverage != null}
   onJumpToSummaryItem={(row) => {
    state.selectSectionById(row.sectionId);
    state.setActiveItemId(row.itemId);
    setShowPublishGate(false);
   }}
   summarySectionTitle={(sectionId) => state.sections.find((s) => s.id === sectionId)?.title ?? ""}
  />
  </>
  );

  /* Every overlay that is not a finish dialog, mounted once by each tree below. */
  const sharedOverlaysEl = (
  <SharedOverlays
  state={state}
  caps={caps}
  structure={structure}
  coverWrites={coverWrites}
  comments={comments}
  statutoryInstance={statutoryInstance}
  statutoryGroups={statutoryGroups}
  collabDoc={writeDoc}
  inspectionId={String(state.inspection.id)}
  reportId={data.reportId}
  phone={isMobile}
  streamCustomerSubdomain={streamCustomerSubdomain}
  onReload={() => dataSource.reload()}
  handleBurstCommit={handleBurstCommit}
  onBurstCameraError={() => {
    // #494 — a denied camera in BurstCamera: say so, close the overlay,
    // and fall back to the library picker instead of a silent close.
    state.setBurstCameraOpen(false);
    state.setBurstCameraItemId(null);
    notify(m.editor_camera_unavailable(), "error", { durationMs: 8000 });
    libraryInputRef.current?.click();
  }}
  studio={{ open: photoStudioOpen, url: photoStudioUrl, key: photoStudioKey, index: photoStudioIndex, total: photoStudioTotal, item: photoStudioItem, setOpen: setPhotoStudioOpen }}
  photoOps={{ viewer, setViewer, itemGalleryPhotos, onViewerAction, posterTarget, setPosterTarget, photoCropTarget, setPhotoCropTarget, recropWarn, setRecropWarn, galleryCropSource, setGalleryCropSource, sessionCoverCrop, setSessionCoverCrop, performPhotoCropSave, performPhotoAnnotationSave, getItemPhotos }}
  addingToGroup={addingToGroup}
  setAddingToGroup={setAddingToGroup}
  versionHistoryOpen={versionHistoryOpen}
  setVersionHistoryOpen={setVersionHistoryOpen}
  discardedNotice={discardedCopy.notice}
  onDismissDiscardedNotice={discardedCopy.dismiss}
  serverComments={serverComments}
  onInsert={onInsert}
  tagPickerOpen={tagPickerOpen}
  setTagPickerOpen={setTagPickerOpen}
  presetTags={PRESET_TAGS}
  toggleTag={toggleTag}
  showUnitsSurface={showUnitsSurface}
  unitsManagerOpen={unitsManagerOpen}
  setUnitsManagerOpen={setUnitsManagerOpen}
  units={units}
  unitInspectionMode={unitInspectionMode}
  costItemsOpen={costItemsOpen}
  setCostItemsOpen={setCostItemsOpen}
  />
  );

  const { pdf } = slots;

  // The bottom drawers of the touch layouts. The phone also has the Items drawer (the tablet shows the list in a pane).
  const mobileDrawersEl = (
  <>
  <MobileBottomDrawer open={mobileDrawer === 'sections'} onClose={() => setMobileDrawer(null)} title={m.editor_route_drawer_sections()}>
  {sectionRailEl}
  </MobileBottomDrawer>
  {isPhone && (
  <MobileBottomDrawer open={mobileDrawer === 'items'} onClose={() => setMobileDrawer(null)} title={m.editor_route_drawer_items()}>
  {scopeSwitcherEl && <div className="px-2 pt-2">{scopeSwitcherEl}</div>}
  {speedUnrated > 0 && <div className="px-2 pt-2"><SpeedEntryButton unrated={speedUnrated} onOpen={openSpeedFromDrawer} className="w-full" /></div>}
  {itemListEl}
  {/* The inline Undo toast lives inside the open drawer: the sheet traps
      focus and paints over the floating toast (both z-50, drawer later),
      so a rating made here would otherwise hide its own Undo. */}
  {inlineUndoEl}
  </MobileBottomDrawer>
  )}
  <MobileBottomDrawer open={mobileDrawer === 'preview'} onClose={() => setMobileDrawer(null)} title={m.editor_route_drawer_preview()}>
  {sideRailEl}
  </MobileBottomDrawer>
  <MobileFinishDrawer
  open={mobileDrawer === 'actions'}
  onClose={() => setMobileDrawer(null)}
  onPublish={() => void handlePublishClick()}
  onSign={() => setSignModalOpen(true)}
  onFinishFieldwork={!readOnly && (state.inspection.status as string) !== "completed" ? handleFinishFieldwork : null}
  finishingFieldwork={publishFlow.finishing}
  onPreviewReport={
   previewReportUrl && openPreview
   ? () => openPreview(previewReportUrl)
   : null
  }
  onPreviewPdf={pdf ? () => pdf.run(String(state.inspection.id)) : null}
  pdfLabel={pdf ? pdf.actionLabel(m.editor_header_preview_pdf_short()) : undefined}
  pdfBusy={pdf?.busy ?? false}
  pdfError={pdf?.error ?? null}
  onSaveAsNewTemplate={readOnly ? null : () => structure.openSaveTemplate("new")}
  onUpdateSourceTemplate={structure.canSaveBack && !readOnly ? () => structure.openSaveTemplate("back") : null}
  onOpenTheme={caps.themeControl ? () => setMobileDrawer('theme') : null}
  onSpeedMode={speedUnrated > 0 ? openSpeedMode : null}
  onBurstCamera={caps.cameraCapture && state.activeItemId && !readOnly ? () => { state.setBurstCameraItemId(state.activeItemId || null); state.setBurstCameraOpen(true); } : null}
  onOpenVersionHistory={fieldSession.collabEditing && caps.versionHistory && !readOnly ? () => setVersionHistoryOpen(true) : null}
  onOpenUnits={showUnitsSurface && !readOnly ? () => setUnitsManagerOpen(true) : null}
  onOpenCostItems={showUnitsSurface && caps.costItems && !readOnly ? () => setCostItemsOpen(true) : null}
  />
  {/* Theme — narrow-screen home for the theme control the xl+ header shows
      inline, so the auto/light/dark/field preference is reachable on tablet
      and phone too. */}
  <MobileBottomDrawer open={mobileDrawer === 'theme'} onClose={() => setMobileDrawer(null)} title={m.nav_theme_label()}>
  <div className="p-4 [&_button]:min-h-11 [&_button]:min-w-11 [&_button]:touch-manipulation">
   {slots.renderThemeControl?.({})}
  </div>
  </MobileBottomDrawer>
  </>
  );

  // Read-only starting while a dialog that writes is open (publish, sign, version history, the cameras) closes it.
  useEffect(() => {
   if (!readOnly) return;
   state.setShowPublishModal(false); setShowPublishGate(false); setSignModalOpen(false);
   setVersionHistoryOpen(false); state.setBurstCameraOpen(false); setAddMediaChooser(null); setVideoCaptureTarget(null);
   // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when read-only turns on; the setters are stable
  }, [readOnly]);
  return (
  <>
  {photoInputsEl}
  {addMediaOverlaysEl}
  {sharedOverlaysEl}
  {speedModeEl}
  {/* The Items drawer carries its own Undo inside its sheet — but only
      on the phone layout that mounts it. A rotation to tablet leaves
      mobileDrawer 'items' with no drawer, and the standalone toast must
      come back rather than leave tablet ratings without Undo. */}
  {isPhone && mobileDrawer === 'items' ? null : inlineUndoEl}
  {!isPhone && state.showCheatsheet && <KeyboardHud onClose={() => state.setShowCheatsheet(false)} />}
  {isMobile && mobileDrawersEl}
  {finishActionsEl}{finishDialog}
  {unsavedGuardEl}
  </>
  );
}
