import { m } from "../../i18n";
import type { EditorRatingLevel } from "../../shared/rating-levels";

/**
 * The Undo toast's wording for one rating, shared by Speed Mode and the
 * mobile checklist's inline rows: a first rating says what it was rated
 * as, a re-rate says what it changed to. The label is the level's full
 * word (the item's own resolved levels, so a custom word names itself),
 * falling back to the stored id for a level the list no longer carries.
 */
export function ratingUndoMessage(
  levels: readonly EditorRatingLevel[],
  rating: string,
  previous: string | null,
): string {
  const label = levels.find((l) => l.id === rating)?.label ?? rating;
  return previous
    ? m.editor_speedmode_undo_changed({ rating: label })
    : m.editor_speedmode_undo_rated({ rating: label });
}
