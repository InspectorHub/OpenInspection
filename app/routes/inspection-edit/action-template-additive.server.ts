/**
 * Additive template back-save merge: fold only the named attribute
 * definitions into the CURRENT template's matching item. Replacing the
 * template with an inspection snapshot would delete sections the
 * template gained since the inspection was created. Returns the merged
 * schema, or null when the template no longer has that item.
 */
export function mergeAdditiveTemplateSchema(
  schema: unknown,
  additive: { sectionId?: unknown; itemId?: unknown; attributes?: unknown },
): unknown | null {
  const sections = Array.isArray((schema as { sections?: unknown } | null)?.sections)
    ? (schema as { sections: unknown[] }).sections : null;
  const section = sections?.find((sec) =>
    sec && typeof sec === "object" && (sec as { id?: unknown }).id === additive.sectionId) as
    { items?: unknown } | undefined;
  const items = Array.isArray(section?.items) ? section.items : null;
  const item = items?.find((it) =>
    it && typeof it === "object" && (it as { id?: unknown }).id === additive.itemId) as
    { attributes?: unknown } | undefined;
  if (!schema || !item || !Array.isArray(additive.attributes)) return null;
  const existing = Array.isArray(item.attributes) ? item.attributes : [];
  // Same reuse rules as addItemAttributes: a same-named TEXT attribute
  // already in the template is the destination (nothing to add); a
  // same-named select or an id collision gets a separate definition
  // with a unique id instead of being silently dropped.
  const additions: Array<{ id: string; name: string; type: string }> = [];
  const taken = new Set(existing.map((held) =>
    held && typeof held === "object" && typeof (held as { id?: unknown }).id === "string"
      ? (held as { id: string }).id : ""));
  for (const attr of additive.attributes as Array<{ id?: unknown; name?: unknown; type?: unknown }>) {
    if (typeof attr?.id !== "string" || typeof attr?.name !== "string") continue;
    const attrId = attr.id;
    const attrName = attr.name;
    const reusable = [...existing, ...additions].some((held) => held && typeof held === "object"
      && typeof (held as { name?: unknown }).name === "string"
      && ((held as { name: string }).name).trim().toLowerCase()
        === attrName.trim().toLowerCase()
      && ((held as { type?: unknown }).type === "text"
        || (held as { type?: unknown }).type === undefined));
    if (reusable) continue;
    let id = attrId;
    if (taken.has(id)) {
      let suffix = 2;
      while (taken.has(`${id}_${suffix}`)) suffix++;
      id = `${id}_${suffix}`;
    }
    taken.add(id);
    additions.push({
      id, name: attrName,
      type: typeof attr.type === "string" ? attr.type : "text",
    });
  }
  return {
    ...(schema as object),
    sections: (sections as unknown[]).map((sec) =>
      sec === section
        ? { ...(sec as object), items: (items as unknown[]).map((it) =>
            it === item ? { ...(it as object), attributes: [...existing, ...additions] } : it) }
        : sec),
  };
}
