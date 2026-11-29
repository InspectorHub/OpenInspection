/**
 * Dashboard list state for the inspections page, split from
 * app/routes/inspections.tsx to keep that file under the file-size cap.
 *
 * Owns the filter / search / columns / selection / pagination state and
 * every memo derived from it, including the batch-delete wiring.
 * The route keeps the loader data, the session and the row renderer.
 */
import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { useSearchParams } from "react-router";
import {
  INSPECTION_FILTERS,
  TABS,
  BUCKET_META,
  PAGE_SIZE,
  type Inspection,
  type FilterId,
  type TabKey,
} from "~/lib/dashboard-schema";
import { matchesFilter, matchesWorkflow, statFocusIds, isStatFocus, shouldShowListControls, type StatFocus } from "~/lib/dashboard-filters";
import { dedupeBucketMembership } from "~/lib/dashboard-buckets";
import { useInspectionsSearch } from "./useInspectionsSearch";
import { useInspectionsColumns } from "./useInspectionsColumns";
import { useBatchDelete } from "./useBatchDelete";

/**
 * @param loadedBuckets the loader buckets as loaded (before hiding).
 */
export function useInspectionsList({ loadedBuckets }: { loadedBuckets: Record<string, Inspection[]> }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const presentIds = useMemo(() => new Set(Object.values(loadedBuckets).flatMap((items) => (items as Inspection[]).map((i) => i.id))), [loadedBuckets]);
  const { deleteMany, busy: deleting, hiddenIds, failures: deleteFailures, dismissFailures } = useBatchDelete(
    presentIds,
    (failedIds) => setSelectedIds((prev) => new Set([...prev].filter((id) => failedIds.has(id)))),
  );
  const addressOf = useMemo(
    () => new Map(Object.values(loadedBuckets).flatMap((items) => (items as Inspection[]).map((i) => [i.id, i.address || i.propertyAddress || null] as const))),
    [loadedBuckets],
  );
  const buckets = useMemo(() => {
    if (hiddenIds.size === 0) return loadedBuckets;
    return Object.fromEntries(
      Object.entries(loadedBuckets).map(([key, items]) => [key, (items as Inspection[]).filter((i) => !hiddenIds.has(i.id))]),
    ) as typeof loadedBuckets;
  }, [loadedBuckets, hiddenIds]);


  /* ---- State ---- */
  // Workflow tab is derived from the URL (two-way sync — mirrors usePagination).
  // Unknown/absent ?workflow values fall back to "all" rather than crashing, so
  // the sidebar can deep-link a tab (#111) and refresh/back preserve it.
  const rawWorkflow = searchParams.get("workflow");
  const activeTab: TabKey = TABS.some((t) => t.key === rawWorkflow)
    ? (rawWorkflow as TabKey)
    : "all";
  // #90 — a stat card drives the list through `?focus=`, not `?workflow=`:
  // none of the four is a workflow tab. Unknown values mean no focus.
  const rawFocus = searchParams.get("focus");
  const activeFocus: StatFocus | null = isStatFocus(rawFocus) ? rawFocus : null;
  const [activeFilter, setActiveFilter] = useState<FilterId>("all");
  const [activeTagFilter, setActiveTagFilter] = useState("");
  const [collapsedBuckets, setCollapsedBuckets] = useState<Set<string>>(new Set());
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const columnsBtnRef = useRef<HTMLButtonElement>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [visiblePage, setVisiblePage] = useState(1);
  const sentinelRef = useRef<HTMLDivElement>(null);

  const { searchFetcher, serverResults, serverHasMore, handleSearchLoadMore } =
    useInspectionsSearch({ searchQuery, hiddenIds });

  const { isColumnVisible, isColumnRendered, toggleColumn, resetColumns } = useInspectionsColumns();

  /* ---- Filters modal state ---- */
  const [filterDateFrom, setFilterDateFrom] = useState("");
  const [filterDateTo, setFilterDateTo] = useState("");
  const [filterAgentId, setFilterAgentId] = useState("");

  /* ---- Dedup'd all inspections ---- */
  const allInspections = useMemo(() => {
    const seen = new Set<string>();
    const out: Inspection[] = [];
    for (const items of Object.values(buckets)) {
      for (const i of items) {
        if (!seen.has(i.id)) { seen.add(i.id); out.push(i); }
      }
    }
    return out;
  }, [buckets]);

  /* ---- Stat-card sets ---- */
  // #90 — the card's number and the list its link opens are ONE set read twice.
  // Declared above the compound filter, which reads it during the same render.
  const focusSets = useMemo(() => statFocusIds(buckets, allInspections), [buckets, allInspections]);

  /* ---- Compound filter ---- */
  const filteredInspections = useMemo(() => {
    const now = new Date();
    return allInspections.filter((insp) => {
      // Workflow tab
      if (!matchesWorkflow(insp, activeTab)) return false;
      // Stat card — membership in the set the card counted, nothing derived.
      if (activeFocus && !focusSets[activeFocus].has(insp.id)) return false;
      // Time filter
      if (activeFilter !== "all" && !matchesFilter(insp, activeFilter, now)) return false;
      // Filters modal: date range
      if (filterDateFrom && (!insp.date || insp.date < filterDateFrom)) return false;
      if (filterDateTo && (!insp.date || insp.date > filterDateTo)) return false;
      // Filters modal: agent
      if (filterAgentId && insp.agentId !== filterAgentId) return false;
      // Tag filter
      if (activeTagFilter) {
        const ids = Array.isArray(insp.tagIds) ? insp.tagIds : [];
        if (!ids.includes(activeTagFilter)) return false;
      }
      // Search
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        const haystack = [
          insp.address, insp.propertyAddress, insp.clientName, insp.clientEmail, insp.id,
        ].filter(Boolean).join(" ").toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    }).sort((a, b) => {
      const da = a.date ? new Date(a.date).getTime() : 0;
      const db = b.date ? new Date(b.date).getTime() : 0;
      return da - db;
    });
  }, [allInspections, activeTab, activeFocus, focusSets, activeFilter, activeTagFilter, filterDateFrom, filterDateTo, filterAgentId, searchQuery]);

  /* ---- Bucket-mode filtered (for grouped view) ---- */
  const filteredBuckets = useMemo(() => {
    // A focused list is FLAT: "Upcoming" spans three buckets, and regrouping the
    // answer into the buckets the card just merged answers a different question.
    const useFlat = activeFocus !== null || activeFilter !== "all" || searchQuery || activeTagFilter || filterDateFrom || filterDateTo || filterAgentId;
    if (useFlat) return null; // signals flat mode
    const result: Record<string, Inspection[]> = {};
    for (const [key, items] of Object.entries(buckets)) {
      const f = items.filter((i) => matchesWorkflow(i, activeTab));
      if (f.length > 0) result[key] = f;
    }
    // The payload's buckets overlap on purpose — the stat cards read them as
    // separate lenses — but the list showed one inspection as two rows.
    return dedupeBucketMembership(result);
  }, [buckets, activeTab, activeFocus, activeFilter, searchQuery, activeTagFilter, filterDateFrom, filterDateTo, filterAgentId]);

  /* ---- Paginated list for flat mode ---- */
  const paginatedList = useMemo(() => {
    return filteredInspections.slice(0, visiblePage * PAGE_SIZE);
  }, [filteredInspections, visiblePage]);

  const hasMore = paginatedList.length < filteredInspections.length;

  /* ---- Infinite scroll via IntersectionObserver ---- */
  useEffect(() => {
    if (!sentinelRef.current || !hasMore) return;
    const obs = new IntersectionObserver((entries) => {
      if (entries[0]?.isIntersecting) setVisiblePage((p) => p + 1);
    }, { rootMargin: "200px" });
    obs.observe(sentinelRef.current);
    return () => obs.disconnect();
  }, [hasMore]);

  // Reset page when filters change
  useEffect(() => { setVisiblePage(1); }, [activeTab, activeFilter, activeTagFilter, searchQuery, filterDateFrom, filterDateTo, filterAgentId]);

  /* ---- Stats ---- */
  const counts = useMemo(() => ({
    upcoming: focusSets.upcoming.size,
    inProgress: focusSets.in_progress.size,
    needsAttention: focusSets.needs_attention.size,
    recent: focusSets.recent.size,
  }), [focusSets]);

  /* ---- Filter counts for the time-filter strip ---- */
  const filterCounts = useMemo(() => {
    const now = new Date();
    const out: Record<string, number> = { all: allInspections.length };
    for (const f of INSPECTION_FILTERS) {
      if (f.id === "all") continue;
      out[f.id] = allInspections.filter((i) => matchesFilter(i, f.id, now)).length;
    }
    return out;
  }, [allInspections]);

  /* ---- Tab counts for workflow tabs ---- */
  const tabCounts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const t of TABS) {
      out[t.key] = allInspections.filter((i) => matchesWorkflow(i, t.key)).length;
    }
    return out;
  }, [allInspections]);

  /* ---- Bucket toggle ---- */
  const toggleBucket = (key: string) =>
    setCollapsedBuckets((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });

  /* ---- Batch select ---- */
  const toggleSelect = (id: string) =>
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });

  const selectAll = () => {
    const ids = filteredInspections.map((i) => i.id);
    setSelectedIds(new Set(ids));
  };

  const clearSelection = () => setSelectedIds(new Set());

  /* ---- CSV export ---- */
  const exportCsv = useCallback(() => {
    const rows = filteredInspections;
    if (rows.length === 0) return;
    // `price` is integer cents (the P-4 chain, resolved server-side — IA-131).
    // The column is named for the unit rather than converted, so a spreadsheet
    // never has to guess which one it got.
    const header = ["ID", "Address", "Client", "Date", "Status", "Payment", "Agent", "Price (cents)"];
    const csvRows = [
      header.join(","),
      ...rows.map((i) =>
        [
          i.id,
          `"${(i.address || i.propertyAddress || "").replace(/"/g, '""')}"`,
          `"${(i.clientName || "").replace(/"/g, '""')}"`,
          i.date || "",
          i.status,
          i.paymentStatus || "",
          `"${(i.agentName || "").replace(/"/g, '""')}"`,
          i.price != null ? String(i.price) : "",
        ].join(","),
      ),
    ];
    const blob = new Blob([csvRows.join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `inspections-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [filteredInspections]);


  const totalFiltered = filteredBuckets
    ? Object.values(filteredBuckets).flat().length
    : filteredInspections.length;

  // Everything that can narrow the list — read by the empty state to tell
  // "nothing here" from "nothing matching", and cleared as a set below.
  const listFilterState = {
    tab: activeTab,
    focus: activeFocus ?? "",
    timeFilter: activeFilter,
    tagId: activeTagFilter,
    dateFrom: filterDateFrom,
    dateTo: filterDateTo,
    agentId: filterAgentId,
    search: searchQuery,
  };

  // Every list control below is furniture for a busy workspace — four stat
  // cards reading 0, two rows of seventeen filter chips, a search box, Filters,
  // Columns — and a new operator walked past all of it to reach a card telling
  // them to create their first inspection. Nothing is removed from the product;
  // it returns the moment there is a list worth narrowing. Where that line is
  // drawn, and why it is not `=== 0`, is at shouldShowListControls.
  const listTooShortToNarrow = !shouldShowListControls(allInspections.length, listFilterState);

  // The workflow tab and the stat-card focus live in the URL, not in state — ONE
  // writer for both, because two setSearchParams calls in a tick each start from
  // the same `prev` and the second puts the first one back.
  //   replace:true so flips don't pollute browser history;
  //   preventScrollReset keeps the list scroll position on switch.
  function setUrlFilters(patch: Record<string, string | null>) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      for (const [k, v] of Object.entries(patch)) { if (v) next.set(k, v); else next.delete(k); }
      return next;
    }, { replace: true, preventScrollReset: true });
  }

  const setWorkflowTab = (id: string) => setUrlFilters({ workflow: id === "all" ? null : id });

  function clearAllFilters() {
    setActiveFilter("all");
    setActiveTagFilter("");
    setSearchQuery("");
    setFilterDateFrom("");
    setFilterDateTo("");
    setFilterAgentId("");
    setUrlFilters({ workflow: null, focus: null });
  }

  // #111: tenant slug for the public report deep-link (Published tab). Available

  return {
    activeTab,
    activeFocus,
    activeFilter,
    setActiveFilter,
    activeTagFilter,
    setActiveTagFilter,
    collapsedBuckets,
    toggleBucket,
    filtersOpen,
    setFiltersOpen,
    columnsOpen,
    setColumnsOpen,
    columnsBtnRef,
    searchQuery,
    setSearchQuery,
    selectedIds,
    toggleSelect,
    selectAll,
    clearSelection,
    serverResults,
    serverHasMore,
    searchFetcher,
    isColumnVisible,
    isColumnRendered,
    toggleColumn,
    resetColumns,
    filterDateFrom,
    setFilterDateFrom,
    filterDateTo,
    setFilterDateTo,
    filterAgentId,
    setFilterAgentId,
    allInspections,
    focusSets,
    filteredInspections,
    filteredBuckets,
    paginatedList,
    hasMore,
    sentinelRef,
    counts,
    filterCounts,
    tabCounts,
    exportCsv,
    handleSearchLoadMore,
    totalFiltered,
    listFilterState,
    listTooShortToNarrow,
    setWorkflowTab,
    clearAllFilters,
    deleteMany,
    deleting,
    deleteFailures,
    dismissFailures,
    addressOf,
  };
}

export type InspectionsListState = ReturnType<typeof useInspectionsList>;
