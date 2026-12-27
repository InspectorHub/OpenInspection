/**
 * How many items are still unrated, counted the way Speed mode builds its queue (an item is unrated when its
 * result carries no rating) but as a bare number: no list of every item is built. The touch layouts show the
 * count on their Speed entry points, and it is recomputed whenever the results change, which is every keystroke
 * in a note.
 *
 * Only `rich` items count: rating is a rich-item concept (the item editor
 * and the list rows offer rating tiles for rich items only; text, boolean
 * and the other types carry inputs, not ratings), and the Speed queue
 * walks the same rich-only set. The list rating all-rated / next-section
 * counts go through this helper too, so the two surfaces cannot disagree
 * about what is left to rate.
 */
export function countUnratedItems(
  sections: ReadonlyArray<{ id: string; items: ReadonlyArray<{ id: string; type?: string }> }>,
  getResult: (itemId: string, sectionId?: string) => Record<string, unknown> | undefined,
): number {
  let unrated = 0;
  for (const section of sections) {
    for (const item of section.items) {
      if (item.type === "rich" && !getResult(item.id, section.id)?.rating) unrated += 1;
    }
  }
  return unrated;
}
