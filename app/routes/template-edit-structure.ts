// Template structure state for the template editor route: sections, the active
// section / editing item, and every structural edit (section, item and canned-
// comment CRUD, all delegated to the shared tree ops). Split out of
// ./template-edit.tsx (app/routes) at the 400-line ceiling.
// Behavior-preserving move: no logic changed, only the module boundary.
import { useRef, useState } from "react";
import * as ops from "@core/field-ui/shared/structure-ops";
import type { ItemType } from "@core/field-ui/shared/template-schema";
import { m } from "~/paraglide/messages";
import { newRichItemSeed } from "~/lib/editor/template-edit-payload";
import type { CannedComment, TemplateItem, TemplateSection } from "~/components/template/types";

export function useTemplateEditStructure(
  initialSections: TemplateSection[],
  /**
   * Rating-model scheme v11.6, §9 — the template's current standard labels.
   * A new rich item takes its words from these, not a hardcoded list. Kept
   * in a ref so `addItem` reads the standard as it stands at add time (the
   * standard can change mid-session in the rating modal).
   */
  standardLabels: readonly string[] = [],
  /**
   * Rating-model scheme v11.6, §9 — the template list's "needs review"
   * badge deep-links here with `?tab=custom`, opening the editor on the
   * custom-items list instead of the properties tab. Any other value (or
   * none) opens on properties, as before.
   */
  initialRightRail: "properties" | "comments" | "preview" | "custom" = "properties",
) {
  const [sections, setSections] = useState<TemplateSection[]>(initialSections);
  // #483 — a selector closed over by the delete-undo toast must not resolve
  // against the render that confirmed the delete: the owner can keep editing
  // while the toast is up, so the lookup reads the latest sections through
  // this ref. (The undo's own re-selection cannot use the ref either — it
  // runs in the same tick as the restore, before the next render refreshes
  // it — so the undo computes the restored index itself and sets it via the
  // returned `setActiveSection`.)
  const sectionsRef = useRef(sections);
  sectionsRef.current = sections;
  const labelsRef = useRef(standardLabels);
  labelsRef.current = standardLabels;
  const [activeSection, setActiveSection] = useState(0);
  const [editingItem, setEditingItem] = useState<string | null>(null);
  const [rightRail, setRightRail] = useState<"properties" | "comments" | "preview" | "custom">(initialRightRail);

  const section = sections[activeSection] || null;
  const activeSectionId = sections[activeSection]?.id ?? "";
  const findSectionIdx = (id: string) => sectionsRef.current.findIndex((s) => s.id === id);
  const selectSectionById = (id: string) => {
    const idx = findSectionIdx(id);
    if (idx >= 0) { setActiveSection(idx); setEditingItem(null); }
  };

  /* ---- Section CRUD ---- */
  function updateSections(fn: (s: TemplateSection[]) => TemplateSection[]) {
    setSections((prev) => fn(structuredClone(prev)));
  }

  function addSection() {
    const newId = `sec_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    updateSections((s) => [...s, { id: newId, title: m.templates_edit_new_section(), items: [] }]);
    setActiveSection(sections.length);
  }

  // #517 — duplicate a whole section (with fresh ids and re-pointed parent
  // links, owned by the shared ops). The clone lands directly after the
  // source, so select it: copying a 20-item section and staying on the
  // original looks exactly like the copy did nothing.
  function duplicateSection(sectionId: string) {
    const idx = findSectionIdx(sectionId);
    if (idx < 0) return;
    applyOps((snap) => ops.duplicateSection(snap, sectionId));
    setActiveSection(idx + 1);
    setEditingItem(null);
  }

  function renameSection(idx: number, title: string) {
    updateSections((s) => { s[idx].title = title; return s; });
  }

  function removeSection(idx: number) {
    updateSections((s) => { s.splice(idx, 1); return s; });
    if (activeSection >= sections.length - 1) setActiveSection(Math.max(0, sections.length - 2));
  }

  function moveSection(idx: number, dir: -1 | 1) {
    updateSections((s) => {
      const target = idx + dir;
      if (target < 0 || target >= s.length) return s;
      [s[idx], s[target]] = [s[target], s[idx]];
      return s;
    });
    setActiveSection(Math.max(0, Math.min(sections.length - 1, activeSection + dir)));
  }

  function reorderSection(fromId: string, toId: string) {
    const activeId = sections[activeSection]?.id;
    let nextIdx = activeSection;
    updateSections((s) => {
      const from = s.findIndex((sec) => sec.id === fromId);
      const to = s.findIndex((sec) => sec.id === toId);
      if (from < 0 || to < 0 || from === to) return s;
      const [moved] = s.splice(from, 1);
      s.splice(to, 0, moved);
      nextIdx = s.findIndex((sec) => sec.id === activeId);
      return s;
    });
    if (nextIdx >= 0) setActiveSection(nextIdx);
  }

  /* ---- Item CRUD ---- */
  // Every structural edit below delegates to the shared tree ops. They each
  // used to hold their own loop, which is how the inspection editor and the
  // template editor came to disagree about what "move down" meant -- and how
  // "delete" came to mean two different things once items could nest.
  function applyOps(op: (snap: ops.Snapshot) => ops.Snapshot): TemplateSection[] {
    const snap = { schemaVersion: 2, sections: structuredClone(sections) } as unknown as ops.Snapshot;
    const next = op(snap).sections as unknown as TemplateSection[];
    setSections(next);
    return next;
  }

  /** Runs a structural op, then selects whatever new item it produced. */
  function addAndSelect(op: (snap: ops.Snapshot) => ops.Snapshot) {
    if (!section) return;
    const before = new Set(section.items.map((i) => i.id));
    const fresh = applyOps(op)[activeSection]?.items.find((i) => !before.has(i.id));
    if (fresh) { setEditingItem(fresh.id); setRightRail("properties"); }
  }

  // #518 — the add-item modal supplies both label and type. Defaults keep
  // every caller that has never heard of the modal on the old rich-item path.
  function addItem(label: string = m.templates_edit_new_item(), type: ItemType = "rich") {
    return addAndSelect((snap) =>
      ops.addItem(snap, activeSectionId, label.trim() || m.templates_edit_new_item(), type,
        type === "rich" ? newRichItemSeed(labelsRef.current) : {}));
  }

  const addSubItem = (parentItemId: string) => addAndSelect((snap) =>
    ops.addSubItem(snap, activeSectionId, parentItemId, m.templates_edit_new_item(), "rich", newRichItemSeed(labelsRef.current)));

  function removeItem(itemId: string) {
    applyOps((snap) => ops.deleteItem(snap, activeSectionId, itemId));
    if (editingItem === itemId) setEditingItem(null);
  }

  const moveItem = (itemId: string, dir: -1 | 1) =>
    applyOps((snap) => ops.moveItem(snap, activeSectionId, itemId, dir));

  const reorderItem = (fromId: string, toId: string) =>
    applyOps((snap) => ops.reorderItem(snap, activeSectionId, fromId, toId));

  function updateItem(itemId: string, patch: Partial<TemplateItem>) {
    updateSections((s) => {
      const item = s[activeSection].items.find((i) => i.id === itemId);
      if (!item) return s;
      // #481 preserve-only — switching back to rich restores the stashed
      // rich payload saved when the item left rich (tabs, and for a
      // custom-marked item its own words + marker), then clears the stash
      // so the data is live again and not stashed twice. Unmarked items
      // need no restore: their words are derived from the template standard
      // at save time. The restore runs BEFORE the patch is assigned, so an
      // explicit field in the patch still wins over the stashed value.
      // In-session the stash is usually absent — the type patch never
      // stripped the live fields — and this is a no-op; the stash only
      // matters for an item loaded from storage as non-rich.
      if (patch.type === "rich" && item.type !== "rich" && item.richStash) {
        const stash = item.richStash;
        if (stash.tabs) item.tabs = stash.tabs;
        if (stash.ratingOptions) item.ratingOptions = stash.ratingOptions;
        if (stash.ratingCustom) item.ratingCustom = stash.ratingCustom;
        delete item.richStash;
      }
      Object.assign(item, patch);
      return s;
    });
  }

  function duplicateItem(itemId: string) {
    const before = new Set(section?.items.map((i) => i.id) ?? []);
    addAndSelect((snap) => {
      const dup = ops.duplicateItem(snap, activeSectionId, itemId);
      // Only the ROOT of the copied subtree is renamed. Suffixing every
      // descendant would rename rows the author never pointed at.
      const root = dup.sections.find((s) => s.id === activeSectionId)?.items
        .find((i) => !before.has(i.id));
      if (root) root.label = m.templates_edit_item_copy_suffix({ label: root.label as string });
      return dup;
    });
  }

  /* ---- Canned comment CRUD ---- */
  function addCannedToItem(tab: "information" | "limitations" | "defects") {
    if (!editingItem || !section) return;
    updateSections((s) => {
      const item = s[activeSection].items.find((i) => i.id === editingItem);
      if (!item || item.type !== "rich") return s;
      if (!item.tabs) item.tabs = { information: [], limitations: [], defects: [] };
      const prefix = tab === "defects" ? "rd_" : tab === "limitations" ? "rl_" : "ri_";
      const newId = `${prefix}${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const entry: CannedComment = { id: newId, title: m.templates_edit_new_entry(), comment: "", default: false };
      if (tab === "defects") {
        entry.category = "recommendation";
        entry.location = "";
        entry.photos = [];
      }
      item.tabs[tab].push(entry);
      return s;
    });
  }

  function removeCannedFromItem(tab: "information" | "limitations" | "defects", idx: number) {
    if (!editingItem || !section) return;
    updateSections((s) => {
      const item = s[activeSection].items.find((i) => i.id === editingItem);
      if (!item?.tabs?.[tab]) return s;
      item.tabs[tab].splice(idx, 1);
      return s;
    });
  }

  return {
    sections, activeSection, setActiveSection, editingItem, setEditingItem, rightRail, setRightRail,
    section, activeSectionId, findSectionIdx, selectSectionById, updateSections,
    addSection, duplicateSection, renameSection, removeSection, moveSection, reorderSection,
    addItem, addSubItem, removeItem, moveItem, reorderItem, updateItem, duplicateItem,
    addCannedToItem, removeCannedFromItem,
  };
}
