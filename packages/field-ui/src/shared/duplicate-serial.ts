/**
 * Cross-item duplicate serial detection within one inspection.
 *
 * The same serial on two items usually means a nameplate was recorded
 * against the wrong item, an item was copied and its serial never updated,
 * or two plates were photographed into one item while its sibling stayed
 * empty — in each case one real unit is missing from the report. This is
 * a prompt to look, never a finding: identical serials across different
 * brands do occur (short numeric serials collide), so the answer carries
 * whether brand/model also agree, and the surface decides how loudly to
 * say it.
 */

export interface SerialBearingItem {
  /** Findings unit scope; absent reads as the default scope. */
  unitId?: string | undefined;
  /** Equipment unit group within the item ("Condenser"); absent = unprefixed. */
  group?: string | undefined;
  sectionId: string;
  itemId: string;
  itemLabel: string;
  brand?: string | undefined;
  model?: string | undefined;
  serial?: string | undefined;
}

export interface DuplicateSerialGroup {
  /** Normalized serial shared by the group. */
  serial: string;
  items: SerialBearingItem[];
  /** Brand and model also agree (where recorded): the strong signal. */
  sameEquipment: boolean;
}

/** Serial identity: case and separators are not identity. */
export function normalizeSerialForDuplicate(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function normalizeLoose(raw: string | undefined): string {
  return (raw ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/**
 * Groups of items sharing a serial. Serials shorter than 4 normalized
 * characters are ignored — "123" collides by chance and prompting on it
 * teaches inspectors to dismiss the prompt. The same equipment listed
 * twice (same unit scope, section, item and group) is not a duplicate of
 * itself; two groups of one item sharing a serial are.
 */
export function findDuplicateSerials(
  items: readonly SerialBearingItem[],
): DuplicateSerialGroup[] {
  const bySerial = new Map<string, SerialBearingItem[]>();
  const seenItemKeys = new Set<string>();
  for (const item of items) {
    const serial = normalizeSerialForDuplicate(item.serial ?? "");
    if (serial.length < 4) continue;
    // JSON array: ids containing separators cannot collide across scopes.
    const itemKey = JSON.stringify([
      item.unitId ?? "_default", item.sectionId, item.itemId,
      (item.group ?? "").trim().toLowerCase(), serial,
    ]);
    if (seenItemKeys.has(itemKey)) continue;
    seenItemKeys.add(itemKey);
    const group = bySerial.get(serial) ?? [];
    group.push(item);
    bySerial.set(serial, group);
  }
  const groups: DuplicateSerialGroup[] = [];
  for (const [serial, group] of bySerial) {
    if (group.length < 2) continue;
    const brands = new Set(group.map((i) => normalizeLoose(i.brand)).filter(Boolean));
    const models = new Set(group.map((i) => normalizeLoose(i.model)).filter(Boolean));
    groups.push({
      serial,
      items: group,
      sameEquipment: brands.size <= 1 && models.size <= 1
        && (brands.size === 1 || models.size === 1),
    });
  }
  return groups.sort((a, b) => a.serial.localeCompare(b.serial));
}
