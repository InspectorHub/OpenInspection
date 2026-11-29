/*
 * The commercial per-unit scope: the unit list and mode, the manager /
 * cost-items drawer state, and the scope loader that fetches a unit's
 * slice when the inspector switches scope.
 */
import { useState, useCallback, useEffect } from "react";
import type { EditorData } from "../data-source";
import { useInspectionState } from "../hooks/useInspection";
import { useScopeLoader } from "../hooks/useScopeLoader";
import { type UnitScopeRow } from "../components/editor/BreadcrumbDropdown";
import type { ResultMap } from "../hooks/useInspection";

export function useEditorUnits(ctx: {
  data: EditorData;
  state: ReturnType<typeof useInspectionState>;
  collabSynced: boolean;
  activeUnitId: string | null;
  setActiveUnitId: (v: string | null) => void;
}) {
  const { data, state, collabSynced, activeUnitId, setActiveUnitId } = ctx;
  /* ---------------------------------------------------------------- */
  /* Commercial PCA Phase U (Batch C2b) — per-unit scope switcher + manager */
  /* ---------------------------------------------------------------- */

  const units = (data.units ?? []) as UnitScopeRow[];
  const unitInspectionMode = data.unitInspectionMode ?? "tagged";
  const isPerUnit = unitInspectionMode === "per_unit";
  const [unitsManagerOpen, setUnitsManagerOpen] = useState(false);

  // Only 'commercial' inspections expose the units surface (same gate as the PCA
  // narrative panel). Residential editors never see the switcher/manager, so they
  // render byte-identically to before.
  const showUnitsSurface = (data.inspection as Record<string, unknown>).propertyType === "commercial";

  // Commercial PCA Phase C Task 13b — Cost Items drawer (Opinion of Cost /
  // ASTM E2018 Table 1). Same commercial-only gate as the units surface;
  // self-loads its data on open via CostItemsHost, so it doesn't need
  // anything threaded through the (already very large) inspection-edit loader.
  const [costItemsOpen, setCostItemsOpen] = useState(false);

  // Scope switch is fetch-if-missing, tracked in useScopeLoader (which owns the
  // merged/in-flight bookkeeping + the overlapping-load race). This wrapper
  // just also sets the active-unit UI state.
  const mergeScopeSlice = useCallback(
   (slice: ResultMap) => state.setResults((prev) => ({ ...prev, ...slice })),
   [state.setResults],
  );
  const loadScope = useScopeLoader({
   inspectionId: String(state.inspection.id),
   collabSynced,
   onSlice: mergeScopeSlice,
  });
  const requestScope = useCallback(
   (unitId: string | null) => {
    setActiveUnitId(unitId);
    loadScope(unitId);
   },
   [loadScope],
  );

  // After any units mutation lands the switcher / manager / progress must refresh
  // from the loader: UnitsManager asks the data source to reload on every accepted
  // write (POST submissions skip revalidation via shouldRevalidate).

  // If the active unit was deleted (or the inspection left per_unit mode), fall
  // back to the common scope so reads never point at a vanished unit.
  useEffect(() => {
   if (activeUnitId == null) return;
   if (!isPerUnit || !units.some((u) => u.id === activeUnitId)) {
    setActiveUnitId(null);
   }
  }, [activeUnitId, isPerUnit, units]);
  return {
    units, unitInspectionMode, isPerUnit, unitsManagerOpen, setUnitsManagerOpen, showUnitsSurface,
    costItemsOpen, setCostItemsOpen, requestScope,
  };
}
