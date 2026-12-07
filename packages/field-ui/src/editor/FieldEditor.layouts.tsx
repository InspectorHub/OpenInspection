/*
 * The three editor layouts. Each renders its own tree from `page` plus
 * the item editor element; the overlay layer is NOT rendered here —
 * FieldEditorInner renders <EditorOverlays> above the layout switch so
 * the overlays stay mounted when the layout flips on rotation.
 */
import { useEffect, useMemo, useState } from "react";
import { EditorHeader } from "../components/editor/EditorHeader";
import { FullscreenToggle } from "../components/editor/FullscreenToggle";
import { FooterBar } from "../components/editor/FooterBar";
import { BatchActionBar } from "../components/editor/BatchActionBar";
import { capturePriorRatings } from "../shared/batch-undo";
import { computeBatchLevels } from "../shared/batch-rating";
import { InspectorToolsDock } from "../components/editor/InspectorToolsDock";
import { photoStudioTarget } from "../components/media-studio/photo-studio-target";
import type { PhotoEntry } from "../shared/results-doc.types";
import { AppBar } from "../components/editor/AppBar";
import { TabletActions } from "../components/editor/TabletActions";
import { SpeedEntryButton } from "../components/editor/SpeedEntryButton";
import { TabletTree } from "./TabletTree";
import { InspectionIdentity } from "../components/editor/InspectionIdentity";
import { MobileDrawerTriggers } from "../components/editor/MobileDrawerTriggers";
import { IconButton } from "@core/shared-ui";
import { m } from "../i18n";
import { UnitControls } from "../components/editor/UnitControls";
import type { ReactNode } from "react";
import type { EditorPage } from "./FieldEditor.page";
import { PhoneStack } from "./PhoneStack";
import { PhoneConnectionStatus } from "./PhoneConnectionStatus";
import { countPendingPhotos } from "../shared/pending-photos";

function buildBatchBar(page: EditorPage) {
  const { state, findings, notify, commitRating } = page;
  // Batch action bar: spans the full editor width and shows while items are selected. Desktop and tablet mount it.
  // Rating-model scheme v11.6, §2 — the buttons show only the INTERSECTION
  // of the selected items' per-item resolved levels (by label,
  // case-insensitive); defect-ness is per item, and the button tone takes
  // the most severe among the selected items.
  const selectedItems = state.currentSectionItems.filter((it) => state.batchSelected[it.id]);
  const batchLevels = computeBatchLevels(state.ratingLevels, selectedItems);
  const ratingNote = batchLevels.sharedOnly && batchLevels.levels.length > 0
    ? m.editor_batch_shared_only({ count: batchLevels.levels.length })
    : undefined;
  const emptyReason = batchLevels.levels.length === 0 && selectedItems.length > 0
    ? m.editor_batch_no_shared()
    : undefined;
  return state.batchMode && state.selectedBatchCount > 0 ? (
  <BatchActionBar
   count={state.selectedBatchCount}
   ratingLevels={batchLevels.levels}
   ratingNote={ratingNote}
   emptyReason={emptyReason}
   getRatingColor={state.getRatingColor}
   onSelectAll={() => state.batchSelectAll()}
   onClear={() => state.setBatchSelected({})}
   onSetRating={(levelId) => {
    const sectionId = state.currentSection?.id || "";
    const selectedIds = Object.keys(state.batchSelected).filter((id) => state.batchSelected[id]);
    const prior = capturePriorRatings(selectedIds, (id) => {
     const r = state.getResult(id, sectionId);
     return (r?.rating as string | null) ?? null;
    });
    findings.batchSetRating(sectionId, state.currentSectionItems, state.batchSelected, levelId);
    const label = state.ratingLevels.find((l) => l.id === levelId)?.label ?? levelId;
    notify(m.editor_route_batch_rated({ count: selectedIds.length, s: selectedIds.length === 1 ? '' : 's', label }), "info", {
     durationMs: 6000,
     action: {
      label: m.common_undo(),
      run: () => {
       for (const { itemId, prior: p } of prior) {
        commitRating(sectionId, itemId, p);
       }
      },
     },
    });
   }}
   onExit={() => { state.setBatchMode(false); state.setBatchSelected({}); }}
  />
  ) : null;
}

function buildToolsDock(page: EditorPage) {
  const { toggleSpeedMode, state, dataSource, openPhotoStudio } = page;
  // The tools dock FAB (speed mode, burst camera, photo studio, shortcuts). Desktop and tablet mount it.
  return (
  <InspectorToolsDock
  onToggleSpeedMode={toggleSpeedMode}
  onBurstCamera={(itemId) => {
  state.setBurstCameraItemId(itemId || state.activeItemId || null);
  state.setBurstCameraOpen(true);
  }}
  onPhotoStudio={() => {
  if (!state.activeItemId) return;
  const result = state.getResult(state.activeItemId);
  const target = photoStudioTarget(result?.photos as PhotoEntry[] | undefined, String(state.inspection.id), (id, key, size) => dataSource.urls.photo(id, key, size));
  openPhotoStudio({ ...target, item: { itemId: state.activeItemId, sectionId: state.currentSection?.id ?? state.sectionIdForItem(state.activeItemId) ?? undefined, originalKey: target.originalKey ?? undefined } });
  }}
  onToggleCheatsheet={() =>
  state.setShowCheatsheet(!state.showCheatsheet)
  }
  activeItemId={state.activeItemId || undefined}
  hidden={state.speedMode}
  />
  );
}

export function PhoneLayout({ page, itemEditorEl }: { page: EditorPage; itemEditorEl: ReactNode }) {
  const {
    collabSynced, dataSource, goBack, setMobileDrawer, saveStatusEl, topBannersEl, emptyTemplateEl,
    state, propertyOverviewEl, stepper, caps, appBarTitles, mediaDrain, mediaDrainStatus,
  } = page;
  // #490 — the phone's connection line: the online subscription and the
  // pending-photo count from the results. The component hides itself when
  // online with an empty queue, so this costs nothing on a good day.
  const [online, setOnline] = useState(() => dataSource.isOnline());
  useEffect(() => dataSource.onOnlineChange(setOnline), [dataSource]);
  const queuedPhotos = useMemo(() => countPendingPhotos(state.results), [state.results]);
 return (
 <>
 <div key="phone" data-layout="phone" data-collab-synced={collabSynced ? "true" : "false"} className="flex min-h-dvh flex-col pb-[var(--ih-mobile-nav-h)]">
 <AppBar
 platform={dataSource.platform}
 {...appBarTitles}
 onBack={() => goBack()}
 onMore={() => setMobileDrawer('actions')}
 status={saveStatusEl}
 />
 <div className="px-4 pt-3">
 <PhoneConnectionStatus online={online} queued={queuedPhotos} drain={mediaDrainStatus} onRetry={mediaDrain} />
 </div>
 <main className="flex-1 p-4">
 {topBannersEl}
 {/* `activeView === "property"` is checked FIRST, exactly as the desktop
     tree checks it, and for the reason the two must agree: choosing
     "Inspection Details" leaves whichever item was open still open, so
     testing `activeItemId` first would keep showing that item and the
     overview would be unreachable from a phone — which is what it was.
     The empty-template CTA still wins over both. Below that the phone is
     a stack (#489) — inspection → section → item, one screen at a time —
     instead of the old "open [☰ Sections] to begin" blank page: with no
     item open the section list (or that section's items) is on screen. */}
 {emptyTemplateEl ?? (state.activeView === "property" ? (
  propertyOverviewEl
 ) : state.activeItemId ? (
  itemEditorEl
 ) : (
  <PhoneStack page={page} />
 ))}
 </main>
 {stepper.phone}
 <MobileDrawerTriggers onOpen={(id) => setMobileDrawer(id)} showTheme={caps.themeControl} />
 </div>
 </>
 );
}

export function TabletLayout({ page, itemEditorEl }: { page: EditorPage; itemEditorEl: ReactNode }) {
  const {
    dataSource, goBack, setMobileDrawer, handlePublishClick, saveStatusEl, collabSynced, presence,
    state, scopeSwitcherEl, itemFilterBarEl, speedUnrated, openSpeedMode, itemListEl, topBannersEl,
    stepper, emptyTemplateEl, appBarTitles, propertyOverviewEl,
  } = page;
  const batchBarEl = buildBatchBar(page);
  const toolsDockEl = buildToolsDock(page);
 return (
 <>
 <TabletTree
 key="tablet"
 appBar={
  <AppBar
  tablet
  platform={dataSource.platform}
  {...appBarTitles}
  onBack={() => goBack()}
  onOpenSections={() => setMobileDrawer('sections')}
  onMore={() => setMobileDrawer('actions')}
  actions={<TabletActions onPreview={() => setMobileDrawer('preview')} onPublish={handlePublishClick} />}
  status={saveStatusEl}
  />
 }
 collabSynced={collabSynced}
 footer={<FooterBar connected={presence.connected} status={presence.status} roster={presence.roster} />}
 listHeader={
  <>
  <InspectionIdentity address={state.inspection.propertyAddress as string | undefined} id={String(state.inspection.id)} date={state.formattedDate} status={String(state.inspection.status)} />
  {scopeSwitcherEl && <div className="px-3 py-2 border-b border-ih-border">{scopeSwitcherEl}</div>}
  {itemFilterBarEl}
  {speedUnrated > 0 && <div className="px-3 py-2 border-b border-ih-border"><SpeedEntryButton unrated={speedUnrated} onOpen={openSpeedMode} className="w-full" /></div>}
  </>
 }
 sectionTitle={state.currentSection?.title ?? ""}
 list={itemListEl}
 main={<>{topBannersEl}{state.activeView === "property" ? propertyOverviewEl : itemEditorEl}{stepper.pane}</>}
 emptyTemplate={emptyTemplateEl}
 batchBar={batchBarEl}
 tools={toolsDockEl}
 />
 </>
 );
}

export function DesktopLayout({ page, itemEditorEl }: { page: EditorPage; itemEditorEl: ReactNode }) {
  const {
    collab, collabSynced, state, fieldSession, setSignModalOpen, handlePublishClick,
    handleFinishFieldwork, publishFlow, setVersionHistoryOpen, structure, showUnitsSurface,
    isPerUnit, units, activeUnitId, requestScope, setUnitsManagerOpen, setCostItemsOpen,
    emptyTemplateEl, sectionRailEl, itemFilterBarEl, itemListEl, topBannersEl, sideRailEl, presence,
    propertyOverviewEl, data,
  } = page;
  const batchBarEl = buildBatchBar(page);
  const toolsDockEl = buildToolsDock(page);
  return (
  <>
  <div
   key="desktop"
   /* Desktop editor minimum design width 1024px (iPad landscape fits without
      scroll). Phones and tablets never reach here: the phone and tablet trees
      above own everything under 1024px. The minimum stays as a floor for a
      desktop window dragged narrower, where the whole editor scrolls
      horizontally instead of squeezing the fixed-width rails; the fixed
      header/footer stay pinned to the viewport. */
   data-layout="desktop"
   data-collab-synced={collabSynced ? "true" : "false"}
   className="flex h-screen bg-ih-bg-card overflow-x-auto"
  >
  {/* ------------------------------------------------------------ */}
  {/* Fixed top header with progress bar */}
  {/* ------------------------------------------------------------ */}
  <EditorHeader
  state={state}
  defectCategories={data.defectCategories}
  tenantSlug={fieldSession.tenantSlug}
  setSignModalOpen={setSignModalOpen}
  handlePublishClick={handlePublishClick}
  handleFinishFieldwork={handleFinishFieldwork}
  finishingFieldwork={publishFlow.finishing}
  collabEditing={fieldSession.collabEditing} held={collab?.lineageHold === true}
  onOpenVersionHistory={() => setVersionHistoryOpen(true)}
  onSaveAsNewTemplate={() => structure.openSaveTemplate("new")}
  onUpdateSourceTemplate={() => structure.openSaveTemplate("back")}
  canUpdateSourceTemplate={structure.canSaveBack}
  perUnitControls={
   showUnitsSurface ? (
    <UnitControls isPerUnit={isPerUnit} units={units} activeUnitId={activeUnitId} onSelectScope={requestScope} onOpenUnits={() => setUnitsManagerOpen(true)} onOpenCostItems={() => setCostItemsOpen(true)} />
   ) : undefined
  }
  />
  {/* ------------------------------------------------------------ */}
  {/* 4-column layout below header */}
  {/* ------------------------------------------------------------ */}
  <div className="flex flex-1 pt-14 pb-9 min-w-[1024px]">
  {/* B-22: if no sections, show the empty-template CTA spanning the full body */}
  {emptyTemplateEl ? (
  <div className="flex-1 flex">
   {emptyTemplateEl}
  </div>
  ) : (
  <>
  {/* Column 1: Section Rail (200px) — hidden in fullscreen */}
  {!state.itemFullscreen && sectionRailEl}

  {/* Column 2: Item List (280px, items-only) — hidden in fullscreen */}
  {!state.itemFullscreen && (
  <div className="w-[280px] flex-shrink-0 border-r border-ih-border flex flex-col overflow-hidden relative">
  {itemFilterBarEl}
  {itemListEl}
  </div>
  )}

  {/* Column 3: Item Editor (flex-1, focal) or Inspection Details overview — always rendered */}
  <div className="flex-1 min-w-0 relative flex flex-col border-t-2 border-ih-primary">
  {/* Fullscreen toggle — object-scoped action (focuses the item editor); pinned
      to the pane top-right, outside the scroll area. Hidden in the property
      overview. Serves as the exit affordance while in fullscreen too. */}
  {state.activeView !== "property" && (
   <div className="absolute top-2.5 right-2.5 z-10">
   <FullscreenToggle active={state.itemFullscreen} onToggle={() => state.setItemFullscreen(!state.itemFullscreen)} />
   </div>
  )}
  <main className="flex-1 overflow-y-auto p-6">
  {topBannersEl}
  {state.activeView === "property" ? propertyOverviewEl : itemEditorEl}
  </main>
  </div>

  {/* Column 4: SideRail — hidden in fullscreen; collapsible otherwise */}
  {!state.itemFullscreen && (
   state.sideRailCollapsed ? (
   <div className="w-8 flex-shrink-0 border-l border-ih-border flex flex-col items-center pt-3">
    <IconButton
    aria-label={m.editor_route_expand_photo_rail()}
    onClick={() => state.setSideRailCollapsed(false)}
    size="sm"
    title={m.editor_route_expand_photo_rail()}
    >
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
     <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
    </svg>
    </IconButton>
   </div>
   ) : (
   <div className="relative flex-shrink-0">
    <IconButton
    aria-label={m.editor_route_collapse_photo_rail()}
    onClick={() => state.setSideRailCollapsed(true)}
    size="sm"
    className="absolute top-3 left-1 z-10 w-6 h-6"
    title={m.editor_route_collapse_photo_rail()}
    >
    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
     <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
    </svg>
    </IconButton>
    {sideRailEl}
   </div>
   )
  )}
  </>
  )}
  </div>

  {batchBarEl}

  {/* ------------------------------------------------------------ */}
  {/* Footer Bar */}
  {/* ------------------------------------------------------------ */}
  <FooterBar connected={presence.connected} status={presence.status} roster={presence.roster} />

  {toolsDockEl}
  </div>
  </>
  );
}
