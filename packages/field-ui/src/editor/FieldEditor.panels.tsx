/*
 * The editor's column elements: the section rail, the item list, the side
 * rail, the inspection-details overview, the empty-template CTA and the
 * item filter bar. Built here so the layout trees stay small; the item
 * editor itself lives in FieldEditor.item-editor.tsx.
 */
import { useMemo } from "react";
import type { EditorData } from "../data-source";
import { useInspectionState } from "../hooks/useInspection";
import { usePropertyFactsSave } from "../hooks/usePropertyFactsSave";
import { SectionRail } from "../components/editor-shared/SectionRail";
import { ItemList } from "../components/editor-shared/ItemList";
import { SideRail } from "../components/editor/SideRail";
import { reorderItemBySwap } from "../shared/reorder-by-swap";
import { useStructureEdit } from "../hooks/useStructureEdit";
import { useEditorLayout } from "../hooks/useBreakpoint";
import { InspectionOverview } from "../components/editor/InspectionOverview";
import { m } from "../i18n";
import { ItemFilterBar } from "../components/editor/ItemFilterBar";
import type { useEditorDerived } from "./FieldEditor.derived";
import type { useEditorCore } from "./FieldEditor.core";
import type { useEditorComments } from "./FieldEditor.comments";
import type { useEditorMedia } from "./FieldEditor.media";
import type { useEditorPublish } from "./FieldEditor.publish";

export function useEditorPanels(ctx: {
  state: ReturnType<typeof useInspectionState>;
  data: EditorData;
  structure: ReturnType<typeof useStructureEdit>;
  canEditStructure: boolean;
  statutoryGroups: ReturnType<typeof useEditorDerived>["statutoryGroups"];
  readOnly: boolean;
  isMobile: boolean;
  isPhone: boolean;
  layout: ReturnType<typeof useEditorLayout>;
  activeUnitId: string | null;
  setMobileDrawer: ReturnType<typeof useEditorCore>["setMobileDrawer"];
  setAddingToGroup: ReturnType<typeof useEditorDerived>["setAddingToGroup"];
  displayLocale: string;
  serverComments: ReturnType<typeof useEditorComments>["serverComments"];
  comments: ReturnType<typeof useEditorComments>["comments"];
  onInsert: ReturnType<typeof useEditorComments>["onInsert"];
  setLibrarySideOpen: ReturnType<typeof useEditorComments>["setLibrarySideOpen"];
  catColor: ReturnType<typeof useEditorDerived>["catColor"];
  inspectionPhotoCount: ReturnType<typeof useEditorDerived>["inspectionPhotoCount"];
  getItemPhotos: ReturnType<typeof useEditorMedia>["getItemPhotos"];
  coverKey: ReturnType<typeof useEditorMedia>["coverKey"];
  onOpenPhoto: ReturnType<typeof useEditorMedia>["onOpenPhoto"];
  videoPosterUrl: ReturnType<typeof useEditorMedia>["videoPosterUrl"];
  pendingPhotoUrl: ReturnType<typeof useEditorMedia>["pendingPhotoUrl"];
  onViewerAction: ReturnType<typeof useEditorMedia>["onViewerAction"];
  setGalleryCropSource: ReturnType<typeof useEditorMedia>["setGalleryCropSource"];
  commercialSave: ReturnType<typeof useEditorPublish>["commercialSave"];
  savePropertyFacts: ReturnType<typeof usePropertyFactsSave>;
  activePropertyPreset: ReturnType<typeof useEditorCore>["activePropertyPreset"];
  formProgress: ReturnType<typeof useEditorDerived>["formProgress"];
  /** #489 — the phone stack's section level, so the Sections drawer opens the section's items, not its first item. */
  setPhoneSectionId: ReturnType<typeof useEditorCore>["setPhoneSectionId"];
}) {
  const {
    state, data, structure, canEditStructure, statutoryGroups, readOnly, isMobile, isPhone, layout,
    activeUnitId, setMobileDrawer, setAddingToGroup, displayLocale, serverComments, comments,
    onInsert, setLibrarySideOpen, catColor, inspectionPhotoCount, getItemPhotos,
    onViewerAction, setGalleryCropSource,
    commercialSave, savePropertyFacts, activePropertyPreset, formProgress, setPhoneSectionId,
  } = ctx;
  /* ---------------------------------------------------------------- */
  /* Visible items (filtered + searched) */
  /* ---------------------------------------------------------------- */

  const visibleItems = useMemo(() => {
  return state.currentSectionItems.filter((item) => {
  if (!state.itemPassesFilter(item, state.currentSection?.id)) return false;
  if (
  state.searchNeedle &&
  !state.itemMatchesSearch(state.currentSection, item)
  )
  return false;
  return true;
  });
  }, [state]);

  /* ---------------------------------------------------------------- */
  /* Hoisted column elements (shared between desktop + mobile shells) */
  /* ---------------------------------------------------------------- */

  const sectionRailEl = (
  <SectionRail
  mode="fill"
  sections={state.sections}
  activeSection={state.currentSection?.id || ""}
  onSelect={(id) => {
  // #489 — on a phone a section tap opens the section's item list (the
  // stack's section level), not the section's first item: the inspector
  // chooses the item. Every other layout keeps opening the first item.
  if (isPhone) {
  const idx = state.sections.findIndex((s) => s.id === id);
  if (idx >= 0) state.setCurrentSectionIdx(idx);
  state.setActiveItemId(null);
  state.setActiveView("items");
  setPhoneSectionId(id);
  setMobileDrawer(null);
  return;
  }
  state.selectSectionById(id);
  state.setActiveView("items");
  if (isMobile) setMobileDrawer(null);
  }}
  results={state.results}
  activeUnitId={activeUnitId}
  sectionProgress={state.sectionProgress}
  sectionDefectCount={state.sectionDefectCount}
  overviewActive={state.activeView === "property"} fullWidth={isMobile}
  onSelectOverview={() => {
  state.setActiveView("property");
  // Mobile only, and both lines are load-bearing. The drawer does not
  // close itself, so without the second the inspector taps the entry and
  // keeps looking at the drawer that covers the thing they asked for —
  // the two sibling entries in this same rail already close it.
  if (isMobile) setMobileDrawer(null);
  }}
  onAddSection={readOnly ? undefined : structure.addSection}
  onDuplicateSection={readOnly ? undefined : structure.duplicateSection}
  onDeleteSection={readOnly ? undefined : structure.deleteSection}
  onMoveSection={readOnly ? undefined : structure.moveSection}
  onReorderSection={readOnly ? undefined : structure.reorderSection}
  onRenameSection={readOnly ? undefined : structure.renameSection}
  />
  );

  const itemListEl = (
  <ItemList
  mode="fill"
  items={visibleItems}
  sectionId={state.currentSection?.id || ""}
  activeItemId={state.activeView === "property" ? null : state.activeItemId}
  onSelect={(id) => {
  state.setActiveItemId(id);
  state.setActiveView("items");
  if (isMobile) setMobileDrawer(null);
  }}
  results={state.results} getRatingColor={state.getRatingColor}
  activeUnitId={activeUnitId}
  batchMode={state.batchMode}
  batchSelected={state.batchSelected}
  onBatchToggle={(id) => state.toggleBatchSelect(id)}
  onBatchRange={(from, to) => state.batchSelectRange(from, to)}
  onAddItem={canEditStructure ? () => structure.openAddItemPrompt(state.currentSection?.id || "") : undefined}
  onDuplicateItem={canEditStructure ? (itemId) => structure.duplicateItem(state.currentSection?.id || "", itemId) : undefined}
  onDeleteItem={canEditStructure ? (itemId) => structure.deleteItem(state.currentSection?.id || "", itemId) : undefined}
  onMoveItem={canEditStructure ? (itemId, dir) => structure.moveItem(state.currentSection?.id || "", itemId, dir) : undefined}
  onReorderItem={canEditStructure ? (fromId, toId) => reorderItemBySwap(state.currentSectionItems, fromId, toId, state.currentSection?.id || "", structure.moveItem) : undefined}
  onRenameItem={canEditStructure ? (itemId, label) => structure.renameItem(state.currentSection?.id || "", itemId, label) : undefined}
  groups={statutoryGroups}
  onAddGroupInstance={readOnly ? undefined : (groupId) => setAddingToGroup(groupId)}
  pane={layout === "tablet"} fullWidth={isPhone}
  />
  );

  const sideRailEl = (
  <SideRail fill={isMobile}
  locale={displayLocale}
  mode="fill"
  activeItem={state.activeItem ? { id: state.activeItem.id, label: (state.activeItem.label || state.activeItem.name || "") as string, type: state.activeItem.type } : null}
  activeResult={state.activeItemId ? state.getResult(state.activeItemId) : null}
  ratingLevels={state.ratingLevels}
  getRatingColor={state.getRatingColor}
  getRatingLabel={state.getRatingLabel}
  inspectionId={String(state.inspection.id)}
  photoCount={inspectionPhotoCount}
  activeUnitId={activeUnitId} coverKey={(state.inspection.coverPhotoId as string | null) ?? null} getItemPhotos={getItemPhotos}
  onGallerySetCover={(p) => setGalleryCropSource(p)}
  onGalleryAnnotate={(p) => onViewerAction("annotate", p)}
  serverComments={serverComments}
  librarySort={comments.sort}
  onLibrarySearch={(q) => state.setCommentLibrarySearch(q)}
  onLibraryInsert={(text, id) => {
  if (!state.activeItemId || !state.currentSection) return;
  onInsert(state.currentSection.id, state.activeItemId, text);
  comments.touchSnippet(id);
  }}
  onLibraryTabChange={(isOpen) => setLibrarySideOpen(isOpen)}
  categoryColor={catColor}
  />
  );

  /* B-22: empty-template CTA — shown instead of normal editor body when the
   * inspection has no sections (template not applied yet). The template is
   * chosen on the inspection's hub page now (#529); the editor keeps only the
   * explanation, no button. */
  const emptyTemplateEl = state.sections.length === 0 ? (
  <div className="flex flex-col items-center justify-center h-full gap-4 text-center px-6">
   <p className="text-[15px] font-semibold text-ih-fg-1">{m.editor_route_empty_template_title()}</p>
   <p className="text-[13px] text-ih-fg-3 max-w-sm">{m.editor_route_empty_template_desc()}</p>
  </div>
  ) : null;

  /* The "Inspection Details" overview, mounted by BOTH shells below. The two
   * render trees are separate, so markup that lives in only one of them is
   * simply absent from the other: this was inline in the desktop tree, and
   * choosing "Inspection Details" in the mobile Sections drawer therefore
   * rendered nothing at all -- no PROPERTY INFO, no statutory panel, at any
   * width. Same shape as the photo-input bug the next comment records, and the
   * same fix. */
  const propertyOverviewEl = (
   <InspectionOverview
    inspection={state.inspection}
    templateFields={activePropertyPreset}
    onSaveField={(fieldId, value) => {
     state.setInspection((prev) => ({ ...prev, [fieldId]: value }));
    }}
    onCommitFacts={savePropertyFacts}
    statutoryDetails={data.statutoryDetails}
    statutoryCoverage={data.statutoryCoverage}
      pcaNarrative={data.pcaNarrative}
    complianceData={{ ...data.compliance, relianceText: data.relianceText }}
    savingCommercial={commercialSave.saving}
    // Optimistic ONLY on acceptance (see useCommercialReportSave): a dropped call sent
    // nothing, so the control snaps back, which is visible.
    onChangeSubtype={commercialSave.changeSubtype}
    onChangeTier={commercialSave.changeTier}
   />
  );

  const itemFilterBarEl = <ItemFilterBar state={state} formProgress={formProgress} isMobile={isMobile} />;
  return {
    sectionRailEl, itemListEl, sideRailEl, propertyOverviewEl, emptyTemplateEl, itemFilterBarEl,
  };
}
