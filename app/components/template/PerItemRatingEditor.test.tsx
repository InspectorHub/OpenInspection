// @vitest-environment happy-dom
// Per-item rating editor (rating-model scheme v11.6, §8): the word list
// opens pre-filled with the standard's labels, abbreviations derive from
// `resolveItemLevels`, defect classes come pre-checked by the §8 rule, a
// reversed order blocks the save until fixed or explicitly kept, and the
// save payload stores only deviation abbreviations while clearing the
// words the owner just reviewed.
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PerItemRatingEditor } from "./PerItemRatingEditor";
import type { RatingLevel, TemplateItem } from "./types";

const STANDARD: RatingLevel[] = [
  { id: "S", label: "Satisfactory", abbreviation: "Sat", color: "#22c55e", severity: "good", isDefect: false },
  { id: "M", label: "Monitor", abbreviation: "Mon", color: "#f59e0b", severity: "marginal", isDefect: false },
  { id: "D", label: "Defect", abbreviation: "D", color: "#ef4444", severity: "significant", isDefect: true },
  { id: "NI", label: "Not Inspected", abbreviation: "NI", color: "#9ca3af", severity: "minor", isDefect: false },
  { id: "NP", label: "Not Present", abbreviation: "NP", color: "#6b7280", severity: "minor", isDefect: false },
];

function followItem(): TemplateItem {
  return {
    id: "i1", label: "Shingles", type: "rich",
    ratingOptions: ["Satisfactory", "Monitor", "Defect", "Not Inspected", "Not Present"],
  } as TemplateItem;
}

function customItem(): TemplateItem {
  return {
    id: "i2", label: "Flashing", type: "rich",
    ratingOptions: ["Good", "Fair", "Poor"],
    ratingCustom: { defectOptions: ["Poor"], pendingDefectReview: ["Poor"] },
  } as TemplateItem;
}

function harness(item: TemplateItem) {
  const onSave = vi.fn();
  const onClose = vi.fn();
  render(
    <PerItemRatingEditor
      open
      item={item}
      standardLevels={STANDARD}
      onClose={onClose}
      onSave={onSave}
    />,
  );
  const labels = () => screen.getAllByTestId("custom-rating-word-label") as HTMLInputElement[];
  const abbrs = () => screen.getAllByTestId("custom-rating-word-abbr") as HTMLInputElement[];
  const defects = () => screen.getAllByTestId("custom-rating-word-defect") as HTMLInputElement[];
  return { onSave, onClose, labels, abbrs, defects };
}

describe("PerItemRatingEditor", () => {
  it("opens pre-filled with the standard's labels and inherited abbreviations", () => {
    const h = harness(followItem());
    expect(h.labels().map((i) => i.value)).toEqual([
      "Satisfactory", "Monitor", "Defect", "Not Inspected", "Not Present",
    ]);
    // Same-label inheritance: "Sat"/"Mon"/"D"/"NI"/"NP", not re-derived.
    expect(h.abbrs().map((i) => i.value)).toEqual(["Sat", "Mon", "D", "NI", "NP"]);
    // Only the system defect level comes pre-checked.
    expect(h.defects().map((i) => i.checked)).toEqual([false, false, true, false, false]);
  });

  it("pre-checks a new keyword-defect word and leaves a non-defect word unchecked", () => {
    const h = harness(followItem());
    fireEvent.click(screen.getByRole("button", { name: "+ Add option" }));
    fireEvent.change(h.labels()[5]!, { target: { value: "Repair" } });
    expect(h.defects()[5]!.checked).toBe(true);
    expect(h.abbrs()[5]!.value).toBe("REP");
    fireEvent.click(screen.getByRole("button", { name: "+ Add option" }));
    fireEvent.change(h.labels()[6]!, { target: { value: "Okay" } });
    expect(h.defects()[6]!.checked).toBe(false);
    expect(h.abbrs()[6]!.value).toBe("OKA");
  });

  it("re-derives the abbreviation on rename until the owner types one", () => {
    const h = harness(followItem());
    fireEvent.change(h.labels()[0]!, { target: { value: "Needs Work" } });
    expect(h.abbrs()[0]!.value).toBe("NW");
    fireEvent.change(h.abbrs()[0]!, { target: { value: "ND" } });
    fireEvent.change(h.labels()[0]!, { target: { value: "Needs Attention" } });
    expect(h.abbrs()[0]!.value).toBe("ND");
  });

  it("blocks the save while two abbreviations collide, and does not save", () => {
    const h = harness(followItem());
    // No blur: the blur handler auto-fixes a duplicate to the label's first
    // 3 letters (like RatingSystemEditor), so the save gate is pinned with
    // a duplicate that reaches Save unblurred.
    fireEvent.change(h.abbrs()[1]!, { target: { value: "Sat" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText(/is used more than once/)).toBeTruthy();
    expect(h.onSave).not.toHaveBeenCalled();
  });

  it("a reversed order blocks the save; [Fix order] restores it, [Keep this order] saves with the flag", () => {
    const h = harness(followItem());
    const moveUp = screen.getAllByRole("button", { name: "Move up" });
    // "Defect" (row 2) to the top: two moves up.
    fireEvent.click(moveUp[2]!);
    fireEvent.click(screen.getAllByRole("button", { name: "Move up" })[1]!);
    expect(h.labels()[0]!.value).toBe("Defect");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText(/order runs opposite to good → bad/)).toBeTruthy();
    expect(h.onSave).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Fix order" }));
    expect(screen.queryByText(/order runs opposite to good → bad/)).toBeNull();
    expect(h.labels().map((i) => i.value)).toEqual([
      "Satisfactory", "Monitor", "Defect", "Not Inspected", "Not Present",
    ]);

    // Reverse it again and keep the order this time.
    fireEvent.click(screen.getAllByRole("button", { name: "Move up" })[2]!);
    fireEvent.click(screen.getAllByRole("button", { name: "Move up" })[1]!);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.click(screen.getByRole("button", { name: "Keep this order" }));
    expect(h.onSave).toHaveBeenCalledTimes(1);
    const [, , ratingCustom] = h.onSave.mock.calls[0]!;
    expect(ratingCustom).toMatchObject({ orderDeviationConfirmed: true });
  });

  it("stores only deviation abbreviations and clears reviewed pending words", () => {
    const h = harness(customItem());
    // "Good"/"Fair"/"Poor" are in good → bad order, so no order warning.
    // Edit one abbreviation to a different value; re-type another with
    // exactly its derived value ("FAI" is the default for "Fair").
    fireEvent.change(h.abbrs()[0]!, { target: { value: "GD" } });
    fireEvent.blur(h.abbrs()[0]!);
    fireEvent.change(h.abbrs()[1]!, { target: { value: "FAI" } });
    fireEvent.blur(h.abbrs()[1]!);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(h.onSave).toHaveBeenCalledTimes(1);
    const [itemId, ratingOptions, ratingCustom] = h.onSave.mock.calls[0]!;
    expect(itemId).toBe("i2");
    expect(ratingOptions).toEqual(["Good", "Fair", "Poor"]);
    expect(ratingCustom.defectOptions).toEqual(["Poor"]);
    // Only the edited abbreviation is stored; "Fair"/"Poor" keep deriving.
    expect(ratingCustom.abbreviations).toEqual({ Good: "GD" });
    // "Poor" was reviewed in the editor (still checked) — its pending
    // mark clears, and the key drops when the array empties.
    expect(ratingCustom.pendingDefectReview).toBeUndefined();
    expect(ratingCustom.orderDeviationConfirmed).toBeUndefined();
  });

  it("seeds a stored abbreviation and keeps it on an unchanged save", () => {
    const item: TemplateItem = {
      id: "i3", label: "Gutters", type: "rich",
      ratingOptions: ["Satisfactory", "Monitor"],
      ratingCustom: { abbreviations: { Satisfactory: "OK" } },
    } as TemplateItem;
    const h = harness(item);
    expect(h.abbrs()[0]!.value).toBe("OK");
    expect(h.abbrs()[1]!.value).toBe("Mon");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(h.onSave).toHaveBeenCalledTimes(1);
    const [, , ratingCustom] = h.onSave.mock.calls[0]!;
    expect(ratingCustom.abbreviations).toEqual({ Satisfactory: "OK" });
  });

  it("a blur auto-fix back to the derived default stores no abbreviation", () => {
    const h = harness(followItem());
    fireEvent.change(h.labels()[1]!, { target: { value: "Watch" } });
    expect(h.abbrs()[1]!.value).toBe("WAT");
    // "OK" is free here, so type a duplicate of it first: Satisfactory's
    // abbreviation is edited to "OK", then Watch's to "OK" as well.
    fireEvent.change(h.abbrs()[0]!, { target: { value: "OK" } });
    fireEvent.blur(h.abbrs()[0]!);
    fireEvent.change(h.abbrs()[1]!, { target: { value: "OK" } });
    fireEvent.blur(h.abbrs()[1]!);
    // The duplicate auto-fixes to the fallback "Wat", which is the derived
    // default "WAT" up to case — so the edit drops instead of storing.
    expect(h.abbrs()[1]!.value).toBe("WAT");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(h.onSave).toHaveBeenCalledTimes(1);
    const [, , ratingCustom] = h.onSave.mock.calls[0]!;
    expect(ratingCustom.abbreviations).toEqual({ Satisfactory: "OK" });
  });

  it("stops adding at 9 words", () => {
    const h = harness(followItem());
    for (let n = 0; n < 4; n++) {
      fireEvent.click(screen.getByRole("button", { name: "+ Add option" }));
    }
    expect(h.labels()).toHaveLength(9);
    expect(screen.queryByRole("button", { name: "+ Add option" })).toBeNull();
  });
});
