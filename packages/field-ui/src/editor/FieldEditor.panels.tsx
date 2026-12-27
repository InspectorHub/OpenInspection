/*
 * The editor's column elements: the section rail, the item list, the side
 * rail, the inspection-details overview, the empty-template CTA and the
 * item filter bar. Built here so the layout trees stay small; the item
 * editor itself lives in FieldEditor.item-editor.tsx.
 */
import { useEffect, useMemo, useState } from "react";
import type { EditorData } from "../data-source";
import { useInspectionState } from "../hooks/useInspection";
import { usePropertyFactsSave } from "../hooks/usePropertyFactsSave";
import { SectionRail } from "../components/editor-shared/SectionRail";
import { ItemList, type MobileRatingListProps } from "../components/editor-shared/ItemList";
import type { useInspectionPrefs } from "../hooks/useInspectionPrefs";
import type { useEditorInteraction } from "./FieldEditor.interaction";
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
import { countUnratedItems } from "./speed-queue";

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
  /** Tenant editor prefs: the mobile rating mode lives here, beside Clone last's scope. */
  inspectionPrefs: ReturnType<typeof useInspectionPrefs>["prefs"];
  prefsLoaded: boolean;
  patchPrefs: ReturnType<typeof useInspectionPrefs>["patch"];
  prefsSaving: boolean;
  handleInlineRating: ReturnType<typeof useEditorInteraction>["handleInlineRating"];
  dismissLeavePrompt: ReturnType<typeof useEditorInteraction>["dismissLeavePrompt"];
  inlineRatingExtra: ReturnType<typeof useEditorInteraction>["inlineRatingExtra"];
  openSpeedMode: ReturnType<typeof useEditorInteraction>["openSpeedMode"];
}) {
  const {
    state, data, structure, canEditStructure, statutoryGroups, readOnly, isMobile, isPhone, layout,
    activeUnitId, setMobileDrawer, setAddingToGroup, displayLocale, serverComments, comments,
    onInsert, setLibrarySideOpen, catColor, inspectionPhotoCount, getItemPhotos,
    onViewerAction, setGalleryCropSource,
    commercialSave, savePropertyFacts, activePropertyPreset, formProgress, setPhoneSectionId,
    inspectionPrefs, prefsLoaded, patchPrefs, prefsSaving, handleInlineRating, dismissLeavePrompt, inlineRatingExtra, openSpeedMode,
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
  /* Mobile list rating beside Speed Mode */
  /* ---------------------------------------------------------------- */

  // Touch layouts only, and only once the tenant's preference is actually
  // known: until then the checklist is the plain list it has always been,
  // so nobody's default experience changes while prefs load (or if the
  // load fails offline — the defaults answer 'speed'). Desktop never gets
  // the switch or the inline rows; the rating write path underneath is
  // the same one desktop Speed Mode and the item editor use.
  // The same counter Speed Mode's entry points use, so list rating and
  // Speed Mode agree on what is left to rate (rich items only).
  const richUnratedIn = (section: (typeof state.sections)[number]) =>
    countUnratedItems([section], state.getResult);
  const currentSectionId = state.currentSection?.id || "";
  const currentUnrated = state.currentSection ? richUnratedIn(state.currentSection) : 0;
  const visibleUnrated = visibleItems.filter(
    (item) => item.type === "rich" && !state.getResult(item.id, currentSectionId)?.rating,
  ).length;
  // Layered Next: this section first (the Up next marker in the list),
  // then the whole report — the next section with unrated items, wrapping
  // past the end, once this section is done.
  const nextSection = (() => {
    if (currentUnrated > 0) return null;
    const order = [
      ...state.sections.slice(state.currentSectionIdx + 1),
      ...state.sections.slice(0, state.currentSectionIdx),
    ];
    const found = order.find((section) => richUnratedIn(section) > 0);
    if (!found) return null;
    return {
      title: found.title || found.name || "",
      unrated: richUnratedIn(found),
      onOpen: () => {
        if (isPhone) {
          const idx = state.sections.findIndex((s) => s.id === found.id);
          if (idx >= 0) state.setCurrentSectionIdx(idx);
          state.setActiveItemId(null);
          state.setActiveView("items");
          setPhoneSectionId(found.id);
        } else {
          state.selectSectionById(found.id);
          state.setActiveView("items");
        }
        setMobileDrawer(null);
      },
    };
  })();
  const totalRich = state.sections.reduce(
    (sum, section) => sum + section.items.filter((item) => item.type === "rich").length,
    0,
  );
  // The chosen mode for THIS session, ahead of the stored preference.
  // Switching writes the preference (the remembered choice), but a save
  // that fails — offline in the field is the ordinary case — rolls the
  // stored value back; the inspector keeps the mode they just chose for
  // the session instead of watching the checklist flip back under their
  // thumb. The failure itself is announced by the editor shell. Once the
  // stored preference catches up, the override has nothing left to do.
  const [sessionRatingMode, setSessionRatingMode] = useState<"inline" | "speed" | null>(null);
  const storedRatingMode = inspectionPrefs.mobileRatingMode ?? "speed";
  useEffect(() => {
    // Not while the save is in flight: the optimistic value already equals
    // the choice, and clearing then would hand the mode back to a stored
    // value the failed save is about to roll back.
    if (!prefsSaving && sessionRatingMode !== null && sessionRatingMode === storedRatingMode) {
      setSessionRatingMode(null);
    }
  }, [prefsSaving, sessionRatingMode, storedRatingMode]);
  const mobileRating: MobileRatingListProps | undefined =
    isMobile && !readOnly && prefsLoaded
      ? {
          mode: sessionRatingMode ?? storedRatingMode,
          onModeChange: (mode) => {
            setSessionRatingMode(mode);
            patchPrefs({ mobileRatingMode: mode });
            // Choosing Speed Mode enters it (its existing entry points are
            // untouched); with nothing left to rate it simply stays the
            // plain checklist in Speed Mode. The drawer, if this list is
            // in it, lets go of the screen first — the same courtesy the
            // drawer's own Speed entry pays.
            if (mode === "speed") {
              // Leaving the list leaves its leave-defect prompt behind:
              // with an empty queue no overlay opens to dismiss it, and
              // parked it would revive under the row on return.
              dismissLeavePrompt();
              setMobileDrawer(null);
              openSpeedMode();
            }
          },
          levels: state.ratingLevels,
          onRate: (itemId, rating) => handleInlineRating(currentSectionId, itemId, rating),
          renderItemExtra: (itemId) => inlineRatingExtra(currentSectionId, itemId),
          nextSection,
          sectionHasHiddenUnrated: currentUnrated > 0 && visibleUnrated === 0,
          allRated: totalRich > 0 && !nextSection && currentUnrated === 0,
        }
      : undefined;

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
  mobileRating={mobileRating}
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
