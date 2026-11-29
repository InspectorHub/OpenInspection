/**
 * Rating-display helpers for the inspection-editor state hook.
 *
 * Split out of `../useInspection.ts` (file-size cap): the severity / color /
 * label readers over the rating levels. Same callbacks, same dependency
 * arrays — only the owner moved.
 */

import { useCallback } from "react";
import { FALLBACK_RATING_COLOR, type Severity } from "../../lib/severity";
import type { RatingLevel } from "./types";

/** The rating-display slice of `useInspectionState`. */
export function useInspectionRatings(ratingLevels: RatingLevel[]) {

/** Read the severity of a rating level by id (structured — no name guessing). */
const severityForRatingId = useCallback(
  (ratingId: string | null | undefined): Severity | "all" => {
    if (!ratingId) return "all";
    const lvl = ratingLevels.find((l) => l.id === ratingId);
    return (lvl?.severity as Severity | undefined) ?? "all";
  },
  [ratingLevels],
);

const getRatingColor = useCallback(
  (ratingId: string | null | undefined): string => {
    if (!ratingId) return FALLBACK_RATING_COLOR;
    const lvl = ratingLevels.find((l) => l.id === ratingId);
    if (lvl?.color) return lvl.color;
    const legacy: Record<string, string> = {
      Satisfactory: "var(--ih-status-ok, #10b981)",
      Monitor: "var(--ih-status-watch, #f59e0b)",
      Defect: "var(--ih-status-bad, #ef4444)",
    };
    return legacy[ratingId] || FALLBACK_RATING_COLOR;
  },
  [ratingLevels],
);

const getRatingLabel = useCallback(
  (ratingId: string | null | undefined): string => {
    if (!ratingId) return "";
    const lvl = ratingLevels.find((l) => l.id === ratingId);
    return lvl?.abbreviation || ratingId;
  },
  [ratingLevels],
);

  return { severityForRatingId, getRatingColor, getRatingLabel };
}
