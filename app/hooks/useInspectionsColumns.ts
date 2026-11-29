/**
 * Dashboard column visibility for the inspections list, split from
 * app/hooks/useInspectionsList.ts to keep that file under the file-size cap.
 *
 * Owns the persisted column choice (localStorage) and the two visibility
 * predicates. No inputs; the list hook calls it and returns its four names.
 */
import { useCallback, useEffect, useState } from "react";
import { DEFAULT_COLUMNS, ALWAYS_ON } from "~/lib/dashboard-schema";
import { useColumnPredicates } from "~/lib/dashboard-visible-columns";

export function useInspectionsColumns() {
  /* ---- Columns (persisted in localStorage) ---- */
  // The server cannot read localStorage, so the first render shows the defaults on both sides and the
  // stored choice is applied right after hydration (reading it during render disagrees with the HTML).
  const [visibleColumns, setVisibleColumns] = useState<string[]>(DEFAULT_COLUMNS);
  useEffect(() => {
    try {
      const parsed: unknown = JSON.parse(localStorage.getItem("oi.dashboard.columns") ?? "null");
      if (Array.isArray(parsed)) setVisibleColumns(parsed);
    } catch { /* fallback */ }
  }, []);

  // Two predicates, deliberately different: the popover offers what the user
  // chose, the rows draw what fits. See `useColumnPredicates` for why.
  const { isColumnVisible, isColumnRendered } = useColumnPredicates(visibleColumns);

  const toggleColumn = useCallback((id: string) => {
    if (ALWAYS_ON.has(id)) return;
    setVisibleColumns((prev) => {
      const next = prev.includes(id) ? prev.filter((c) => c !== id) : [...prev, id];
      try { localStorage.setItem("oi.dashboard.columns", JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }, []);

  const resetColumns = useCallback(() => {
    const def = DEFAULT_COLUMNS;
    setVisibleColumns(def);
    try { localStorage.setItem("oi.dashboard.columns", JSON.stringify(def)); } catch { /* ignore */ }
  }, []);

  return { isColumnVisible, isColumnRendered, toggleColumn, resetColumns };
}
