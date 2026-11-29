import { useState, useCallback } from "react";
import type { MutableRefObject } from "react";
import { findingKey } from "./findings/shared";
import { deleteSection, deleteItem, type Snapshot } from "../shared/structure-ops";
import { subtreeOf } from "../shared/template-hierarchy";

/** Impact data shown in the StructureDeleteModal — for a section OR a single item. */
export interface DeletePending {
  kind: "section" | "item";
  sectionId: string;
  /** Present only when kind === 'item'. */
  itemId?: string;
  title: string;
  impact: { items: number; ratings: number; notes: number; photos: number };
}

/** Options for the delete-impact hook: the live snapshot, the submitter, and the results map the tally reads. */
export interface UseStructureDeleteOptions {
    snapshotRef: MutableRefObject<Snapshot>;
    applyStructure: (next: Snapshot) => void;
    results: Record<string, unknown>;
    activeUnitId?: string | null;
}

/**
 * Delete-impact tally + StructureDeleteModal state for `useStructureEdit`.
 * Split out for line-count reasons; behaviour is unchanged — the tally
 * still reads the finding under the active unit (Phase U, Batch C2a) and
 * the modal still only fires the delete on confirm.
 */
export function useStructureDelete({
    snapshotRef,
    applyStructure,
    results,
    activeUnitId = null,
}: UseStructureDeleteOptions) {
    // StructureDeleteModal state — opened when a section/item delete fires.
    const [deletePending, setDeletePending] = useState<DeletePending | null>(null);

    // Tally rating/notes/photos for one item id within a section from live results.
    // Phase U (Batch C2a): read the finding under the ACTIVE unit. The bare-itemId
    // fallback is only consulted in the `_default` view (activeUnitId == null) —
    // under a real unit the bare key is ambiguous (two units share an itemId), so
    // it must never let one unit's impact shadow another. At activeUnitId == null
    // `findingKey(null, …)` === `_default:{sectionId}:{itemId}`, so the tally is
    // byte-identical to before this change.
    const itemImpact = useCallback(
      (sectionId: string, itemId: string) => {
        const ck = findingKey(activeUnitId, sectionId, itemId);
        const r = (results[ck] || (activeUnitId == null ? results[itemId] : undefined)) as
          | Record<string, unknown>
          | undefined;
        const ratings = (r as { rating?: unknown } | undefined)?.rating ? 1 : 0;
        const n = r?.notes;
        const notes = typeof n === "string" && n.trim() ? 1 : 0;
        const p = r?.photos;
        const photos = Array.isArray(p) ? p.length : 0;
        return { ratings, notes, photos };
      },
      [results, activeUnitId],
    );

    const handleDeleteSection = useCallback(
      (id: string) => {
        const sec = snapshotRef.current.sections.find((s) => s.id === id);
        if (!sec) return;
        const sectionItems = sec.items as Array<{ id: string }>;
        let ratings = 0;
        let notes = 0;
        let photos = 0;
        for (const item of sectionItems) {
          const i = itemImpact(id, item.id);
          ratings += i.ratings;
          notes += i.notes;
          photos += i.photos;
        }
        setDeletePending({
          kind: "section",
          sectionId: id,
          title: sec.title,
          impact: { items: sectionItems.length, ratings, notes, photos },
        });
      },
      [itemImpact],
    );

    const handleDeleteItem = useCallback(
      (sectionId: string, itemId: string) => {
        const sec = snapshotRef.current.sections.find((s) => s.id === sectionId);
        const items = (sec?.items ?? []) as Array<{ id: string; label: string }>;
        const item = items.find((it) => it.id === itemId);
        if (!item) return;
        // Deleting a parent takes its whole subtree with it, so the modal counts
        // the whole subtree: saying "1 item" while four go is the modal lying.
        const gone = subtreeOf(items, itemId);
        const impact = gone.reduce(
          (a, id) => { const i = itemImpact(sectionId, id); return { ...a, ratings: a.ratings + i.ratings, notes: a.notes + i.notes, photos: a.photos + i.photos }; },
          { items: gone.length, ratings: 0, notes: 0, photos: 0 },
        );
        setDeletePending({ kind: "item", sectionId, itemId, title: item.label, impact });
      },
      [itemImpact],
    );

    const confirmDelete = useCallback(() => {
      const pending = deletePending;
      setDeletePending(null);
      if (!pending) return;
      if (pending.kind === "item" && pending.itemId) {
        applyStructure(deleteItem(snapshotRef.current, pending.sectionId, pending.itemId));
      } else {
        applyStructure(deleteSection(snapshotRef.current, pending.sectionId));
      }
    }, [deletePending, applyStructure]);

    const cancelDelete = useCallback(() => {
      setDeletePending(null);
    }, []);
    return { deletePending, deleteSection: handleDeleteSection, deleteItem: handleDeleteItem, confirmDelete, cancelDelete };
}
