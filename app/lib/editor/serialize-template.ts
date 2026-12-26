/**
 * One template item, as it goes on the wire.
 *
 * -- WHY THIS IS ITS OWN MODULE ---------------------------------------------
 * It is the mirror `gate -- item-key-parity` reads, and it is the mirror that has
 * failed most quietly: the object is built key by key, so a key this function
 * does not name is a key the editor silently never saves. `number` spent its
 * whole life on the wrong side of that line — present on the authority type,
 * in the Zod base fields, in ITEM_KEYS and in the report projection, and
 * missing here.
 *
 * It lived inside `routes/template-edit.tsx` until the route hit its size cap.
 * Out here it is a pure function a spec can call directly, which is the shape
 * a thing that decides what reaches the database should have had anyway.
 *
 * NO React, NO DB.
 */
import type { CannedComment, TemplateItem } from "~/components/template/types";

/** An information/limitations canned comment in its v2 wire shape.
 *  (Defects carry extra fields and are serialized inline below.) */
function serializeCanned(c: CannedComment): Record<string, unknown> {
  return {
    id: c.id, title: c.title || "", comment: c.comment || "", default: !!c.default,
    // Only the non-default scope is written: absent means `always`, so a
    // template that never chose a scope stays byte-identical.
    ...(c.default && c.defaultWhen === "when-satisfactory" ? { defaultWhen: c.defaultWhen } : {}),
    ...(c.abbrev ? { abbrev: c.abbrev } : {}),
  };
}

/** The three canned-comment tabs in wire shape — the same shape the rich
 *  branch writes live, so a tab that survives the switch is byte-identical
 *  to one that never left rich. Accepts an absent tabs object (a rich item
 *  with no tabs yet) and writes three empty buckets for it. */
function serializeTabs(tabs: TemplateItem["tabs"] | undefined): Record<string, unknown> {
  return {
    information: (tabs?.information || []).map(serializeCanned),
    limitations: (tabs?.limitations || []).map(serializeCanned),
    defects: (tabs?.defects || []).map((c) => ({
      id: c.id, title: c.title || "", category: c.category || "recommendation",
      location: c.location || "", comment: c.comment || "",
      photos: Array.isArray(c.photos) ? c.photos : [], default: !!c.default,
      ...(c.default && c.defaultWhen === "when-satisfactory" ? { defaultWhen: c.defaultWhen } : {}),
      ...(c.abbrev ? { abbrev: c.abbrev } : {}),
    })),
  };
}

function hasAnyTab(tabs: TemplateItem["tabs"] | undefined): boolean {
  if (!tabs) return false;
  return tabs.information.length + tabs.limitations.length + tabs.defects.length > 0;
}

/**
 * #481 preserve-only — the stash for a non-rich item that carries rich data.
 *
 * Live data (kept in memory across the type switch) wins over a stash
 * carried from disk; the two never coexist on an item the editor itself
 * wrote, and the fallback only covers a template loaded from storage.
 *
 * Only the irreplaceable is stashed. `tabs` always — a canned comment has
 * no other home. `ratingOptions` + `ratingCustom` only for a custom-marked
 * item: an unmarked item derives its words from the template standard at
 * save time, so stashing them would freeze words the standard has since
 * moved past. The marker rides with the words — a stash with words and no
 * marker would restore words the item was never meant to keep. An item
 * with nothing worth keeping gets no stash key at all.
 */
function buildRichStash(it: TemplateItem): Record<string, unknown> | undefined {
  const tabs = it.tabs ?? it.richStash?.tabs;
  const ratingCustom = it.ratingCustom ?? it.richStash?.ratingCustom;
  const ratingOptions = it.ratingOptions ?? it.richStash?.ratingOptions;
  const stash: Record<string, unknown> = {};
  if (tabs && hasAnyTab(tabs)) stash.tabs = serializeTabs(tabs);
  if (ratingCustom) {
    stash.ratingCustom = ratingCustom;
    if (ratingOptions?.length) stash.ratingOptions = [...ratingOptions];
  }
  return Object.keys(stash).length ? stash : undefined;
}

export function serializeItemForSave(it: TemplateItem, standardLabels?: readonly string[]): Record<string, unknown> {
  const base: Record<string, unknown> = { id: it.id, label: it.label, type: it.type };
  if (it.description) base.description = it.description;
  // Present-and-null and absent mean different things: null un-nests an item
  // that was nested, absent leaves a flat template byte-identical.
  if (it.parentId !== undefined) base.parentId = it.parentId;
  if (typeof it.required === "boolean") base.required = it.required;
  if (typeof it.isSafety === "boolean") base.isSafety = it.isSafety;
  if (it.defaultRecommendation) base.defaultRecommendation = it.defaultRecommendation;
  if (it.attributes?.length) base.attributes = it.attributes;
  if (it.source?.platform) base.source = it.source;
  if (it.type === "rich") {
    // Rating-model scheme v11.6, §9 — save-time derivation, by marker: an
    // item without `ratingCustom` follows the template standard, so its
    // `ratingOptions` are the standard's level labels in order; a marked
    // item keeps its own words untouched. With no standard to derive from,
    // the old fallback stands (its own words, or ["Inspected"]).
    if (!it.ratingCustom && standardLabels?.length) {
      base.ratingOptions = [...standardLabels];
    } else {
      base.ratingOptions = it.ratingOptions?.length ? it.ratingOptions : ["Inspected"];
    }
    // Rating-model scheme v11.6, §1 — the override marker passes through
    // untouched; absent means the item follows the template standard.
    if (it.ratingCustom) base.ratingCustom = it.ratingCustom;
    base.tabs = serializeTabs(it.tabs);
  } else {
    // #481 preserve-only — a non-rich item that still carries rich data
    // (live in memory from before the type switch, or stashed on an earlier
    // save) keeps it in `richStash` instead of losing it at save. The
    // server's non-rich schemas accept the stash; top-level ratingOptions /
    // tabs on a non-rich item are still rejected, so this is the only shape
    // that survives save+reload.
    const stash = buildRichStash(it);
    if (stash) base.richStash = stash;
    if (it.type !== "boolean" && it.type !== "date" && it.options) {
      const o: Record<string, unknown> = {};
      if (it.options.choices?.length) o.choices = it.options.choices;
      if (it.options.min != null) o.min = it.options.min;
      if (it.options.max != null) o.max = it.options.max;
      if (it.options.placeholder) o.placeholder = it.options.placeholder;
      if (Object.keys(o).length) base.options = o;
    }
  }
  return base;
}
