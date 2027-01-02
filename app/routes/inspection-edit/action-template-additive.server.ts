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
  const additions = (additive.attributes as Array<{ id?: unknown; name?: unknown; type?: unknown }>)
    .filter((attr) => typeof attr?.id === "string" && typeof attr?.name === "string")
    .filter((attr) => !existing.some((held) =>
      held && typeof held === "object"
      && ((held as { id?: unknown }).id === attr.id
        || (typeof (held as { name?: unknown }).name === "string"
          && ((held as { name: string }).name).trim().toLowerCase()
            === (attr.name as string).trim().toLowerCase()))))
    .map((attr) => ({ id: attr.id, name: attr.name, type: typeof attr.type === "string" ? attr.type : "text" }));
  return {
    ...(schema as object),
    sections: (sections as unknown[]).map((sec) =>
      sec === section
        ? { ...(sec as object), items: (items as unknown[]).map((it) =>
            it === item ? { ...(it as object), attributes: [...existing, ...additions] } : it) }
        : sec),
  };
}
