// Rating-model scheme v11.6, §9 — the template list's "needs review" badge
// reads off the stored schema: the template-level flag plus the count of
// guessed defect words awaiting per-word review.
import { describe, expect, it } from "vitest";
import { ratingReviewOf } from "../../../server/services/template.service";

describe("ratingReviewOf", () => {
  it("reports nothing pending for a template with no flag and no guessed words", () => {
    expect(ratingReviewOf({ sections: [{ items: [{ type: "rich", ratingOptions: ["Satisfactory", "Defect"] }] }] })).toEqual({
      pending: false,
      guessedWords: 0,
    });
  });

  it("counts guessed words across sections and items", () => {
    const schema = {
      ratingBackfillPendingConfirm: true,
      sections: [
        { items: [{ ratingCustom: { pendingDefectReview: ["Repair", "Safety Hazard"] } }] },
        { items: [{ ratingCustom: { pendingDefectReview: ["Monitor"] } }, { ratingCustom: {} }, { type: "text" }] },
      ],
    };
    expect(ratingReviewOf(schema)).toEqual({ pending: true, guessedWords: 3 });
  });

  it("stays pending from the flag alone (unhandled order deviations, no guessed words)", () => {
    expect(ratingReviewOf({ ratingBackfillPendingConfirm: true, sections: [] })).toEqual({
      pending: true,
      guessedWords: 0,
    });
  });

  it("shows the badge for guessed words even when the flag is missing (legacy backfill)", () => {
    const schema = {
      sections: [{ items: [{ ratingCustom: { pendingDefectReview: ["Repair"] } }] }],
    };
    expect(ratingReviewOf(schema)).toEqual({ pending: true, guessedWords: 1 });
  });

  it("accepts a JSON string schema and tolerates a malformed one", () => {
    expect(ratingReviewOf(JSON.stringify({ ratingBackfillPendingConfirm: true, sections: [] }))).toEqual({
      pending: true,
      guessedWords: 0,
    });
    expect(ratingReviewOf("{not json")).toEqual({ pending: false, guessedWords: 0 });
    expect(ratingReviewOf(null)).toEqual({ pending: false, guessedWords: 0 });
  });
});
