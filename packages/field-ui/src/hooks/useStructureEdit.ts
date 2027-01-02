import { useState, useCallback, useEffect, useRef } from "react";
import { useStructureDelete } from "./useStructureDelete";
import {
  addSection, duplicateSection, moveSection, reorderSection, renameSection,
  addItem, duplicateItem, moveItem, renameItem, addItemAttributes,
  type AddedItemAttribute,
} from "../shared/structure-ops";
import { isIgnored } from "../context";
import type { Snapshot, ItemType } from "../shared/structure-ops";
import { useLatestWinsCommand } from "./useLatestWinsCommand";
import { useRestructureSubmit } from "./useRestructureSubmit";
import { m } from "../i18n";
import type {
  AddItemPending, SaveTemplatePending, UseStructureEditOptions,
  UseStructureEditReturn,
} from "./use-structure-edit-types";

export type {
  UseStructureEditOptions, UseStructureEditReturn,
} from "./use-structure-edit-types";


/**
 * D8 — structural section editing wiring.
 *
 * Holds the snapshot ref + the restructure runner + all section CRUD handlers
 * (add / duplicate / delete / move) and the two modal state pieces
 * (StructureDeleteModal and the "Add section" title prompt).
 *
 * Extracted from inspection-edit.tsx to keep it below the file-size ratchet
 * and to make the pattern reusable for upcoming item-level structural ops.
 */
export function useStructureEdit({
  inspectionId,
  rawSnapshot,
  collabEditing,
  results,
  templateId,
  reportId = null,
  activeUnitId = null,
  onApply,
}: UseStructureEditOptions): UseStructureEditReturn {
  // Hold the RAW snapshot in a ref so ops always operate on a clean
  // TemplateSchemaV2 object. Updated when loaderData refreshes after each
  // applyStructure revalidation.
  const snapshotRef = useRef<Snapshot>(rawSnapshot as Snapshot);
  // The last snapshot the server acknowledged. The optimistic ref can
  // run ahead of it after a failed write; a retry must submit again
  // instead of reading its own optimism as already-saved.
  const acknowledgedRef = useRef<Snapshot>(rawSnapshot as Snapshot);
  const applySeqRef = useRef(0);
  useEffect(() => {
    snapshotRef.current = rawSnapshot as Snapshot;
    acknowledgedRef.current = rawSnapshot as Snapshot;
  }, [rawSnapshot]);

  // Restructure replaces the whole snapshot, so the NEWEST must win (one in flight, only the newest queued).
  // Saving to a template is a separate one-shot write on its own channel: neither cancels the other.
  const submitRestructure = useRestructureSubmit(inspectionId);
  // Template saves are whole-snapshot writes too: newest wins on their own
  // channel; an awaited save resolves with the final result, never ignored.
  // Back and new are separate channels: a queued back-save must never
  // be superseded by a new-template fork (or the reverse), and an
  // awaited caller resolves from its own mode's result.
  const { submit: saveTemplateBack } = useLatestWinsCommand(inspectionId);
  const { submit: saveTemplateNew } = useLatestWinsCommand(inspectionId);
  // Additive template saves get their own channel AND a serial chain:
  // each payload carries only its own definitions, so latest-wins
  // replacement would silently drop a queued addition, and a manual
  // whole-snapshot save must not supersede one either.
  const { submit: saveTemplateAdditive } = useLatestWinsCommand(inspectionId);
  const templateSaveChainRef = useRef<Promise<unknown>>(Promise.resolve());
  const templateSaveBusyRef = useRef(0);
  // Serial template writes; an idle chain dispatches synchronously
  // so a lone save is on the wire in the same frame as before.
  const enqueueTemplateSave = useCallback(
    <T,>(task: () => Promise<T>): Promise<T> => {
      templateSaveBusyRef.current += 1;
      const run = templateSaveBusyRef.current === 1
        ? task()
        : templateSaveChainRef.current.then(task, task);
      templateSaveChainRef.current = run.then(
        () => { templateSaveBusyRef.current -= 1; },
        () => { templateSaveBusyRef.current -= 1; },
      );
      return run;
    }, []);
  // Additive definitions whose template save failed, retained for the
  // next add-attributes attempt: the item definition may already be
  // persisted, and losing the pending template half would strand it.
  const pendingAdditiveRef = useRef<Array<{
    scope: string; sectionId: string; itemId: string;
    attributes: AddedItemAttribute[];
  }>>([]);

  // Kept in a ref so applyStructure's identity is stable even though the caller
  // passes a fresh onApply closure each render.
  const onApplyRef = useRef(onApply);
  onApplyRef.current = onApply;

  const applyStructure = useCallback(
    async (next: Snapshot): Promise<boolean> => {
      // Optimistic display refresh (see UseStructureEditOptions.onApply).
      onApplyRef.current?.(next);
      // Advance the ref optimistically so a second structural op fired before
      // the action→revalidation round-trip composes on top of this change.
      // The PATCH replaces the whole snapshot (last-write-wins); without this,
      // chained edits (e.g. "Add section" then a quick "Move up") would each
      // recompute from the pre-first-op snapshot and silently drop the first.
      // The rawSnapshot effect reconciles back to server truth on revalidation.
      snapshotRef.current = next;
      const seq = ++applySeqRef.current;
      const result = await submitRestructure({
        type: "restructure", snapshot: next, collab: collabEditing,
        ...(reportId ? { reportId } : {}),
      }, { awaitFinal: true });
      // Superseded resolves with the final write's result, so true means
      // the document (this edit composed in) landed; ignored = abandoned.
      const landed = !isIgnored(result) && result.ok;
      // Only the newest apply may move the acknowledged snapshot: an
      // older awaitFinal caller resuming late must not rewind it.
      if (landed && seq === applySeqRef.current) {
        acknowledgedRef.current = next;
      }
      return landed;
    },
    [submitRestructure, collabEditing, reportId],
  );

  // Delete-impact tally + StructureDeleteModal state lives in
  // `./useStructureDelete.ts` (same return shape as before).
  const { deletePending, deleteSection: handleDeleteSection, deleteItem: handleDeleteItem, confirmDelete, cancelDelete } = useStructureDelete({
    snapshotRef,
    applyStructure,
    results,
    activeUnitId,
  });


  // "Add section" title prompt state.
  const [addSectionPromptOpen, setAddSectionPromptOpen] = useState(false);
  const [addSectionTitle, setAddSectionTitle] = useState("");

  const openAddSectionPrompt = useCallback(() => {
    setAddSectionTitle("");
    setAddSectionPromptOpen(true);
  }, []);

  const closeAddSectionPrompt = useCallback(() => {
    setAddSectionPromptOpen(false);
  }, []);

  const submitAddSection = useCallback(() => {
    const title = addSectionTitle.trim() || m.helper_structure_new_section_default();
    setAddSectionPromptOpen(false);
    setAddSectionTitle("");
    applyStructure(addSection(snapshotRef.current, title));
  }, [addSectionTitle, applyStructure]);

  const handleDuplicateSection = useCallback(
    (id: string) => {
      applyStructure(duplicateSection(snapshotRef.current, id));
    },
    [applyStructure],
  );

  const handleMoveSection = useCallback(
    (id: string, dir: -1 | 1) => {
      applyStructure(moveSection(snapshotRef.current, id, dir));
    },
    [applyStructure],
  );

  const handleReorderSection = useCallback(
    (fromId: string, toId: string) => {
      applyStructure(reorderSection(snapshotRef.current, fromId, toId));
    },
    [applyStructure],
  );

  const handleRenameSection = useCallback(
    (id: string, title: string) => {
      applyStructure(renameSection(snapshotRef.current, id, title));
    },
    [applyStructure],
  );

  // ── Item-level handlers (mirror the section ones over the item ops) ──────────
  const handleDuplicateItem = useCallback(
    (sectionId: string, itemId: string) => {
      applyStructure(duplicateItem(snapshotRef.current, sectionId, itemId));
    },
    [applyStructure],
  );

  const handleMoveItem = useCallback(
    (sectionId: string, itemId: string, dir: -1 | 1) => {
      applyStructure(moveItem(snapshotRef.current, sectionId, itemId, dir));
    },
    [applyStructure],
  );

  const handleRenameItem = useCallback(
    (sectionId: string, itemId: string, label: string) => {
      applyStructure(renameItem(snapshotRef.current, sectionId, itemId, label));
    },
    [applyStructure],
  );

  // "Add item" type-picker state.
  const [addItemPending, setAddItemPending] = useState<AddItemPending | null>(null);

  const openAddItemPrompt = useCallback((sectionId: string) => {
    setAddItemPending({ sectionId });
  }, []);

  const closeAddItemPrompt = useCallback(() => {
    setAddItemPending(null);
  }, []);

  const submitAddItem = useCallback(
    (label: string, type: ItemType) => {
      const pending = addItemPending;
      setAddItemPending(null);
      if (!pending) return;
      const clean = label.trim() || m.helper_structure_new_item_default();
      applyStructure(addItem(snapshotRef.current, pending.sectionId, clean, type));
    },
    [addItemPending, applyStructure],
  );

  const handleAddItemAttributes = useCallback(
    async (
      sectionId: string,
      itemId: string,
      names: readonly string[],
      addToTemplate: boolean,
    ): Promise<AddedItemAttribute[] | null> => {
      const added = addItemAttributes(snapshotRef.current, sectionId, itemId, names);
      if (!added) return null;
      // Submit when the snapshot changed OR when the optimistic ref
      // holds definitions the server never acknowledged (a failed
      // earlier attempt): the retry must persist them, not skip.
      if (added.snapshot !== acknowledgedRef.current) {
        const landed = await applyStructure(added.snapshot);
        if (!landed) return null;
      }
      if (addToTemplate) {
        if (!templateId) return null;
        // Scope and snapshot are captured now: a queued task that
        // runs after the editor moves to another inspection/template
        // must still write to the destination it was confirmed for,
        // and retained failures from another scope never ride along.
        const scope = JSON.stringify([inspectionId, templateId]);
        const snapshotAtCall = snapshotRef.current;
        const current = { scope, sectionId, itemId, attributes: added.attributes };
        const task = async (): Promise<boolean> => {
          // Retry retained failures together with this addition,
          // merged per item so a retry of the same definitions is
          // one save, not a duplicate.
          const groups = new Map<string, {
            scope: string; sectionId: string; itemId: string;
            attributes: AddedItemAttribute[];
          }>();
          for (const group of [...pendingAdditiveRef.current.filter(
            (held) => held.scope === scope),
            ...(current.attributes.length > 0 ? [current] : [])]) {
            const key = JSON.stringify([group.sectionId, group.itemId]);
            const held = groups.get(key) ?? {
              scope, sectionId: group.sectionId, itemId: group.itemId,
              attributes: [],
            };
            for (const attribute of group.attributes) {
              // Same id, newer definition wins: a retry may carry
              // corrected options for a definition that failed before.
              const at = held.attributes.findIndex((a) => a.id === attribute.id);
              if (at >= 0) held.attributes[at] = attribute;
              else held.attributes.push(attribute);
            }
            groups.set(key, held);
          }
          let allLanded = true;
          for (const group of groups.values()) {
            const saved = await saveTemplateAdditive({
              type: "save-structure-template", mode: "back",
              snapshot: snapshotAtCall, templateId,
              additive: {
                sectionId: group.sectionId, itemId: group.itemId,
                attributes: group.attributes,
              },
            }, { awaitFinal: true });
            if (isIgnored(saved) || !saved.ok) {
              allLanded = false;
              if (!pendingAdditiveRef.current.some((held) =>
                held.scope === scope && held.sectionId === group.sectionId && held.itemId === group.itemId)) {
                pendingAdditiveRef.current.push(group);
              } else {
                pendingAdditiveRef.current = pendingAdditiveRef.current.map((held) =>
                  held.scope === scope && held.sectionId === group.sectionId && held.itemId === group.itemId
                    ? group : held);
              }
            } else {
              pendingAdditiveRef.current = pendingAdditiveRef.current.filter((held) =>
                !(held.scope === scope && held.sectionId === group.sectionId && held.itemId === group.itemId));
            }
          }
          return allLanded;
        };
        // Serial: B and C confirmed while A is in flight queue behind
        // it in order; none replaces another.
        if (!(await enqueueTemplateSave(task))) return null;
      }
      return added.attributes;
    },
    [applyStructure, enqueueTemplateSave, inspectionId, saveTemplateAdditive, templateId],
  );

  // ── Save structure → template / as new template ─────────────────────────────
  const [saveTemplatePending, setSaveTemplatePending] = useState<SaveTemplatePending | null>(null);
  const [saveTemplateName, setSaveTemplateName] = useState("");

  const openSaveTemplate = useCallback((mode: "back" | "new") => {
    setSaveTemplateName("");
    setSaveTemplatePending({ mode });
  }, []);

  const closeSaveTemplate = useCallback(() => {
    setSaveTemplatePending(null);
  }, []);

  const submitSaveTemplate = useCallback(() => {
    const pending = saveTemplatePending;
    setSaveTemplatePending(null);
    if (!pending) return;
    const snapshot = snapshotRef.current;
    if (pending.mode === "new") {
      void saveTemplateNew({
        type: "save-structure-template",
        mode: "new",
        snapshot,
        name: saveTemplateName.trim() || m.helper_structure_custom_template_default(),
      });
    } else {
      // Serialized with additive saves on the same chain: a manual
      // whole-snapshot back-save and an additive merge both rewrite
      // the template, so running them concurrently lets whichever
      // lands second restore the other's stale state.
      const task = () => saveTemplateBack({
        type: "save-structure-template", mode: "back", snapshot, templateId: templateId ?? "",
      });
      void enqueueTemplateSave(task);
    }
  }, [saveTemplatePending, saveTemplateName, templateId, saveTemplateBack, saveTemplateNew, enqueueTemplateSave]);

  return {
    snapshotRef,
    applyStructure,
    addSection: openAddSectionPrompt,
    duplicateSection: handleDuplicateSection,
    deleteSection: handleDeleteSection,
    moveSection: handleMoveSection,
    reorderSection: handleReorderSection,
    renameSection: handleRenameSection,
    deletePending,
    confirmDelete,
    cancelDelete,
    addSectionPromptOpen,
    addSectionTitle,
    openAddSectionPrompt,
    closeAddSectionPrompt,
    setAddSectionTitle,
    submitAddSection,
    // item-level
    duplicateItem: handleDuplicateItem,
    deleteItem: handleDeleteItem,
    moveItem: handleMoveItem,
    renameItem: handleRenameItem,
    addItemPending,
    openAddItemPrompt,
    closeAddItemPrompt,
    submitAddItem,
    addItemAttributes: handleAddItemAttributes,
    // save-to-template
    canSaveBack: Boolean(templateId),
    saveTemplatePending,
    openSaveTemplate,
    closeSaveTemplate,
    saveTemplateName,
    setSaveTemplateName,
    submitSaveTemplate,
  };
}
