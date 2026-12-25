// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { RatingButtonRow } from "./RatingButtonRow";
import type { EditorRatingLevel } from "../../shared/rating-levels";

afterEach(cleanup);

const LEVELS: EditorRatingLevel[] = [
  { id: "S", label: "Satisfactory", abbreviation: "Sat", severity: "good" },
  { id: "M", label: "Monitor", abbreviation: "Mon", severity: "marginal" },
  { id: "D", label: "Defect", abbreviation: "D", severity: "significant", isDefect: true },
  { id: "NI", label: "Not Inspected", abbreviation: "NI", severity: "minor" },
  { id: "NP", label: "Not Present", abbreviation: "NP", severity: "minor" },
];

describe("RatingButtonRow", () => {
  it("keeps the wrapping 7rem grid at every width so labels stay whole", () => {
    render(<RatingButtonRow levels={LEVELS} activeLevel={null} onRating={() => {}} />);
    const group = screen.getByRole("radiogroup");
    // No breakpoint switches the row to a non-wrapping flex line: that is
    // what squeezed desktop tiles under the full-label threshold and
    // showed abbreviations. The grid wraps instead.
    expect(group.className).toContain("grid-cols-[repeat(auto-fit,minmax(7rem,1fr))]");
    expect(group.className).not.toContain("flex-nowrap");
    expect(group.className).not.toContain("sm:flex");
    for (const level of LEVELS) {
      const tile = screen.getByRole("radio", { name: level.label });
      expect(tile).toBeTruthy();
      // The accessible name stays whole even when the tile shows the
      // abbreviation, so assert the VISUAL swap rule too: the full label
      // is the span shown at the tile-width threshold, and the tile
      // carries no horizontal padding that would shrink the container
      // query's measured (content-box) width under that threshold.
      const fullSpan = Array.from(tile.querySelectorAll("span")).find(
        (el) => el.textContent === level.label,
      );
      expect(fullSpan?.className).toContain("@min-[6.5rem]:inline");
      expect(tile.className).toContain("px-0");
      expect(tile.className).not.toContain("px-3");
    }
  });
});
