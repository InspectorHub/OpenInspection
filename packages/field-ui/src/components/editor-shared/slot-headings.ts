import type { EditorGroup } from "../../shared/statutory-groups";

/**
 * itemId -> the slot heading to print above it, and the group it closes.
 *
 * Position is decided by where the items SIT IN THE LIST, never by the order the
 * declaration happens to list a slot's fields. A declaration's bindings are a
 * map; their insertion order says nothing about the section. Anchoring to "the
 * slot's first field as written" puts the heading one row off, and one row off
 * is a heading that claims the panel above it is the Second one. Found in the
 * browser, not by a fixture whose bindings happened to be in a helpful order.
 */
export function slotHeadings(
  groups: readonly EditorGroup[] | undefined,
  items: ReadonlyArray<{ id: string }>,
) {
  const heading = new Map<string, { slotLabel: string }>();
  const closes = new Map<string, EditorGroup>();
  const position = new Map(items.map((item, i) => [item.id, i]));
  const earliest = (ids: string[]) =>
    ids.filter((id) => position.has(id))
       .sort((a, b) => (position.get(a) as number) - (position.get(b) as number));

  for (const group of groups ?? []) {
    let lastPresent: string | null = null;
    for (const slot of group.slots) {
      const present = earliest(Object.values(slot.fields));
      if (present.length === 0) continue;
      heading.set(present[0], { slotLabel: slot.label });
      lastPresent = present[present.length - 1];
    }
    // Only the LAST printed slot closes the group: the add belongs after every
    // slot the form prints, not after each one.
    if (lastPresent) closes.set(lastPresent, group);
  }
  return { heading, closes };
}
