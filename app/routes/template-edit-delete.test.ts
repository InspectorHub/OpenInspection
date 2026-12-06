// @vitest-environment node
/**
 * #483 — delete capture/restore is pure: the removed entity plus its index
 * is enough to put it back, including a whole item subtree, and a restore
 * whose list shrank clamps rather than dropping the undo.
 */
import { describe, it, expect } from "vitest";
import {
  captureCannedDelete,
  captureItemDelete,
  captureSectionDelete,
  deleteConfirmCopy,
  restoreDeleted,
  type DeletedTemplateEntity,
} from "./template-edit-delete";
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

describe("capture/restore", () => {
  it("restores a deleted section at its original index", () => {
    const deleted = captureSectionDelete(SECTIONS, "s1") as Extract<DeletedTemplateEntity, { kind: "section" }>;
    expect(deleted.index).toBe(0);
    const without = SECTIONS.filter((s) => s.id !== "s1");
    const restored = restoreDeleted(without, deleted);
    expect(restored.map((s) => s.id)).toEqual(["s1", "s2"]);
    expect(restored[0].items).toHaveLength(3);
    // The input is never mutated by the restore.
    expect(without).toHaveLength(1);
  });

  it("restores a deleted item subtree, in order, at its original index", () => {
    const deleted = captureItemDelete(SECTIONS, "s1", "i1") as Extract<DeletedTemplateEntity, { kind: "item" }>;
    // The parent plus its nested child travel together.
    expect(deleted.items.map((i) => i.id)).toEqual(["i1", "i2"]);
    expect(deleted.index).toBe(0);
    const section = { ...SECTIONS[0], items: SECTIONS[0].items.filter((i) => !["i1", "i2"].includes(i.id)) };
    const restored = restoreDeleted([{ ...section }, SECTIONS[1]], deleted);
    expect(restored[0].items.map((i) => i.id)).toEqual(["i1", "i2", "i3"]);
    expect(restored[0].items[1].parentId).toBe("i1");
  });

  it("restores a leaf item without touching its siblings", () => {
    const deleted = captureItemDelete(SECTIONS, "s1", "i3") as Extract<DeletedTemplateEntity, { kind: "item" }>;
    expect(deleted.items.map((i) => i.id)).toEqual(["i3"]);
    const section = { ...SECTIONS[0], items: SECTIONS[0].items.filter((i) => i.id !== "i3") };
    const restored = restoreDeleted([{ ...section }, SECTIONS[1]], deleted);
    expect(restored[0].items.map((i) => i.id)).toEqual(["i1", "i2", "i3"]);
  });

  it("restores a deleted canned comment at its original index", () => {
    const tabs = {
      information: [
        { id: "c0", title: "First", comment: "", default: false },
        { id: "c1", title: "Old shingles", comment: "Worn.", default: false },
      ],
      limitations: [],
      defects: [],
    };
    const sections = [{ ...SECTIONS[0], items: [{ ...SECTIONS[0].items[0], tabs }] }, SECTIONS[1]];
    const deleted = captureCannedDelete(sections, "s1", "i1", "information", 1) as Extract<
      DeletedTemplateEntity, { kind: "canned" }
    >;
    expect(deleted.entry.title).toBe("Old shingles");
    const removed = structuredClone(sections);
    removed[0].items[0].tabs?.information.splice(1, 1);
    const restored = restoreDeleted(removed, deleted);
    expect(restored[0].items[0].tabs?.information.map((c) => c.id)).toEqual(["c0", "c1"]);
  });

  it("clamps the restore index when the list shrank while the toast was up", () => {
    const deleted = captureSectionDelete(SECTIONS, "s2") as Extract<DeletedTemplateEntity, { kind: "section" }>;
    expect(deleted.index).toBe(1);
    // The other section went too; index 1 is past the end of a 0-length list.
    const restored = restoreDeleted([], deleted);
    expect(restored.map((s) => s.id)).toEqual(["s2"]);
  });

  it("is a no-op when the restore target is gone", () => {
    const deleted = captureItemDelete(SECTIONS, "s1", "i1") as Extract<DeletedTemplateEntity, { kind: "item" }>;
    const withoutSection = SECTIONS.filter((s) => s.id !== "s1");
    expect(restoreDeleted(withoutSection, deleted)).toEqual(withoutSection);
  });

  it("captures nothing for unknown ids", () => {
    expect(captureSectionDelete(SECTIONS, "nope")).toBeNull();
    expect(captureItemDelete(SECTIONS, "s1", "nope")).toBeNull();
    expect(captureItemDelete(SECTIONS, "nope", "i1")).toBeNull();
    expect(captureCannedDelete(SECTIONS, "s1", "i1", "information", 9)).toBeNull();
    expect(captureCannedDelete(SECTIONS, "s1", "i3", "information", 0)).toBeNull();
  });
});

describe("deleteConfirmCopy", () => {
  it("names the section and its item count", () => {
    const copy = deleteConfirmCopy({ kind: "section", sectionId: "s1", title: "Roof", itemCount: 3 });
    expect(copy.title).toBe("Delete section");
    expect(copy.message).toBe('Delete "Roof" and its 3 items?');
  });

  it("names a leaf item", () => {
    const copy = deleteConfirmCopy({ kind: "item", sectionId: "s1", itemId: "i3", label: "Gutters", descendantCount: 0 });
    expect(copy.title).toBe("Delete item");
    expect(copy.message).toBe('Delete "Gutters"?');
  });

  it("names the hidden descendants for a subtree delete", () => {
    const copy = deleteConfirmCopy({ kind: "item", sectionId: "s1", itemId: "i1", label: "Shingles", descendantCount: 1 });
    expect(copy.message).toBe('Delete "Shingles" and the 1 items under it?');
  });

  it("names a canned comment", () => {
    const copy = deleteConfirmCopy({ kind: "canned", sectionId: "s1", itemId: "i1", tab: "information", index: 0, title: "Old shingles" });
    expect(copy.title).toBe("Delete comment");
    expect(copy.message).toBe('Delete "Old shingles"?');
  });
});
