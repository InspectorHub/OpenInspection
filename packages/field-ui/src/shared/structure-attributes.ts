/**
 * Appending attributes to one item (the nameplate sheet's checked
 * Also-on-the-plate rows), split from `structure-ops.ts` for the size
 * ratchet; `structure-ops.ts` re-exports these so callers keep one
 * import site.
 */
import { mapItems, type Snapshot } from './structure-ops';

/** The attribute id a new attribute name lands under: a stable slug, so
 *  the value write and the definition agree without a round trip. */
export function attributeIdForName(name: string): string {
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    return slug || "attribute";
}

export interface AddedItemAttribute {
    id: string;
    name: string;
    type: "text";
}

/**
 * Append text attributes to one item (the nameplate sheet's checked
 * Also-on-the-plate rows). An attribute whose id or name the item already
 * carries is not duplicated — the existing definition is reported back so
 * the caller writes the value under it. Returns null when the section or
 * item does not exist, so the caller can say the write failed instead of
 * pretending the rows landed.
 */
export function addItemAttributes(
    snapshot: Snapshot,
    sectionId: string,
    itemId: string,
    names: readonly string[],
): { snapshot: Snapshot; attributes: AddedItemAttribute[] } | null {
    const section = snapshot.sections.find(sec => sec.id === sectionId);
    const item = section?.items.find(it => it.id === itemId);
    if (!section || !item) return null;
    const existing = (Array.isArray(item.attributes) ? item.attributes : []) as Array<{
        id?: unknown; name?: unknown; type?: unknown;
    }>;
    const attributes: AddedItemAttribute[] = [];
    const fresh: AddedItemAttribute[] = [];
    for (const rawName of names) {
        const name = rawName.trim();
        if (!name) continue;
        // Reuse only a same-named text attribute: a slug collision with
        // a different label, or a same-named select, is not a home for
        // this reading — writing under it would corrupt that field.
        const already = existing.find(a =>
            typeof a.name === "string"
            && a.name.trim().toLowerCase() === name.toLowerCase()
            && (a.type === "text" || a.type === undefined))
            ?? fresh.find(a => a.name.toLowerCase() === name.toLowerCase());
        if (already) {
            attributes.push({
                id: typeof already.id === "string" && already.id
                    ? already.id : attributeIdForName(name),
                name: typeof already.name === "string" ? already.name : name,
                type: "text",
            });
            continue;
        }
        const taken = new Set([
            ...existing.map(a => (typeof a.id === "string" ? a.id : "")),
            ...fresh.map(a => a.id),
        ]);
        let id = attributeIdForName(name);
        if (taken.has(id)) {
            let suffix = 2;
            while (taken.has(`${id}_${suffix}`)) suffix++;
            id = `${id}_${suffix}`;
        }
        const attribute: AddedItemAttribute = { id, name, type: "text" };
        fresh.push(attribute);
        attributes.push(attribute);
    }
    if (fresh.length === 0) return { snapshot, attributes };
    const next = mapItems(snapshot, sectionId, items => items.map(it =>
        it.id === itemId
            ? { ...it, attributes: [...existing, ...fresh] }
            : it));
    return { snapshot: next, attributes };
}
