import { describe, expect, it } from "vitest";
import { previewAnnotationKey, templateDraftToReportSections } from "./template-preview-adapter";
import type { RatingSystem, TemplateSection } from "./types";

const RATING_SYSTEM: RatingSystem = {
  name: "Standard",
  defaultLevelId: "S",
  levels: [
    { id: "S", label: "Satisfactory", color: "#22c55e", severity: "good", default: true },
    { id: "D", label: "Defect", color: "#ef4444", severity: "significant", isDefect: true },
  ],
};

const SECTIONS: TemplateSection[] = [
  {
    id: "roof",
    title: "Roof",
    disclaimerText: "Roof disclaimer.",
    alwaysPageBreak: true,
    items: [
      {
        id: "covering",
        label: "Roof covering",
        type: "rich",
        description: "Check the shingles.",
        required: true,
        isSafety: true,
        ratingOptions: ["Satisfactory", "Defect"],
        defaultRecommendation: "Licensed roofer",
        tabs: {
          information: [
            { id: "info-1", title: "Material noted", comment: "Asphalt shingle.", default: true },
            { id: "info-2", title: "Age noted", comment: "About 10 years." },
          ],
          limitations: [
            { id: "lim-1", title: "Snow covered", comment: "Not walked.", default: true },
          ],
          defects: [
            { id: "def-1", title: "Missing shingles", comment: "Shingles missing.", default: true, category: "safety" },
            { id: "def-2", title: "Curling", comment: "Shingles curling." },
          ],
        },
      },
      {
        id: "flashing",
        label: "Flashing",
        type: "rich",
        parentId: "covering",
        ratingOptions: ["Good", "Bad"],
        ratingCustom: { defectOptions: ["Bad"] },
      },
      {
        id: "material",
        label: "Material",
        type: "select",
        options: { choices: ["Asphalt", "Metal"] },
        attributes: [{ id: "a1", name: "Layers", type: "select", choices: ["1", "2"] }],
      },
    ],
  },
];

describe("templateDraftToReportSections (#519)", () => {
  it("carries section flags and empty findings into the report shape", () => {
    const { sections } = templateDraftToReportSections(SECTIONS, RATING_SYSTEM);
    expect(sections).toHaveLength(1);
    expect(sections[0]).toMatchObject({
      id: "roof",
      title: "Roof",
      defectCount: 0,
      disclaimerText: "Roof disclaimer.",
      alwaysPageBreak: true,
    });
    const covering = sections[0].items[0];
    expect(covering).toMatchObject({
      rating: "S",
      ratingLabel: "Satisfactory",
      ratingColor: "#22c55e",
      notes: null,
      photos: [],
      recommendation: null,
    });
  });

  it("includes only default canned defects, as an untouched report resolves them", () => {
    const { sections } = templateDraftToReportSections(SECTIONS, RATING_SYSTEM);
    const defects = sections[0].items[0].resolvedTabs?.defects ?? [];
    expect(defects.map((d) => [d.id, d.included])).toEqual([
      ["def-1", true],
      ["def-2", false],
    ]);
    expect(defects[0]).toMatchObject({
      effectiveComment: "Shingles missing.",
      effectiveCategory: "safety",
      drivesSummary: false,
    });
  });

  it("keeps sub-item nesting and custom rating words", () => {
    const { sections, annotations } = templateDraftToReportSections(SECTIONS, RATING_SYSTEM);
    const flashing = sections[0].items[1];
    expect(flashing.parentId).toBe("covering");
    expect(annotations.get(previewAnnotationKey("roof", "flashing"))).toMatchObject({
      ratingOptions: ["Good", "Bad"],
      customRating: true,
    });
  });

  it("annotates authoring facts the report has no field for", () => {
    const { annotations } = templateDraftToReportSections(SECTIONS, RATING_SYSTEM);
    expect(annotations.get(previewAnnotationKey("roof", "covering"))).toMatchObject({
      description: "Check the shingles.",
      required: true,
      safety: true,
      type: null,
      ratingOptions: ["Satisfactory", "Defect"],
      defaultRatingLabel: "Satisfactory",
      defaultRecommendation: "Licensed roofer",
      defaultComments: [
        { tab: "information", title: "Material noted" },
        { tab: "limitations", title: "Snow covered" },
      ],
    });
    expect(annotations.get(previewAnnotationKey("roof", "material"))).toMatchObject({
      type: "select",
      choices: ["Asphalt", "Metal"],
      attributes: ["Layers (1, 2)"],
      ratingOptions: [],
      defaultRatingLabel: null,
    });
  });

  it("keys annotations by section and item, so a repeated item id keeps both", () => {
    const sections: TemplateSection[] = [
      { id: "a", title: "A", items: [{ id: "x", label: "X in A", type: "rich", required: true }] },
      { id: "b", title: "B", items: [{ id: "x", label: "X in B", type: "text" }] },
    ];
    const { annotations } = templateDraftToReportSections(sections, RATING_SYSTEM);
    expect(annotations.get(previewAnnotationKey("a", "x"))).toMatchObject({ required: true, type: null });
    expect(annotations.get(previewAnnotationKey("b", "x"))).toMatchObject({ required: false, type: "text" });
  });

  it("keeps annotations apart when ids contain the separator character", () => {
    // Ids are only min(1) strings, so a NUL can sit inside one: joining
    // section and item with NUL would key ("a", "b\u0000c") and
    // ("a\u0000b", "c") identically and one annotation would win.
    expect(previewAnnotationKey("a", "b\u0000c")).not.toBe(previewAnnotationKey("a\u0000b", "c"));
    const sections: TemplateSection[] = [
      { id: "a", title: "A", items: [{ id: "b\u0000c", label: "One", type: "rich", required: true }] },
      { id: "a\u0000b", title: "B", items: [{ id: "c", label: "Two", type: "text" }] },
    ];
    const { annotations } = templateDraftToReportSections(sections, RATING_SYSTEM);
    expect(annotations.size).toBe(2);
    expect(annotations.get(previewAnnotationKey("a", "b\u0000c"))).toMatchObject({ required: true });
    expect(annotations.get(previewAnnotationKey("a\u0000b", "c"))).toMatchObject({ required: false, type: "text" });
  });

  it("matches a custom item's default level by the standard default's label", () => {
    // Custom words are the level ids, so id "S" never matches; the label
    // "Satisfactory" does, and it is not the first option here.
    const sections: TemplateSection[] = [{
      id: "s", title: "S",
      items: [{
        id: "i", label: "Item", type: "rich",
        ratingOptions: ["Defect", "Satisfactory"],
        ratingCustom: { defectOptions: ["Defect"] },
      }],
    }];
    const { sections: out, annotations } = templateDraftToReportSections(sections, RATING_SYSTEM);
    expect(out[0].items[0]).toMatchObject({ rating: "Satisfactory", ratingLabel: "Satisfactory" });
    expect(annotations.get(previewAnnotationKey("s", "i"))?.defaultRatingLabel).toBe("Satisfactory");
  });

  it("renders no rich tabs for a non-rich item still carrying them in memory", () => {
    const sections: TemplateSection[] = [{
      id: "s", title: "S",
      items: [{
        id: "i", label: "Item", type: "text",
        tabs: {
          information: [{ id: "info-1", title: "Noted", comment: "x", default: true }],
          limitations: [],
          defects: [{ id: "def-1", title: "Broken", comment: "y", default: true }],
        },
      }],
    }];
    const { sections: out, annotations } = templateDraftToReportSections(sections, RATING_SYSTEM);
    expect(out[0].items[0].resolvedTabs?.defects).toEqual([]);
    expect(annotations.get(previewAnnotationKey("s", "i"))?.defaultComments).toEqual([]);
  });

  it("does not fake a rating for a non-rich item", () => {
    const { sections } = templateDraftToReportSections(SECTIONS, RATING_SYSTEM);
    expect(sections[0].items[2]).toMatchObject({ rating: null, ratingLabel: null });
  });
});
