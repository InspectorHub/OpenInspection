// @vitest-environment node
import { describe, it, expect } from "vitest";
import { buildDraft, computeSavePayload, resolveDraftLevels, suggestDefect } from "./per-item-rating-draft";
import type { RatingLevel, TemplateItem } from "./types";

const STANDARD = [
  { id: "Satisfactory", label: "Satisfactory", abbreviation: "Sat", severity: "good", isDefect: false },
  { id: "Defect", label: "Defect", abbreviation: "Def", severity: "significant", isDefect: true },
] as RatingLevel[];

describe("per-item rating draft defect pre-check", () => {
  it("suggests Defect for a negated good word, matching the resolved level", () => {
    expect(suggestDefect("Unsatisfactory", STANDARD)).toBe(true);
    const item = {
      id: "i1", label: "Roof", type: "rich",
      ratingOptions: ["Satisfactory", "Unsatisfactory"], ratingCustom: {},
    } as TemplateItem;
    const draft = buildDraft(item, STANDARD);
    // Checkbox and previewed level agree: both say defect.
    expect(draft.words.map((w) => w.defect)).toEqual([false, true]);
    // The inferred check is not an owner decision: a rename re-runs the
    // pre-check instead of carrying the defect mark to the new word.
    expect(draft.words.map((w) => w.defectTouched)).toEqual([false, false]);
    expect(resolveDraftLevels(STANDARD, draft).map((l) => l.isDefect)).toEqual([false, true]);
  });

  it("a word stored in defectOptions counts as an owner decision", () => {
    const item = {
      id: "i1", label: "Roof", type: "rich",
      ratingOptions: ["Unsatisfactory"], ratingCustom: { defectOptions: ["Unsatisfactory"] },
    } as TemplateItem;
    const draft = buildDraft(item, STANDARD);
    expect(draft.words[0]?.defect).toBe(true);
    expect(draft.words[0]?.defectTouched).toBe(true);
  });

  it("an owner-configured same-label good level stays unchecked", () => {
    const ownerStandard = [
      { id: "Unsatisfactory", label: "Unsatisfactory", abbreviation: "Uns", severity: "good", isDefect: false },
    ] as RatingLevel[];
    expect(suggestDefect("Unsatisfactory", ownerStandard)).toBe(false);
    const item = {
      id: "i1", label: "Roof", type: "rich",
      ratingOptions: ["Unsatisfactory"], ratingCustom: {},
    } as TemplateItem;
    expect(buildDraft(item, ownerStandard).words[0]?.defect).toBe(false);
  });
});

describe("per-item rating draft owner uncheck (nonDefectOptions)", () => {
  const item = {
    id: "i1", label: "Roof", type: "rich",
    ratingOptions: ["Satisfactory", "Safety Hazard"],
    ratingCustom: { defectOptions: ["Safety Hazard"], pendingDefectReview: ["Safety Hazard"] },
  } as TemplateItem;

  it("unchecking a defect-classified word records nonDefectOptions on save", () => {
    const draft = buildDraft(item, STANDARD);
    draft.words[1]!.defect = false;
    draft.words[1]!.defectTouched = true;
    const payload = computeSavePayload(item, draft, STANDARD);
    expect(payload.ratingCustom.nonDefectOptions).toEqual(["Safety Hazard"]);
    expect(payload.ratingCustom.defectOptions).toBeUndefined();
    expect(payload.ratingCustom.pendingDefectReview).toBeUndefined();
    // The preview resolves the word neutral, not defect and not good.
    const levels = resolveDraftLevels(STANDARD, draft);
    expect(levels[1]?.isDefect).toBe(false);
    expect(levels[1]?.severity).toBeUndefined();
  });

  it("re-checking the word restores defectOptions and drops the uncheck record", () => {
    const unchecked = {
      ...item,
      ratingCustom: { nonDefectOptions: ["Safety Hazard"] },
    } as TemplateItem;
    const draft = buildDraft(unchecked, STANDARD);
    // Opens unchecked, and the uncheck counts as an owner decision.
    expect(draft.words[1]?.defect).toBe(false);
    expect(draft.words[1]?.defectTouched).toBe(true);
    draft.words[1]!.defect = true;
    const payload = computeSavePayload(unchecked, draft, STANDARD);
    expect(payload.ratingCustom.defectOptions).toEqual(["Safety Hazard"]);
    expect(payload.ratingCustom.nonDefectOptions).toBeUndefined();
  });

  it("an unchecked good word is not recorded, so its severity survives", () => {
    const draft = buildDraft(item, STANDARD);
    const payload = computeSavePayload(item, draft, STANDARD);
    expect(payload.ratingCustom.nonDefectOptions).toBeUndefined();
    expect(resolveDraftLevels(STANDARD, draft)[0]?.severity).toBe("good");
  });
});
