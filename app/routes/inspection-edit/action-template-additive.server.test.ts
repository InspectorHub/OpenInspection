// @vitest-environment node
import { describe, expect, it } from "vitest";
import { mergeAdditiveTemplateSchema } from "./action-template-additive.server";

describe("mergeAdditiveTemplateSchema", () => {
  it("duplicate definitions in one payload add one attribute", () => {
    const merged = mergeAdditiveTemplateSchema(
      { sections: [{ id: "s1", items: [{ id: "i1", attributes: [] }] }] },
      {
        sectionId: "s1",
        itemId: "i1",
        attributes: [
          { id: "capacity", name: "Capacity", type: "text" },
          { id: "capacity", name: "Capacity", type: "text" },
        ],
      },
    ) as { sections: Array<{ items: Array<{ attributes: unknown[] }> }> };
    expect(merged.sections[0].items[0].attributes).toEqual([
      { id: "capacity", name: "Capacity", type: "text" },
    ]);
  });
});
