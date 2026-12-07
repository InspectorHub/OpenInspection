/*
 * The phone stack's position in the URL (#489).
 *
 * The phone layout is a stack — inspection → section → item, one screen at
 * a time — and the position lives in the query string (`?section=<id>` and
 * `?section=<id>&item=<id>`), so Android's back button walks up a level
 * instead of leaving the inspection, and a reload (or a camera trip that
 * backgrounds the browser, or a low-memory page discard) lands where the
 * inspector was. Other query params are preserved untouched.
 *
 * Pure functions only: the history/state wiring lives in
 * `usePhonePositionUrl`, which is the part that needs a DOM.
 */

export interface PhonePosition {
  sectionId: string | null;
  itemId: string | null;
}

export const PHONE_SECTION_PARAM = "section";
export const PHONE_ITEM_PARAM = "item";

export function parsePhonePosition(search: string): PhonePosition {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const sectionId = params.get(PHONE_SECTION_PARAM);
  const itemId = params.get(PHONE_ITEM_PARAM);
  return {
    // An item without a section names no position: the item is meaningless
    // without the section that owns it, so it reads as the inspection level.
    sectionId: sectionId && sectionId.length > 0 ? sectionId : null,
    itemId: sectionId && sectionId.length > 0 && itemId && itemId.length > 0 ? itemId : null,
  };
}

export function buildPhonePositionSearch(search: string, position: PhonePosition): string {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  if (position.sectionId) params.set(PHONE_SECTION_PARAM, position.sectionId);
  else params.delete(PHONE_SECTION_PARAM);
  if (position.sectionId && position.itemId) params.set(PHONE_ITEM_PARAM, position.itemId);
  else params.delete(PHONE_ITEM_PARAM);
  const out = params.toString();
  return out.length > 0 ? `?${out}` : "";
}

export function samePhonePosition(a: PhonePosition, b: PhonePosition): boolean {
  return a.sectionId === b.sectionId && a.itemId === b.itemId;
}

/**
 * Whether moving from `prev` to `next` is a forward step down the stack
 * (inspection → section, or section → item): forward steps get a history
 * entry so the system back button walks up a level; every other move
 * (back up, sideways, restore) replaces the URL in place.
 */
export function isForwardPhoneStep(prev: PhonePosition, next: PhonePosition): boolean {
  if (prev.sectionId === null && next.sectionId !== null) return true;
  if (prev.itemId === null && next.itemId !== null && prev.sectionId === next.sectionId) return true;
  return false;
}
