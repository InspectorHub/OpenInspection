/**
 * Result-read helpers for the inspection-editor state hook.
 *
 * Split out of `../useInspection.ts` (file-size cap): the section/item
 * lookups and the composite-key result reader. Same callbacks, same
 * dependency arrays — only the owner moved.
 */

import { useCallback } from "react";
import { findingKey } from "../findings/shared";
import type { ResultMap, SchemaItem, SchemaSection } from "./types";

/** The result-read slice of `useInspectionState`. */
export function useInspectionResults(args: {
  sections: SchemaSection[];
  results: ResultMap;
  activeUnitId: string | null;
}) {
  const { sections, results, activeUnitId } = args;

/** Look up the sectionId that owns an itemId */
const sectionIdForItem = useCallback(
  (itemId: string): string | null => {
    for (const sec of sections) {
      if ((sec.items || []).some((it) => it.id === itemId)) return sec.id;
    }
    return null;
  },
  [sections],
);

/** Build a composite finding key for an itemId in the ACTIVE unit scope.
 *  Phase U: `activeUnitId == null` → the `_default` common key (byte-identical
 *  to before); a non-null unit keys that unit's finding. */
const fk = useCallback(
  (itemId: string): string => {
    const sid = sectionIdForItem(itemId);
    return sid ? findingKey(activeUnitId, sid, itemId) : itemId;
  },
  [sectionIdForItem, activeUnitId],
);

/**
 * Read a result entry with composite-key-first fallback. Phase U: the
 * composite key resolves under the ACTIVE unit (`findingKey(activeUnitId,…)`).
 * The bare-itemId fallback is only used in the `_default` view — in per-unit
 * mode two units share an itemId, so the bare key is ambiguous and must never
 * let one unit shadow another.
 */
const getResult = useCallback(
  (itemId: string, sectionId?: string): Record<string, unknown> => {
    const sid = sectionId || sectionIdForItem(itemId);
    if (sid) {
      const ck = findingKey(activeUnitId, sid, itemId);
      if (results[ck]) return results[ck];
    }
    if (activeUnitId == null) return results[itemId] || {};
    return {};
  },
  [results, sectionIdForItem, activeUnitId],
);

/** Find an item by id across all sections */
const findItemById = useCallback(
  (itemId: string): SchemaItem | null => {
    for (const sec of sections) {
      const found = (sec.items || []).find((it) => it.id === itemId);
      if (found) return found;
    }
    return null;
  },
  [sections],
);

  return { sectionIdForItem, fk, getResult, findItemById };
}
