import type * as React from "react";
import type { DeletePending } from "./useStructureDelete";
import type {
  AddedItemAttribute, ItemType, Snapshot,
} from "../shared/structure-ops";

/** Option/return shapes for `useStructureEdit`, split for the size ratchet. */

/** Open "Add item" type-picker state. */
export interface AddItemPending {
  sectionId: string;
}

export interface UseStructureEditOptions {
  /** The inspection the structure edits belong to. */
  inspectionId: string;
  /** Raw template snapshot from loaderData (refreshes after each applyStructure revalidation). */
  rawSnapshot: unknown;
  /** Whether collaborative editing is active (controls the collab flag on the restructure submit). */
  collabEditing: boolean;
  /** Live results map from inspection state (used to compute delete impact). */
  results: Record<string, unknown>;
  /** The inspection's source template id (enables "save structure back to template"). */
  templateId?: string | null;
  /**
   * The report being edited, when it is not the inspection's primary one.
   * Captured into every restructure command at edit time, so a queued edit
   * still lands on this report if it only executes after navigation away.
   */
  reportId?: string | null;
  /**
   * Phase U (Batch C2a) — the active per-unit scope. `null`/undefined (default)
   * = the `_default` common scope, so the delete-impact tally is byte-identical
   * to before this change. When a unit is active, `itemImpact` reads the finding
   * under `findingKey(activeUnitId, …)` and never falls back to the ambiguous
   * bare itemId (two units share an itemId in per-unit mode).
   */
  activeUnitId?: string | null;
  /**
   * Optimistic display sync — called with the next snapshot on every structural
   * edit so the editor's section list updates immediately (POST persistence +
   * shouldRevalidate's POST skip mean the loader never refreshes on its own).
   */
  onApply?: (snapshot: Snapshot) => void;
}

/** Open "save structure to template" modal state. */
export interface SaveTemplatePending {
  mode: "back" | "new";
}

export interface UseStructureEditReturn {
  /** Ref to the live snapshot — ops always read from this. */
  snapshotRef: React.MutableRefObject<Snapshot>;
  /** Submit a restructure action with the given next snapshot. */
  applyStructure: (next: Snapshot) => Promise<boolean>;
  /**
   * Append attributes to one item (nameplate Also-on-the-plate rows),
   * optionally saving the structure back to the source template so the
   * new fields exist there blank. Resolves the added/existing attribute
   * definitions, or null when the write failed — the caller states the
   * failure instead of dropping the checked rows.
   */
  addItemAttributes: (
    sectionId: string,
    itemId: string,
    names: readonly string[],
    addToTemplate: boolean,
  ) => Promise<AddedItemAttribute[] | null>;
  /** Open the "Add section" title prompt. */
  addSection: () => void;
  /** Duplicate an existing section by id. */
  duplicateSection: (id: string) => void;
  /**
   * Compute delete impact and open the StructureDeleteModal.
   * The actual deletion fires only when the user confirms via confirmDelete.
   */
  deleteSection: (id: string) => void;
  /** Move a section up (-1) or down (1). */
  moveSection: (id: string, dir: -1 | 1) => void;
  /** Reorder a section via drag-and-drop (move `fromId` to `toId`'s position). */
  reorderSection: (fromId: string, toId: string) => void;
  /** Rename a section's title inline. */
  renameSection: (id: string, title: string) => void;
  /** Pending delete state — non-null while the StructureDeleteModal is open (section OR item). */
  deletePending: DeletePending | null;
  /** Confirm the pending delete and fire the restructure action. */
  confirmDelete: () => void;
  /** Cancel the pending delete (close the modal without deleting). */
  cancelDelete: () => void;
  /** Whether the "Add section" title prompt is open. */
  addSectionPromptOpen: boolean;
  /** Current value of the add-section title input. */
  addSectionTitle: string;
  /** Open the "Add section" title prompt (resets the title). */
  openAddSectionPrompt: () => void;
  /** Close the "Add section" title prompt without adding. */
  closeAddSectionPrompt: () => void;
  /** Controlled setter for the add-section title input. */
  setAddSectionTitle: (value: string) => void;
  /** Confirm the "Add section" prompt — adds the section and closes the prompt. */
  submitAddSection: () => void;
  /** Duplicate an item within a section. */
  duplicateItem: (sectionId: string, itemId: string) => void;
  /** Compute item delete impact and open the StructureDeleteModal. */
  deleteItem: (sectionId: string, itemId: string) => void;
  /** Move an item up (-1) or down (1) within its section. */
  moveItem: (sectionId: string, itemId: string, dir: -1 | 1) => void;
  /** Rename an item's label inline. */
  renameItem: (sectionId: string, itemId: string, label: string) => void;
  /** Pending "Add item" type-picker state — non-null while the AddItemTypeModal is open. */
  addItemPending: AddItemPending | null;
  /** Open the "Add item" type-picker for a section. */
  openAddItemPrompt: (sectionId: string) => void;
  /** Close the "Add item" type-picker without adding. */
  closeAddItemPrompt: () => void;
  /** Confirm the "Add item" prompt — adds the item (label+type) and closes the prompt. */
  submitAddItem: (label: string, type: ItemType) => void;
  /** Whether the inspection has a source template (enables "Save → template"). */
  canSaveBack: boolean;
  /** Pending save-to-template modal state — non-null while the modal is open. */
  saveTemplatePending: SaveTemplatePending | null;
  /** Open the save-to-template modal in 'back' (update source) or 'new' (fork) mode. */
  openSaveTemplate: (mode: "back" | "new") => void;
  /** Close the save-to-template modal without saving. */
  closeSaveTemplate: () => void;
  /** Controlled name input for the 'new' template mode. */
  saveTemplateName: string;
  setSaveTemplateName: (value: string) => void;
  /** Confirm the save-to-template modal — submits the action and closes. */
  submitSaveTemplate: () => void;
}

