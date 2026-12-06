// @vitest-environment happy-dom
/**
 * #481 preserve-only — switching a non-rich item back to rich restores the
 * stashed rich payload (tabs, and for a custom-marked item its own words +
 * marker) and clears the stash, so the data is live again and not stashed
 * twice.
 */
import { renderHook, act } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { useTemplateEditStructure } from "./template-edit-structure";
import type { TemplateSection } from "~/components/template/types";

const TABS = {
  information: [{ id: "c1", title: "Old shingles", comment: "Worn.", default: false }],
  limitations: [],
  defects: [],
};

const SECTIONS: TemplateSection[] = [
  {
    id: "s1",
    title: "Roof",
    items: [
      // The save+reload shape: stored as text with the rich data stashed.
      {
        id: "i1", label: "Shingles", type: "text",
        richStash: {
          tabs: TABS,
          ratingOptions: ["Good", "Poor"],
          ratingCustom: { defectOptions: ["Poor"] },
        },
      },
      // An unmarked item's stash carries the tabs only.
      {
        id: "i2", label: "Flashing", type: "text",
        richStash: { tabs: TABS },
      },
      // No stash at all.
      { id: "i3", label: "Gutters", type: "text" },
      // Live rich item, for the in-session control.
      { id: "i4", label: "Vents", type: "rich", tabs: TABS },
    ],
  },
];

describe("updateItem rich-stash restore (#481)", () => {
  it("switching back to rich restores the stashed tabs, words and marker, and clears the stash", () => {
    const { result } = renderHook(() => useTemplateEditStructure(structuredClone(SECTIONS), []));
    act(() => {
      result.current.updateItem("i1", { type: "rich" });
    });
    const item = result.current.sections[0].items[0];
    expect(item.type).toBe("rich");
    expect(item.tabs).toEqual(TABS);
    expect(item.ratingOptions).toEqual(["Good", "Poor"]);
    expect(item.ratingCustom).toEqual({ defectOptions: ["Poor"] });
    expect(item.richStash).toBeUndefined();
  });

  it("an unmarked stash restores the tabs and no words", () => {
    const { result } = renderHook(() => useTemplateEditStructure(structuredClone(SECTIONS), []));
    act(() => {
      result.current.updateItem("i2", { type: "rich" });
    });
    const item = result.current.sections[0].items[1];
    expect(item.type).toBe("rich");
    expect(item.tabs).toEqual(TABS);
    expect(item.ratingOptions).toBeUndefined();
    expect(item.ratingCustom).toBeUndefined();
    expect(item.richStash).toBeUndefined();
  });

  it("switching to rich without a stash invents nothing", () => {
    const { result } = renderHook(() => useTemplateEditStructure(structuredClone(SECTIONS), []));
    act(() => {
      result.current.updateItem("i3", { type: "rich" });
    });
    const item = result.current.sections[0].items[2];
    expect(item.type).toBe("rich");
    expect(item.tabs).toBeUndefined();
    expect(item.richStash).toBeUndefined();
  });

  it("switching rich → text keeps the live tabs in memory (in-session control)", () => {
    // The type patch never stripped anything — the loss was at save, which
    // is why the stash exists. The in-memory item carries no stash: the
    // stash is a save-time shape, written by the serializer.
    const { result } = renderHook(() => useTemplateEditStructure(structuredClone(SECTIONS), []));
    act(() => {
      result.current.updateItem("i4", { type: "text" });
    });
    const item = result.current.sections[0].items[3];
    expect(item.type).toBe("text");
    expect(item.tabs).toEqual(TABS);
    expect(item.richStash).toBeUndefined();
  });

  it("an explicit field in the patch wins over the stashed value", () => {
    const { result } = renderHook(() => useTemplateEditStructure(structuredClone(SECTIONS), []));
    act(() => {
      result.current.updateItem("i1", { type: "rich", ratingOptions: ["New", "Words"] });
    });
    const item = result.current.sections[0].items[0];
    expect(item.ratingOptions).toEqual(["New", "Words"]);
    expect(item.tabs).toEqual(TABS);
    expect(item.richStash).toBeUndefined();
  });
});
