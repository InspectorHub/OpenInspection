// @vitest-environment happy-dom
/**
 * #483 — the delete hook, driven through the real structure hook: request
 * opens the pending confirm, confirm deletes and offers Undo on a toast,
 * and Undo puts the entity back at its original index with its selection.
 */
import { renderHook, act } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { useTemplateEditStructure } from "./template-edit-structure";
import { useTemplateDeletes } from "./template-edit-delete";
import { useToastQueue } from "~/hooks/useToast";
import type { TemplateSection } from "~/components/template/types";

const SECTIONS: TemplateSection[] = [
  {
    id: "s1",
    title: "Roof",
    items: [
      {
        id: "i1", label: "Shingles", type: "rich",
        tabs: {
          information: [{ id: "c1", title: "Old shingles", comment: "Worn.", default: false }],
          limitations: [],
          defects: [],
        },
      },
      { id: "i2", label: "Flashing", type: "rich", parentId: "i1" },
      { id: "i3", label: "Gutters", type: "text" },
    ],
  },
  { id: "s2", title: "Plumbing", items: [{ id: "i4", label: "Pipes", type: "text" }] },
];

function useHarness() {
  const structure = useTemplateEditStructure(structuredClone(SECTIONS), []);
  const deletes = useTemplateDeletes({
    sections: structure.sections,
    activeSection: structure.activeSection,
    activeSectionId: structure.activeSectionId,
    editingItem: structure.editingItem,
    setEditingItem: structure.setEditingItem,
    setActiveSection: structure.setActiveSection,
    updateSections: structure.updateSections,
    removeSection: structure.removeSection,
    removeItem: structure.removeItem,
    removeCannedFromItem: structure.removeCannedFromItem,
  });
  const toasts = useToastQueue();
  return { structure, deletes, toasts };
}

describe("useTemplateDeletes", () => {
  it("confirms a section delete, then Undo restores it and re-selects it", () => {
    const { result } = renderHook(() => useHarness());
    act(() => {
      result.current.deletes.requestSectionDelete("s2");
    });
    expect(result.current.deletes.pendingDelete).toEqual({
      kind: "section",
      sectionId: "s2",
      title: "Plumbing",
      itemCount: 1,
    });
    act(() => {
      result.current.deletes.confirmPendingDelete();
    });
    expect(result.current.structure.sections.map((s) => s.id)).toEqual(["s1"]);
    expect(result.current.deletes.pendingDelete).toBeNull();
    expect(result.current.toasts).toHaveLength(1);
    expect(result.current.toasts[0].message).toBe('Section "Plumbing" deleted');
    expect(result.current.toasts[0].actionLabel).toBe("Undo");
    act(() => {
      result.current.toasts[0].onAction?.();
    });
    expect(result.current.structure.sections.map((s) => s.id)).toEqual(["s1", "s2"]);
    expect(result.current.structure.sections[1].items).toHaveLength(1);
    expect(result.current.structure.activeSectionId).toBe("s2");
  });

  it("cancelling a pending delete deletes nothing", () => {
    const { result } = renderHook(() => useHarness());
    act(() => {
      result.current.deletes.requestSectionDelete("s2");
    });
    act(() => {
      result.current.deletes.cancelPendingDelete();
    });
    expect(result.current.structure.sections.map((s) => s.id)).toEqual(["s1", "s2"]);
    expect(result.current.toasts).toHaveLength(0);
  });

  it("deletes a whole item subtree and Undo restores it with the selection", () => {
    const { result } = renderHook(() => useHarness());
    act(() => {
      result.current.structure.setEditingItem("i1");
    });
    act(() => {
      result.current.deletes.requestItemDelete("i1");
    });
    expect(result.current.deletes.pendingDelete).toMatchObject({
      kind: "item",
      label: "Shingles",
      descendantCount: 1,
    });
    act(() => {
      result.current.deletes.confirmPendingDelete();
    });
    expect(result.current.structure.sections[0].items.map((i) => i.id)).toEqual(["i3"]);
    expect(result.current.structure.editingItem).toBeNull();
    act(() => {
      result.current.toasts[0].onAction?.();
    });
    expect(result.current.structure.sections[0].items.map((i) => i.id)).toEqual(["i1", "i2", "i3"]);
    expect(result.current.structure.editingItem).toBe("i1");
  });

  it("deletes a canned comment and Undo restores it at its index", () => {
    const { result } = renderHook(() => useHarness());
    act(() => {
      result.current.structure.setEditingItem("i1");
    });
    act(() => {
      result.current.deletes.requestCannedDelete("information", 0);
    });
    expect(result.current.deletes.pendingDelete).toMatchObject({
      kind: "canned",
      title: "Old shingles",
    });
    act(() => {
      result.current.deletes.confirmPendingDelete();
    });
    expect(result.current.structure.sections[0].items[0].tabs?.information).toHaveLength(0);
    act(() => {
      result.current.toasts[0].onAction?.();
    });
    expect(result.current.structure.sections[0].items[0].tabs?.information.map((c) => c.id)).toEqual(["c1"]);
  });

  it("undo still selects the right section when the list changed while the toast was up", () => {
    // The toast is not modal: the owner can keep editing while it is up.
    // Deleting the section ahead of the restored one shifts the index the
    // confirm-time render knew; the restore must still land the selection
    // on the restored section, not the row that index now points at.
    const { result } = renderHook(() => useHarness());
    act(() => {
      result.current.deletes.requestSectionDelete("s2");
    });
    act(() => {
      result.current.deletes.confirmPendingDelete();
    });
    const undoFirstToast = result.current.toasts[0].onAction;
    act(() => {
      result.current.deletes.requestSectionDelete("s1");
    });
    act(() => {
      result.current.deletes.confirmPendingDelete();
    });
    expect(result.current.structure.sections).toHaveLength(0);
    act(() => {
      undoFirstToast?.();
    });
    expect(result.current.structure.sections.map((s) => s.id)).toEqual(["s2"]);
    expect(result.current.structure.activeSectionId).toBe("s2");
  });
});
