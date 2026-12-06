// Delete confirmation + undo for the template editor (#483).
//
// Every destructive delete on this route asks first, naming the section or
// item and its item count, and offers the delete back: deletes are local
// state until save, so undo restores from a snapshot captured at delete
// time — the removed entity plus the index it sat at.
//
// The confirm is one dialog for all three kinds (section, item, canned
// comment). The item list's own subtree modal is NOT used here: it only
// fires when hidden descendants would go too, and a leaf item deleted on
// one click is exactly the case #483 names. Routing every item delete
// through this hook keeps one confirm path instead of two that disagree
// about when to ask.
//
// The hook works off the structure hook's functions (removeSection /
// removeItem / removeCannedFromItem / updateSections) so the delete itself
// stays the same code the route already ran — only the asking and the
// putting-back are new.
//
// NO React Router, NO DB. The only side effect is the undo toast.
import { useRef, useState } from "react";
import { subtreeOf } from "@core/field-ui/shared/template-hierarchy";
import { dismissToast, pushToast } from "~/hooks/useToast";
import { m } from "~/paraglide/messages";
import type { CannedComment, TemplateItem, TemplateSection } from "~/components/template/types";

export type CannedTab = "information" | "limitations" | "defects";

export type PendingTemplateDelete =
  | { kind: "section"; sectionId: string; title: string; itemCount: number }
  | { kind: "item"; sectionId: string; itemId: string; label: string; descendantCount: number }
  | { kind: "canned"; sectionId: string; itemId: string; tab: CannedTab; index: number; title: string };

/** A captured delete: the removed entity plus where it sat. */
export type DeletedTemplateEntity =
  | { kind: "section"; section: TemplateSection; index: number }
  | { kind: "item"; sectionId: string; items: TemplateItem[]; index: number; rootId: string }
  | { kind: "canned"; sectionId: string; itemId: string; tab: CannedTab; index: number; entry: CannedComment };

/* ------------------------------------------------------------------ */
/*  Pure capture / restore (unit-tested without React)                 */
/* ------------------------------------------------------------------ */

export function captureSectionDelete(
  sections: readonly TemplateSection[],
  sectionId: string,
): DeletedTemplateEntity | null {
  const index = sections.findIndex((s) => s.id === sectionId);
  if (index < 0) return null;
  return { kind: "section", section: structuredClone(sections[index]), index };
}

export function captureItemDelete(
  sections: readonly TemplateSection[],
  sectionId: string,
  itemId: string,
): DeletedTemplateEntity | null {
  const section = sections.find((s) => s.id === sectionId);
  if (!section) return null;
  // The whole subtree goes with the item (the flat array is a pre-order
  // walk, so the subtree rows sit together); capture them all, in order.
  const ids = subtreeOf(section.items, itemId);
  if (ids.length === 0) return null;
  const index = section.items.findIndex((i) => i.id === itemId);
  const byId = new Map(section.items.map((i) => [i.id, i]));
  const items = ids.map((id) => structuredClone(byId.get(id) as TemplateItem));
  return { kind: "item", sectionId, items, index, rootId: itemId };
}

export function captureCannedDelete(
  sections: readonly TemplateSection[],
  sectionId: string,
  itemId: string,
  tab: CannedTab,
  index: number,
): DeletedTemplateEntity | null {
  const item = sections.find((s) => s.id === sectionId)?.items.find((i) => i.id === itemId);
  const entry = item?.tabs?.[tab]?.[index];
  if (!entry) return null;
  return { kind: "canned", sectionId, itemId, tab, index, entry: structuredClone(entry) };
}

/**
 * Puts a captured delete back at its original position. Pure: the input
 * sections are never mutated. An index past the end (the list shrank while
 * the toast was up) clamps to the end rather than dropping the restore.
 * A restore whose section is gone (deleted in the meantime) is a no-op.
 */
export function restoreDeleted(
  sections: readonly TemplateSection[],
  deleted: DeletedTemplateEntity,
): TemplateSection[] {
  // structuredClone deep-copies, so the fresh array is mutable at runtime;
  // the cast only tells the compiler what the readonly input type hides.
  const next = structuredClone(sections) as TemplateSection[];
  if (deleted.kind === "section") {
    next.splice(Math.min(deleted.index, next.length), 0, deleted.section);
    return next;
  }
  const section = next.find((s) => s.id === deleted.sectionId);
  if (!section) return next;
  if (deleted.kind === "item") {
    section.items.splice(Math.min(deleted.index, section.items.length), 0, ...deleted.items);
    return next;
  }
  const item = section.items.find((i) => i.id === deleted.itemId);
  const tab = item?.tabs?.[deleted.tab];
  if (!tab) return next;
  tab.splice(Math.min(deleted.index, tab.length), 0, deleted.entry);
  return next;
}

/** The confirm dialog's title + message for a pending delete. */
export function deleteConfirmCopy(pending: PendingTemplateDelete): { title: string; message: string } {
  switch (pending.kind) {
    case "section":
      return {
        title: m.templates_edit_delete_section_title(),
        message: m.templates_edit_delete_section_message({ title: pending.title, count: pending.itemCount, plural: pending.itemCount !== 1 ? "s" : "" }),
      };
    case "item":
      if (pending.descendantCount > 0) {
        // The shared subtree wording — the same sentence the item list's
        // own modal uses, so the two surfaces never disagree about it.
        return {
          title: m.templates_edit_delete_item_title(),
          message: m.editor_shared_delete_with_children({ label: pending.label, count: pending.descendantCount, plural: pending.descendantCount !== 1 ? "s" : "" }),
        };
      }
      return {
        title: m.templates_edit_delete_item_title(),
        message: m.templates_edit_delete_item_message({ label: pending.label }),
      };
    case "canned":
      return {
        title: m.templates_edit_delete_canned_title(),
        message: m.templates_edit_delete_canned_message({ title: pending.title }),
      };
  }
}

/* ------------------------------------------------------------------ */
/*  Hook                                                               */
/* ------------------------------------------------------------------ */

export function useTemplateDeletes(input: {
  sections: TemplateSection[];
  activeSection: number;
  activeSectionId: string;
  editingItem: string | null;
  setEditingItem: (id: string | null) => void;
  /** Returned by the structure hook for the undo below (see the note there). */
  setActiveSection: (idx: number) => void;
  updateSections: (fn: (s: TemplateSection[]) => TemplateSection[]) => void;
  removeSection: (idx: number) => void;
  removeItem: (itemId: string) => void;
  removeCannedFromItem: (tab: CannedTab, idx: number) => void;
}) {
  const {
    sections, activeSection, activeSectionId, editingItem,
    setEditingItem, setActiveSection, updateSections,
    removeSection, removeItem, removeCannedFromItem,
  } = input;
  // The latest sections, for the undo action: it runs after the confirm and
  // the owner may have edited in between, so the confirm render's `sections`
  // is stale — and the restore itself only lands in state on the next
  // render, so the restored index has to be computed here, from this ref.
  const sectionsRef = useRef(sections);
  sectionsRef.current = sections;
  const [pendingDelete, setPendingDelete] = useState<PendingTemplateDelete | null>(null);

  function requestSectionDelete(sectionId: string) {
    const idx = sections.findIndex((s) => s.id === sectionId);
    if (idx < 0) return;
    setPendingDelete({
      kind: "section",
      sectionId,
      title: sections[idx].title,
      itemCount: sections[idx].items.length,
    });
  }

  function requestItemDelete(itemId: string) {
    const section = sections[activeSection];
    if (!section) return;
    const item = section.items.find((i) => i.id === itemId);
    if (!item) return;
    setPendingDelete({
      kind: "item",
      sectionId: section.id,
      itemId,
      label: item.label,
      descendantCount: subtreeOf(section.items, itemId).length - 1,
    });
  }

  function requestCannedDelete(tab: CannedTab, idx: number) {
    const item = sections[activeSection]?.items.find((i) => i.id === editingItem);
    const entry = item?.tabs?.[tab]?.[idx];
    if (!item || !entry) return;
    setPendingDelete({
      kind: "canned",
      sectionId: activeSectionId,
      itemId: item.id,
      tab,
      index: idx,
      title: entry.title || m.templates_edit_new_entry(),
    });
  }

  function cancelPendingDelete() {
    setPendingDelete(null);
  }

  function confirmPendingDelete() {
    const pending = pendingDelete;
    if (!pending) return;
    // No initializer: every branch below assigns before the value is read,
    // and the linter (rightly) calls a `= null` here useless.
    let deleted: DeletedTemplateEntity | null;
    let toastMessage = "";
    if (pending.kind === "section") {
      deleted = captureSectionDelete(sections, pending.sectionId);
      if (deleted) {
        removeSection(deleted.index);
        toastMessage = m.templates_edit_deleted_section({ title: pending.title });
      }
    } else if (pending.kind === "item") {
      deleted = captureItemDelete(sections, pending.sectionId, pending.itemId);
      if (deleted) {
        removeItem(pending.itemId);
        toastMessage = m.templates_edit_deleted_item({ label: pending.label });
      }
    } else {
      deleted = captureCannedDelete(sections, pending.sectionId, pending.itemId, pending.tab, pending.index);
      if (deleted) {
        removeCannedFromItem(pending.tab, pending.index);
        toastMessage = m.templates_edit_deleted_canned({ title: pending.title });
      }
    }
    setPendingDelete(null);
    if (!deleted) return;
    const snapshot = deleted;
    // A toast stays up for its whole duration after the first Undo click,
    // and a second click would restore the same entity twice.
    let undone = false;
    const toastId = pushToast({
      message: toastMessage,
      actionLabel: m.common_undo(),
      onAction: () => {
        if (undone) return;
        undone = true;
        // The notice stated a delete that is no longer true — dismiss it
        // with the restore, rather than leaving it up for its full duration.
        dismissToast(toastId);
        // The restore lands in state on the next render, so the restored
        // section's index is computed here, from the latest sections (the
        // section itself is absent from them — it was deleted and new
        // sections get fresh ids, so there is nothing to collide with).
        // An index past the end clamps, mirroring restoreDeleted.
        const at = snapshot.kind === "section"
          ? Math.min(snapshot.index, sectionsRef.current.length)
          : -1;
        updateSections((s) => restoreDeleted(s, snapshot));
        // Put the selection back where the delete took it from. An item is
        // selected by id, which needs no index; a section is selected by the
        // index just computed.
        if (snapshot.kind === "section") setActiveSection(at);
        if (snapshot.kind === "item") setEditingItem(snapshot.rootId);
      },
      durationMs: 6000,
    });
  }

  return {
    pendingDelete,
    requestSectionDelete,
    requestItemDelete,
    requestCannedDelete,
    confirmPendingDelete,
    cancelPendingDelete,
  };
}
