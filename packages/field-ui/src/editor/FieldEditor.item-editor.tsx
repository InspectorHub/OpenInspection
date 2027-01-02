/*
 * The item editor pane: the read-only item view or the editable item
 * editor for the active item, or the empty state when nothing is selected.
 */
import { makeCustomDefect } from "../shared/custom-defects";
import { type AttachedRepairItem } from "../hooks/useFindings";
import { ItemEditor } from "../components/editor/ItemEditor";
import { ItemPaneEmptyState } from "../components/editor/ItemPaneEmptyState";
import { m } from "../i18n";
import { ReadOnlyItemView } from "../components/editor/ReadOnlyItemView";
import { notesCommitTarget } from "../hooks/notes-commit-target";
import type { EditorPage } from "./FieldEditor.page";

export function EditorItemPane({ page }: { page: EditorPage }) {
  const {
    state, readOnly, findings, coverKey, onOpenPhoto, videoPosterUrl, pendingPhotoUrl, itemUi,
    notesFlushRef, data, handleRating, pendingPhotoTargetRef, setAddMediaChooser, libraryInputRef,
    openPhotoEntry, cameraInputRef, setReusePicker, dataSource, writeDoc, isMobile, photoUpload, defectStates, locationSuggestions, missingFields, requiredDefectFields, activeUnitId,
    catColor, handleItemAttribute, handleCloneLast, inspectionPrefs, tagChipRow, caps, comments, structure, canEditStructure,
    notify, onReorderPhotos, onBulkDetachPhotos, moveTargets, onBulkMovePhotos, setMobileDrawer,
    openSnippets, lastRatingSource, leavePrompt, excludeLeaveDefects, dismissLeavePrompt,
  } = page;
  return state.activeItemId ? (
  readOnly ? <ReadOnlyItemView item={state.activeItem} sectionTitle={state.currentSection?.title} result={findings.getResult(state.activeItemId, state.currentSection?.id)} ratingLevels={state.ratingLevels} inspectionId={String(state.inspection.id)} coverKey={coverKey} onOpenPhoto={onOpenPhoto} videoPosterUrl={videoPosterUrl} pendingPhotoUrl={pendingPhotoUrl} /> :
  <ItemEditor
  uiControl={itemUi(state.activeItemId)}
  notesFlushRef={notesFlushRef}
  item={state.activeItem || undefined}
  sectionTitle={state.currentSection?.title}
  sectionId={state.currentSection?.id}
  unitId={activeUnitId}
  lastRatingSource={lastRatingSource}
  onDismissDefectPrompt={() => {
  if (state.activeItemId && state.currentSection) {
  findings.setItemFlag(state.currentSection.id, state.activeItemId, 'defectPromptDismissed', true);
  }
  }}
  onClearDefectIgnore={() => {
  if (state.activeItemId && state.currentSection) {
  findings.setItemFlag(state.currentSection.id, state.activeItemId, 'defectPromptDismissed', false);
  }
  }}
  onDismissMonitorPause={() => {
  if (state.activeItemId && state.currentSection) {
  findings.setItemFlag(state.currentSection.id, state.activeItemId, 'monitorPauseDismissed', true);
  }
  }}
  onClearMonitorIgnore={() => {
  if (state.activeItemId && state.currentSection) {
  findings.setItemFlag(state.currentSection.id, state.activeItemId, 'monitorPauseDismissed', false);
  }
  }}
  leaveDefectPrompt={leavePrompt?.itemId === state.activeItemId && leavePrompt?.sectionId === state.currentSection?.id}
  onKeepDefectComment={dismissLeavePrompt}
  onExcludeDefectComment={excludeLeaveDefects}
  /* #61 — the artifact an AI content-review row cites. */
  resultId={data.resultId}
  result={
  state.activeItemId
  ? findings.getResult(
  state.activeItemId,
  state.currentSection?.id,
  )
  : {}
  }
  ratingLevels={state.ratingLevels}
  onRating={handleRating}
  onAddPhoto={() => {
   pendingPhotoTargetRef.current = null;
   if (!state.activeItemId) { libraryInputRef.current?.click(); return; }
   // #494 — on a phone the remembered source opens straight away (no
   // chooser tap per shot); desktop keeps the chooser (it also offers video).
   if (isMobile) { openPhotoEntry(state.activeItemId); return; }
   setAddMediaChooser({ itemId: state.activeItemId });
  }}
  // #494 — the add tile's secondary action (long-press / right-click): the
  // way back to the chooser once a source is remembered. Mobile only — on
  // desktop the tap already opens the chooser.
  onAddPhotoChooser={isMobile ? () => {
   pendingPhotoTargetRef.current = null;
   if (state.activeItemId) setAddMediaChooser({ itemId: state.activeItemId });
  } : undefined}
  onAddDefectPhoto={(target) => {
  // Not gated on an upload in flight: the batch queue is serial and takes further batches. The target is read
  // (and cleared) synchronously by handlePhotoUpload, so a batch already out cannot take this one.
  pendingPhotoTargetRef.current = target;
  // Task 16 — same camera/library split as onPhoto above, scoped to a
  // specific defect row instead of the item. #494 — on a phone the
  // remembered source opens straight away.
  if (isMobile) {
  openPhotoEntry(state.activeItemId ?? "");
  } else {
  libraryInputRef.current?.click();
  }
  }}
  onAddDefectPhotoCamera={(target) => {
  pendingPhotoTargetRef.current = target;
  cameraInputRef.current?.click();
  }}
  onReuseDefectPhoto={dataSource.media.copyPhotos && writeDoc && state.activeItemId ? (target) => setReusePicker({ itemId: state.activeItemId!, target }) : undefined}
  photoUploading={photoUpload.busy}
  onAddCustomDefect={(input) => {
  if (state.activeItemId && state.currentSection) {
  // Forwarded and spread WHOLE — never destructured. A field named in
  // one place and not the other is how `trade` came to be missing here.
  const d = makeCustomDefect(input);
  if (d) {
  findings.addCustomDefect(state.currentSection.id, state.activeItemId, {
  ...d,
  comment: d.comment ?? "",
  });
  }
  }
  }}
  // #514 — an edit keeps the defect's id: the write upserts by id, so the
  // title/comment/category/trade are overwritten and the photos survive.
  // `comment: ''` / `trade: null` clear a value the inspector removed —
  // an omitted key would leave the old value in place (merge semantics).
  onUpdateCustomDefect={(input) => {
  if (state.activeItemId && state.currentSection) {
  findings.updateCustomDefect(state.currentSection.id, state.activeItemId, {
  id: input.id,
  title: input.title,
  comment: input.comment,
  // Carried through, never reset: an edit must not re-include a defect the
  // inspector had excluded, nor exclude one they had included.
  included: input.included,
  category: input.category,
  trade: input.trade ?? null,
  });
  }
  }}
  onToggleCustomDefect={(customId, included) => {
  if (state.activeItemId && state.currentSection) {
  findings.toggleCustomDefect(
  state.currentSection.id,
  state.activeItemId,
  customId,
  included,
  );
  }
  }}
  onAddCustomLimitation={(entry) => {
  if (state.activeItemId && state.currentSection) {
  findings.addCustomLimitation(state.currentSection.id, state.activeItemId, {
  ...entry,
  comment: entry.comment ?? "",
  });
  }
  }}
  onToggleCustomLimitation={(customId, included) => {
  if (state.activeItemId && state.currentSection) {
  findings.toggleCustomLimitation(
  state.currentSection.id,
  state.activeItemId,
  customId,
  included,
  );
  }
  }}
  onNotes={(notes) => {
  if (state.activeItemId && state.currentSection) {
  findings.setNotes(
  state.currentSection.id,
  state.activeItemId,
  notes,
  );
  }
  }}
  onNotesBlur={(notes, itemId) => {
  const target = notesCommitTarget({ itemId, activeItemId: state.activeItemId, currentSectionId: state.currentSection?.id, sectionIdForItem: state.sectionIdForItem });
  if (target) findings.commitNotes(target.sectionId, target.itemId, notes);
  }}
  onValue={(value) => {
  if (state.activeItemId && state.currentSection) {
  findings.setItemValue(
  state.currentSection.id,
  state.activeItemId,
  value,
  );
  }
  }}
  onToggleCanned={(tabName, cannedId, included) => {
  if (state.activeItemId && state.currentSection) {
  findings.toggleCannedComment(
  state.currentSection.id,
  state.activeItemId,
  tabName,
  cannedId,
  included,
  );
  }
  }}
  defectStates={defectStates}
  locationSuggestions={locationSuggestions}
  missingFields={missingFields}
  requiredDefectFields={requiredDefectFields}
  categoryColor={catColor}
  defectCategories={data.defectCategories}
  onDefectFields={(cannedId, patch) => {
  if (state.activeItemId && state.currentSection) {
  findings.setDefectFields(
  state.currentSection.id,
  state.activeItemId,
  cannedId,
  patch,
  );
  }
  }}
  onItemAttribute={handleItemAttribute}
  onAddAttributes={canEditStructure ? async (itemId, attributes, addToTemplate) => {
   const sectionId = state.currentSection?.id;
   if (!sectionId) return false;
   const added = await structure.addItemAttributes(
    sectionId, itemId, attributes.map((a) => a.name), addToTemplate,
   );
   if (!added) return false;
   attributes.forEach((attribute, i) => {
    const definition = added[i];
    if (definition) findings.setItemAttribute(sectionId, itemId, definition.id, attribute.value);
   });
   return true;
  } : undefined}
  nameplateTemplateEligibility={{
   role: dataSource.session().role,
   online: dataSource.isOnline(),
   editable: canEditStructure,
   isReinspection: Number(state.inspection.reinspectionRound ?? 0) > 0,
   // Membership in the frozen template snapshot, not merely a
   // template-backed inspection: a duplicated or newly added item is
   // not in the source template, and offering the toggle for it only
   // fails server-side after the values were confirmed.
   itemFromTemplate: Boolean(state.inspection.templateId) && (() => {
    const sections = (data.templateSnapshot as { sections?: unknown } | undefined)?.sections;
    if (!Array.isArray(sections)) return false;
    return sections.some((section) => {
     if (!section || typeof section !== "object") return false;
     const sec = section as { id?: unknown; items?: unknown };
     return sec.id === state.currentSection?.id && Array.isArray(sec.items)
      && sec.items.some((item) => Boolean(item) && typeof item === "object"
       && (item as { id?: unknown }).id === state.activeItemId);
    });
   })(),
  }}
  onCloneLast={handleCloneLast}
  cloneDefaultScope={inspectionPrefs.cloneDefault}
  tagChipRow={tagChipRow}
  onOpenSnippets={caps.commentsLibrary ? openSnippets : undefined}
  // The phone has no `/` key: the library gets a button in the notes toolbar instead.
  onOpenLibrary={isMobile && caps.commentsLibrary ? () => { state.setCommentLibrarySearch(""); state.setCommentLibrarySelectedIdx(0); state.setShowCommentLibrary(true); } : undefined}
  onSearchLibrary={caps.commentsLibrary ? comments.searchLibrary : undefined}
  onSaveDefectToLibrary={!caps.commentsLibrary ? undefined : (input) => {
  // Track H (B-20 follow-up): best-effort — the defect itself already landed in
  // result.customComments; a failed library save only costs reuse next time.
  const text = input.comment ? `${input.title} — ${input.comment}` : input.title;
  comments.saveSnippet(
  text,
  "significant",
  state.currentSection?.title || "",
  undefined,
  (state.activeItem?.label || state.activeItem?.name || undefined) as string | undefined,
  ).then((ok) => {
  if (!ok) notify(m.editor_route_defect_library_copy_failed(), "warning", { durationMs: 6000 });
  });
  }}
  queuedPreviews={[]}
  attachedRepairItems={
  (state.activeItemId
  ? (findings.getResult(state.activeItemId, state.currentSection?.id)
  .recommendations as AttachedRepairItem[] | undefined)
  : undefined) ?? []
  }
  onAttachRepairItem={caps.repairItems ? findings.attachRepairItem : undefined}
  onDetachRepairItem={caps.repairItems ? findings.detachRepairItem : undefined}
  inspectionId={String(state.inspection.id)}
  reportId={data.reportId ?? undefined}
  coverKey={coverKey}
  onOpenPhoto={onOpenPhoto}
  onReorderPhotos={onReorderPhotos}
  onBulkDetachPhotos={onBulkDetachPhotos}
  moveTargets={moveTargets}
  onBulkMovePhotos={onBulkMovePhotos}
  videoPosterUrl={videoPosterUrl}
  pendingPhotoUrl={pendingPhotoUrl}
  />
  ) : (
  /* F12 — the pane offers the next item instead of naming two keys. Items come from the
   * SECTION, not `visibleItems`: a filter emptying the list is not an empty section. */
  <ItemPaneEmptyState
  items={state.currentSectionItems.map((it) => ({ id: it.id, label: it.label || it.name || "" }))}
  isRated={(itemId) => state.getResult(itemId, state.currentSection?.id).rating != null}
  onOpenItem={(itemId) => { state.setActiveItemId(itemId); if (isMobile) setMobileDrawer(null); }}
  />
  );
}
