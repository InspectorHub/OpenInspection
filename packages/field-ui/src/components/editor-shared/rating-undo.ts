import { m } from "../../i18n";
import type { EditorRatingLevel } from "../../shared/rating-levels";

/**
 * The Undo toast's wording for one rating, shared by Speed Mode and the
 * mobile checklist's inline rows: a first rating says what it was rated
 * as, a re-rate says what it changed to. The label is the level's full
 * word (the item's own resolved levels, so a custom word names itself),
 * then the level's name, then the stored id for a level the list no
 * longer carries — the same fallback the Speed Mode tiles render.
 */
export function ratingUndoMessage(
  levels: readonly EditorRatingLevel[],
  rating: string,
  previous: string | null,
): string {
  const level = levels.find((l) => l.id === rating);
  const label = level?.label ?? level?.name ?? rating;
  return previous
    ? m.editor_speedmode_undo_changed({ rating: label })
    : m.editor_speedmode_undo_rated({ rating: label });
}
