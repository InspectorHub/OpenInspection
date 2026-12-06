/**
 * #481 preserve-only — the server's `.strict()` non-rich item schemas accept
 * the `richStash` field, so a template that switches an item away from rich
 * can save the canned comments instead of losing them, and switching back
 * restores them. The stash is the ONLY shape a non-rich item may carry rich
 * data in: top-level ratingOptions / tabs on a non-rich item are still
 * rejected, and an unknown key inside the stash is still rejected.
 */
import { describe, it, expect } from "vitest";
import { TemplateSchemaV2Schema } from "../../../server/lib/validations/template.schema";
import { serializeItemForSave } from "../../../app/lib/editor/serialize-template";

function templateWithItem(item: Record<string, unknown>) {
  return {
    schemaVersion: 2,
    sections: [{ id: "s1", title: "Roof", items: [item] }],
  };
}

const tabs = {
  information: [{ id: "c1", title: "Note", comment: "All good", default: false }],
  limitations: [],
  defects: [{ id: "c2", title: "Cracked", category: "safety", location: "Roof", comment: "Crack", photos: [], default: false }],
};

describe("template schema accepts richStash on a non-rich item (#481)", () => {
  it("parses a text item carrying the full stash (tabs + marked words)", () => {
    const r = TemplateSchemaV2Schema.safeParse(templateWithItem({
      id: "i1", label: "Shingles", type: "text",
      richStash: {
        tabs,
        ratingOptions: ["Good", "Poor"],
        ratingCustom: { defectOptions: ["Poor"] },
      },
    }));
    expect(r.success).toBe(true);
  });

  it("parses a text item carrying a tabs-only stash", () => {
    const r = TemplateSchemaV2Schema.safeParse(templateWithItem({
      id: "i1", label: "Shingles", type: "text",
      richStash: { tabs },
    }));
    expect(r.success).toBe(true);
  });

  it("parses a boolean item carrying a stash", () => {
    const r = TemplateSchemaV2Schema.safeParse(templateWithItem({
      id: "i1", label: "Shingles", type: "boolean",
      richStash: { tabs },
    }));
    expect(r.success).toBe(true);
  });

  it("rejects an unknown key inside the stash (the schema is still strict)", () => {
    const r = TemplateSchemaV2Schema.safeParse(templateWithItem({
      id: "i1", label: "Shingles", type: "text",
      richStash: { tabs, estimate: 500 },
    }));
    expect(r.success).toBe(false);
  });

  it("rejects a stash whose defect tab is malformed", () => {
    const badTabs = structuredClone(tabs);
    delete (badTabs.defects[0] as Record<string, unknown>).category;
    const r = TemplateSchemaV2Schema.safeParse(templateWithItem({
      id: "i1", label: "Shingles", type: "text",
      richStash: { tabs: badTabs },
    }));
    expect(r.success).toBe(false);
  });

  it("still rejects top-level ratingOptions / tabs on a non-rich item (negative control)", () => {
    // The stash is the only shape that survives; the old loss shape — live
    // rich fields on a non-rich item — must keep failing, or the serializer
    // could silently go back to writing fields the server drops.
    const r = TemplateSchemaV2Schema.safeParse(templateWithItem({
      id: "i1", label: "Shingles", type: "text", ratingOptions: ["Good", "Poor"], tabs,
    }));
    expect(r.success).toBe(false);
  });

  it("round-trips serialize → validate: the stash the editor writes parses", () => {
    const wire = serializeItemForSave({
      id: "i1", label: "Shingles", type: "text", tabs,
      ratingOptions: ["Good", "Poor"],
      ratingCustom: { defectOptions: ["Poor"] },
    });
    const r = TemplateSchemaV2Schema.safeParse(templateWithItem(wire));
    expect(r.success).toBe(true);
    if (r.success) {
      const item = r.data.sections[0].items[0] as Record<string, unknown>;
      expect(item.richStash).toEqual({
        tabs,
        ratingOptions: ["Good", "Poor"],
        ratingCustom: { defectOptions: ["Poor"] },
      });
    }
  });
});
