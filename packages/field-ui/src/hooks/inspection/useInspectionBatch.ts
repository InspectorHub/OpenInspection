import { useCallback, useMemo } from "react";
import { rangeIds } from "../../shared/batch-range";
import type { InspectionContext } from "./helpers";

/**
 * Batch + section-picker slice: multi-select toggles (with shift-range),
 * select-all, the selected count, and the "G then S" section picker
 * (filter/open/close/pick). `pickSection` calls Navigation's `selectSection`,
 * threaded in as `selectSection` so the two slices stay in lockstep without a
 * shared React Context. Same memo/callback deps as the original monolithic hook.
 */
export function useInspectionBatch(
  ctx: InspectionContext,
  selectSection: (idx: number) => void,
) {
  const {
    sections,
    currentSectionItems,
    batchSelected,
    setBatchSelected,
    sectionPickerQuery,
    setSectionPickerOpen,
    setSectionPickerQuery,
    setSectionPickerIdx,
  } = ctx;

  /* -------------------------------- batch --------------------------------- */

  // Single-item toggle. Shift-click range-select is the separate canonical
  // path (`batchSelectRange` / `packages/field-ui/src/shared/batch-range.ts`), driven by ItemList's own
  // last-clicked ref — there is intentionally no range branch here.
  const toggleBatchSelect = useCallback(
    (itemId: string) => {
      setBatchSelected((prev) => ({ ...prev, [itemId]: !prev[itemId] }));
    },
    [setBatchSelected],
  );

  const batchSelectAll = useCallback(() => {
    const next: Record<string, boolean> = {};
    for (const item of currentSectionItems) {
      next[item.id] = true;
    }
    setBatchSelected(next);
  }, [currentSectionItems]);

  const selectedBatchCount = useMemo(
    () => Object.values(batchSelected).filter(Boolean).length,
    [batchSelected],
  );

  /* ---------------------------- section picker ---------------------------- */

  const filteredSectionsForPicker = useMemo(() => {
    const q = (sectionPickerQuery || "").toLowerCase().trim();
    const src = sections.map((s, idx) => ({
      idx,
      title: s.title || s.name || `#${idx}`,
    }));
    if (!q) return src;
    return src.filter((s) => s.title.toLowerCase().includes(q));
  }, [sections, sectionPickerQuery]);

  const openSectionPicker = useCallback(() => {
    setSectionPickerOpen(true);
    setSectionPickerQuery("");
    setSectionPickerIdx(0);
    requestAnimationFrame(() => {
      const input = document.getElementById("section-picker-input");
      input?.focus();
    });
  }, []);

  const closeSectionPicker = useCallback(() => {
    setSectionPickerOpen(false);
    setSectionPickerQuery("");
    setSectionPickerIdx(0);
  }, []);

  const pickSection = useCallback(
    (idx: number) => {
      selectSection(idx);
      closeSectionPicker();
    },
    [selectSection, closeSectionPicker],
  );

  /** Merge every item in the inclusive range [fromId, toId] into batchSelected. */
  const batchSelectRange = useCallback((fromId: string, toId: string) => {
    const ids = rangeIds(currentSectionItems.map(it => it.id), fromId, toId);
    if (ids.length === 0) return;
    setBatchSelected(prev => { const next = { ...prev }; for (const id of ids) next[id] = true; return next; });
  }, [currentSectionItems]);

  return {
    toggleBatchSelect,
    batchSelectAll,
    batchSelectRange,
    selectedBatchCount,
    filteredSectionsForPicker,
    openSectionPicker,
    closeSectionPicker,
    pickSection,
  };
}
