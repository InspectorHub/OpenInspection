import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { ItemPreviewPanel } from "~/components/template/ItemPreviewPanel";
import { SideRail } from "@core/field-ui/components/editor/SideRail";
import { FieldDataSourceProvider } from "@core/field-ui/context";
import { createEmptyEditorData, createFakeDataSource } from "@core/field-ui/testing/fake-data-source";

const fake = createFakeDataSource({ data: createEmptyEditorData() });

const STANDARD = [
  { id: "S", label: "Satisfactory", abbreviation: "Sat", color: "#22c55e", severity: "good", isDefect: false },
  { id: "D", label: "Defect", abbreviation: "D", color: "#ef4444", severity: "significant", isDefect: true },
];

describe("preview parity", () => {
  it("ItemPreviewPanel renders each canned entry title + comment via the shared row", () => {
    const out = renderToStaticMarkup(
      createElement(ItemPreviewPanel, {
        standardLevels: STANDARD,
        selectedItem: {
          id: "i1",
          label: "Roof",
          type: "rich",
          ratingOptions: ["S", "D"],
          tabs: {
            information: [],
            limitations: [],
            defects: [
              {
                id: "d1",
                title: "Shingles lifted",
                comment: "Lifted at ridge.",
                category: "safety",
              },
            ],
          },
        },
      } as never),
    );
    expect(out).toContain("Shingles lifted");
    expect(out).toContain("Lifted at ridge.");
    // DefectCategoryChip via CannedCommentRow — fails RED before 6b swap
    expect(out).toContain(">safety<");
  });

  it("ItemPreviewPanel shows the standard's current words, not the item's stale cache", () => {
    // The item follows the standard (no ratingCustom marker) but its cached
    // ratingOptions still carry the words from before a rename. The full
    // preview resolves through resolveItemLevels and shows the new words;
    // the right rail used to read the cache and disagreed with it.
    const out = renderToStaticMarkup(
      createElement(ItemPreviewPanel, {
        standardLevels: STANDARD,
        selectedItem: {
          id: "i1",
          label: "Roof",
          type: "rich",
          ratingOptions: ["Old Good", "Old Bad"],
        },
      } as never),
    );
    expect(out).toContain(">Satisfactory<");
    expect(out).toContain(">Defect<");
    expect(out).not.toContain("Old Good");
    expect(out).not.toContain("Old Bad");
  });

  it("ItemPreviewPanel keeps a custom item's own words", () => {
    const out = renderToStaticMarkup(
      createElement(ItemPreviewPanel, {
        standardLevels: STANDARD,
        selectedItem: {
          id: "i1",
          label: "Roof",
          type: "rich",
          ratingOptions: ["Inspected", "Not Inspected", "Not Present", "Deficient"],
          ratingCustom: { defectOptions: ["Deficient"] },
        },
      } as never),
    );
    expect(out).toContain(">Inspected<");
    expect(out).toContain(">Deficient<");
    expect(out).not.toContain(">Satisfactory<");
  });

  it("SideRail preview renders included defect comment + chip via shared row", () => {
    // activeResult.tabs shape: Array<{ name; comments: Array<{ included; text; category; ... }> }>
    // included comments carry text (raw Mustache template) and category; no title field.
    const out = renderToStaticMarkup(
      createElement(FieldDataSourceProvider, { dataSource: fake }, createElement(SideRail, {
        activeItem: { id: "item1", label: "Roof", type: "rich" },
        activeResult: {
          tabs: [
            {
              name: "defects",
              comments: [
                { id: "c1", text: "Lifted at ridge.", included: true, category: "safety" },
              ],
            },
          ],
        },
        initialOpen: true,
      } as never)),
    );
    expect(out).toContain("Lifted at ridge.");
    // DefectCategoryChip via CannedCommentRow — fails RED before 6c swap
    expect(out).toContain(">safety<");
  });
});
