// @vitest-environment node
/**
 * #480 — dirty tracking compares the editor against the POST-backfill
 * snapshot, not the loader's raw schema, and must not mistake a rebuild
 * with the same values (different key order) for an edit.
 */
import { describe, it, expect } from "vitest";
import {
  isTemplateDirty,
  snapshotTemplateEditor,
  stableStringify,
  type TemplateEditorSnapshot,
} from "./template-dirty";
import type { RatingSystem, TemplateSection } from "~/components/template/types";

const STANDARD: RatingSystem = {
  name: "Standard 5-Level",
  defaultLevelId: "S",
  levels: [
    { id: "S", label: "Satisfactory" },
    { id: "D", label: "Defect" },
  ],
};

const SECTIONS: TemplateSection[] = [
  {
    id: "s1",
    title: "Roof",
    items: [
      { id: "i1", label: "Shingles", type: "rich", ratingOptions: ["Satisfactory", "Defect"] },
    ],
  },
];

function snap(overrides: Partial<TemplateEditorSnapshot> = {}): TemplateEditorSnapshot {
  return snapshotTemplateEditor({
    name: "Standard Residential Inspection",
    defaultProfileId: "",
    propertyType: "single-family",
    commercialSubtype: undefined,
    ratingSystem: STANDARD,
    sections: SECTIONS,
    ...overrides,
  });
}

describe("stableStringify", () => {
  it("ignores object key order", () => {
    expect(stableStringify({ b: 1, a: { d: 4, c: 3 } })).toBe(stableStringify({ a: { c: 3, d: 4 }, b: 1 }));
  });

  it("keeps array order significant", () => {
    expect(stableStringify([1, 2])).not.toBe(stableStringify([2, 1]));
  });

  it("drops undefined the way JSON.stringify does", () => {
    expect(stableStringify({ a: undefined, b: 1 })).toBe('{"b":1}');
    expect(stableStringify([undefined])).toBe("[null]");
  });
});

describe("isTemplateDirty", () => {
  it("is clean when nothing changed", () => {
    expect(isTemplateDirty(snap(), snap())).toBe(false);
  });

  it("is dirty when the name changes, and clean again when reverted", () => {
    const baseline = snap();
    expect(isTemplateDirty(snap({ name: "Renamed" }), baseline)).toBe(true);
    expect(isTemplateDirty(snap({ name: "Standard Residential Inspection" }), baseline)).toBe(false);
  });

  it("is dirty when a section is added or an item label changes", () => {
    const baseline = snap();
    const added = snapshotTemplateEditor({
      name: "Standard Residential Inspection",
      defaultProfileId: "",
      propertyType: "single-family",
      commercialSubtype: undefined,
      ratingSystem: STANDARD,
      sections: [...SECTIONS, { id: "s2", title: "Plumbing", items: [] }],
    });
    expect(isTemplateDirty(added, baseline)).toBe(true);
    const relabelled = structuredClone(SECTIONS);
    relabelled[0].items[0].label = "Shingles (updated)";
    expect(isTemplateDirty(snap({ sections: relabelled }), baseline)).toBe(true);
  });

  it("is dirty when the rating standard changes", () => {
    const baseline = snap();
    const renamed = { ...STANDARD, levels: [{ id: "S", label: "OK" }, { id: "D", label: "Defect" }] };
    expect(isTemplateDirty(snap({ ratingSystem: renamed }), baseline)).toBe(true);
  });

  it("is dirty when the property type or default profile changes", () => {
    const baseline = snap();
    expect(isTemplateDirty(snap({ propertyType: "commercial", commercialSubtype: "office" }), baseline)).toBe(true);
    expect(isTemplateDirty(snap({ defaultProfileId: "modern" }), baseline)).toBe(true);
  });

  it("is dirty when the NC summary opt-in changes, and clean again when reverted", () => {
    const baseline = snap();
    expect(isTemplateDirty(snap({ ncSummary: true }), baseline)).toBe(true);
    expect(isTemplateDirty(snap({ ncSummary: true }), snap({ ncSummary: true }))).toBe(false);
  });

  it("is dirty when the generic summary opt-in changes, and clean again when reverted", () => {
    const baseline = snap();
    expect(isTemplateDirty(snap({ summaryPage: true }), baseline)).toBe(true);
    expect(isTemplateDirty(snap({ summaryPage: true }), snap({ summaryPage: true }))).toBe(false);
  });

  it("does not mistake a rebuild with the same values for an edit", () => {
    // The rating modal rebuilds the standard (and the loader resolves it)
    // with the same values under a different key order. A key-order-
    // sensitive compare would show dirty on a page that was only opened.
    const baseline = snap();
    const rebuilt = snapshotTemplateEditor({
      name: "Standard Residential Inspection",
      defaultProfileId: "",
      propertyType: "single-family",
      commercialSubtype: undefined,
      ratingSystem: {
        levels: [
          { label: "Satisfactory", id: "S" },
          { label: "Defect", id: "D" },
        ],
        defaultLevelId: "S",
        name: "Standard 5-Level",
      },
      sections: JSON.parse(JSON.stringify(SECTIONS)) as TemplateSection[],
    });
    expect(isTemplateDirty(rebuilt, baseline)).toBe(false);
  });

  it("treats the post-backfill state as the clean baseline", () => {
    // The backfill marks an item custom in memory on first load; the
    // baseline is that backfilled state, so opening the editor shows clean
    // even though the stored schema has no marker yet.
    const backfilled = structuredClone(SECTIONS);
    backfilled[0].items[0].ratingCustom = { defectOptions: ["Defect"] };
    const baseline = snap({ sections: backfilled });
    expect(isTemplateDirty(snap({ sections: structuredClone(backfilled) }), baseline)).toBe(false);
    const unmarked = structuredClone(backfilled);
    delete unmarked[0].items[0].ratingCustom;
    expect(isTemplateDirty(snap({ sections: unmarked }), baseline)).toBe(true);
  });
});
