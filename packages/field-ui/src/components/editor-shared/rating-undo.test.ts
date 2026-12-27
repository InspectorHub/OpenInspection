import { describe, expect, it } from "vitest";
import { m } from "../../i18n";
import { ratingUndoMessage } from "./rating-undo";

describe("ratingUndoMessage", () => {
  it("names the level by its label when it has one", () => {
    expect(ratingUndoMessage([{ id: "def", label: "Defect", name: "DEF" }], "def", null))
      .toBe(m.editor_speedmode_undo_rated({ rating: "Defect" }));
  });

  it("falls back to the level name when it carries no label", () => {
    expect(ratingUndoMessage([{ id: "def", name: "Defective" }], "def", null))
      .toBe(m.editor_speedmode_undo_rated({ rating: "Defective" }));
    expect(ratingUndoMessage([{ id: "def", name: "Defective" }], "def", "ok"))
      .toBe(m.editor_speedmode_undo_changed({ rating: "Defective" }));
  });

  it("CONTROL - a level the list no longer carries falls back to the stored id", () => {
    expect(ratingUndoMessage([{ id: "ok", label: "Satisfactory" }], "gone", null))
      .toBe(m.editor_speedmode_undo_rated({ rating: "gone" }));
  });
});
