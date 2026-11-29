import { useState, useCallback, useMemo, useRef } from "react";
import { backfillLevelDescriptions, seedResultStubs } from "./inspection/helpers";
import type { InspectionContext } from "./inspection/helpers";
import { formatDate } from "../shared/format";
import { useInspectionProgress } from "./inspection/useInspectionProgress";
import { useInspectionNavigation } from "./inspection/useInspectionNavigation";
import { useInspectionSearch } from "./inspection/useInspectionSearch";
import { useInspectionBatch } from "./inspection/useInspectionBatch";
import { useInspectionUiState } from "./inspection/useInspectionUiState";
import { useInspectionResults } from "./inspection/useInspectionResults";
import { useInspectionRatings } from "./inspection/useInspectionRatings";
import type { Inspection, InspectionSchema, ResultMap, RatingLevel, SaveStatus, ActiveView, ItemFilter, SchemaSection, UseInspectionOptions } from "./inspection/types";
export type {
  RatingLevel,
  SchemaSection,
  Inspection,
  InspectionSchema,
  ResultMap,
  SaveStatus,
  ActiveView,
  ItemFilter,
  UseInspectionOptions,
} from "./inspection/types";


/* ------------------------------------------------------------------ */
/*  Hook                                                               */
/* ------------------------------------------------------------------ */

/**
 * The master inspection-editor state hook. Behavior-preserving decomposition
 * (Phase 4): this function OWNS all of the core state (useState/useRef/useEffect),
 * the derived nav values, and the result/rating helpers, then threads a single
 * shared `ctx` object (plain object — NO React Context provider) into the
 * composed Progress / Navigation / Search / Batch sub-hooks under
 * ./inspection/*. Each slice returns its methods/values; this hook assembles them
 * into the (unchanged) return object — same keys, order, and signatures as
 * before.
 *
 * The derived nav state (`currentSection` / `currentSectionItems` /
 * `currentSectionIdx`) is computed ONCE here and passed through `ctx`, so every
 * slice that branches on the current section reads the SAME values (no
 * recomputation, no divergence). Hook call order is fixed and unconditional;
 * every memo/callback dependency array is identical to the pre-split hook.
 */
export function useInspectionState(opts: UseInspectionOptions) {
  const locale = opts.locale;
  const [inspection, setInspection] = useState<Inspection>(
    opts.inspection as Inspection,
  );
  // Frozen at mount EXCEPT for structural edits, which optimistically replace
  // the section list via setSections so the rail / item list reflect an
  // add/rename/delete/move immediately (POST persistence + shouldRevalidate skip
  // mean no loader refresh otherwise). Item runtime data (ratings/notes) lives
  // in `results`, not on these section objects, so swapping structure here is safe.
  const [schema, setSchema] = useState<InspectionSchema>(opts.schema);
  const sections = schema.sections || [];
  const setSections = useCallback((next: SchemaSection[]) => {
    setSchema((s) => ({ ...s, sections: next }));
  }, []);

  // Phase U (Batch C1) — active per-unit scope (null = `_default` common scope).
  const activeUnitId = opts.activeUnitId ?? null;

  const [ratingLevels, setRatingLevels] = useState<RatingLevel[]>(() =>
    backfillLevelDescriptions(opts.ratingLevels || []),
  );
  const [results, setResults] = useState<ResultMap>(() =>
    seedResultStubs(sections, opts.results || {}, activeUnitId),
  );

  // Navigation state
  const [currentSectionIdx, setCurrentSectionIdx] = useState(0);
  const [activeItemId, setActiveItemId] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<ActiveView>("items");
  const [itemFullscreen, setItemFullscreen] = useState(false);
  const [sideRailCollapsed, setSideRailCollapsed] = useState(false);
  const [itemFilter, setItemFilter] = useState<ItemFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const [dirty, setDirty] = useState(false);

  // Batch mode
  const [batchMode, setBatchMode] = useState(false);
  const [batchSelected, setBatchSelected] = useState<Record<string, boolean>>(
    {},
  );

  const {
    speedMode,
    setSpeedMode,
    speedQueue,
    setSpeedQueue,
    speedCurrent,
    setSpeedCurrent,
    speedItemsRef,
    showCommentLibrary,
    setShowCommentLibrary,
    commentLibraryFilter,
    setCommentLibraryFilter,
    commentLibrarySearch,
    setCommentLibrarySearch,
    commentLibrarySelectedIdx,
    setCommentLibrarySelectedIdx,
    showPublishModal,
    setShowPublishModal,
    showCheatsheet,
    setShowCheatsheet,
    dockOpen,
    setDockOpen,
    burstCameraOpen,
    setBurstCameraOpen,
    burstCameraItemId,
    setBurstCameraItemId,
    sectionPickerOpen,
    setSectionPickerOpen,
    sectionPickerQuery,
    setSectionPickerQuery,
    sectionPickerIdx,
    setSectionPickerIdx,
    tagsByItem,
    setTagsByItem,
    publishedVersion,
    setPublishedVersion,
    isDesktop,
  } = useInspectionUiState();


  /* ---------------------------------------------------------------- */
  /*  Derived data                                                     */
  /* ---------------------------------------------------------------- */

  const currentSection = sections[currentSectionIdx] || null;
  const currentSectionItems = currentSection?.items || [];

  const activeItem = useMemo(() => {
    if (!activeItemId) return null;
    return currentSectionItems.find((i) => i.id === activeItemId) || null;
  }, [activeItemId, currentSectionItems]);

  // Result + rating helpers live in their own slices under ./inspection/
  // (same callbacks, same dependency arrays — only the owner moved).
  const { sectionIdForItem, fk, getResult, findItemById } = useInspectionResults({
    sections,
    results,
    activeUnitId,
  });
  const { severityForRatingId, getRatingColor, getRatingLabel } = useInspectionRatings(ratingLevels);

  /* ---------------------------------------------------------------- */
  /*  Shared context for the composed slices                           */
  /* ---------------------------------------------------------------- */

  // Single shared context: every slice sees the SAME live state + setters +
  // derived nav values + helpers. The nav values (`currentSection` /
  // `currentSectionItems` / `currentSectionIdx`) are computed once above and
  // passed through here so the slices never recompute or diverge.
  const ctx: InspectionContext = {
    inspection,
    schema,
    sections,
    ratingLevels,
    results,
    currentSectionIdx,
    setCurrentSectionIdx,
    currentSection,
    currentSectionItems,
    activeItemId,
    setActiveItemId,
    setActiveView,
    itemFilter,
    searchQuery,
    batchSelected,
    setBatchSelected,
    setBatchMode,
    sectionPickerQuery,
    setSectionPickerOpen,
    setSectionPickerQuery,
    setSectionPickerIdx,
    tagsByItem,
    getResult,
    severityForRatingId,
  };

  /* ---------------------------------------------------------------- */
  /*  Composed slices                                                  */
  /* ---------------------------------------------------------------- */

  const {
    progress,
    sectionProgress,
    sectionDefectCount,
    reportStats,
    overallStats,
  } = useInspectionProgress(ctx);

  const { selectSection, selectSectionById, navigateItem, advanceToNextUnrated } =
    useInspectionNavigation(ctx);

  const {
    searchNeedle,
    itemMatchesSearch,
    sectionMatchesSearch,
    itemPassesFilter,
    filterCounts,
  } = useInspectionSearch(ctx);

  const {
    toggleBatchSelect,
    batchSelectAll,
    selectedBatchCount,
    filteredSectionsForPicker,
    openSectionPicker,
    closeSectionPicker,
    pickSection,
    batchSelectRange,
  } = useInspectionBatch(ctx, selectSection);


  /* ---------------------------------------------------------------- */
  /*  Formatted date                                                   */
  /* ---------------------------------------------------------------- */

  const formattedDate = useMemo(() => {
    const d =
      inspection.date || inspection.scheduledDate || inspection.createdAt;
    if (!d) return "";
    // IA-92 — never `toLocaleDateString(undefined, …)` here: that reads the
    // RUNTIME default, which differs between the Workers server and the
    // visitor's browser, and the mismatch cost us hydration on every editor
    // load outside en-US.
    return formatDate(d as string, { locale });
  }, [inspection, locale]);

  return {
    // Core data
    inspection,
    setInspection,
    schema,
    sections,
    setSections,
    ratingLevels,
    setRatingLevels,
    results,
    setResults,

    // Navigation
    currentSectionIdx,
    setCurrentSectionIdx,
    currentSection,
    currentSectionItems,
    activeItemId,
    setActiveItemId,
    activeItem,
    activeView,
    setActiveView,
    itemFullscreen,
    setItemFullscreen,
    sideRailCollapsed,
    setSideRailCollapsed,
    itemFilter,
    setItemFilter,
    selectSection,
    selectSectionById,
    navigateItem,
    advanceToNextUnrated,

    // Search
    searchQuery,
    setSearchQuery,
    searchNeedle,
    itemMatchesSearch,
    sectionMatchesSearch,

    // Filter
    itemPassesFilter,
    filterCounts,

    // Batch
    batchMode,
    setBatchMode,
    batchSelected,
    setBatchSelected,
    toggleBatchSelect,
    batchSelectAll,
    batchSelectRange,
    selectedBatchCount,

    // Speed mode
    speedMode,
    setSpeedMode,
    speedQueue,
    setSpeedQueue,
    speedCurrent,
    setSpeedCurrent,
    speedItemsRef,

    // Comment library
    showCommentLibrary,
    setShowCommentLibrary,
    commentLibraryFilter,
    setCommentLibraryFilter,
    commentLibrarySearch,
    setCommentLibrarySearch,
    commentLibrarySelectedIdx,
    setCommentLibrarySelectedIdx,

    // Section picker
    sectionPickerOpen,
    setSectionPickerOpen,
    sectionPickerQuery,
    setSectionPickerQuery,
    sectionPickerIdx,
    setSectionPickerIdx,
    filteredSectionsForPicker,
    openSectionPicker,
    closeSectionPicker,
    pickSection,

    // UI panels
    showPublishModal,
    setShowPublishModal,
    showCheatsheet,
    setShowCheatsheet,
    dockOpen,
    setDockOpen,
    burstCameraOpen,
    setBurstCameraOpen,
    burstCameraItemId,
    setBurstCameraItemId,

    // Tags
    tagsByItem,
    setTagsByItem,

    // Published version
    publishedVersion,
    setPublishedVersion,

    // Save state
    saveStatus,
    setSaveStatus,
    dirty,
    setDirty,

    // Desktop detection
    isDesktop,

    // Result helpers
    getResult,
    findItemById,
    sectionIdForItem,
    fk,
    severityForRatingId,
    getRatingColor,
    getRatingLabel,

    // Progress
    progress,
    sectionProgress,
    sectionDefectCount,
    reportStats,
    overallStats,

    // Misc
    formattedDate,
  };
}


