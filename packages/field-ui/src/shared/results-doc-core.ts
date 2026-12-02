/**
 * Core Yjs primitives for the inspection results document, split from
 * results-doc.ts to keep that file under the file-size cap.
 *
 * The internal CRDT helpers (item seeding, element upsert/remove) plus the
 * scalar/attribute mutators every other results-doc module builds on.
 */
import * as Y from 'yjs';
import type { FindingKey } from './results-doc.types';

export type CannedTab = 'information' | 'limitations' | 'defects';

// ─── Internal helpers ─────────────────────────────────────────────────────────

/**
 * Build the fully-formed nested Y.Map structure for one item.
 * Called only when the item is absent from the results map.
 *
 * Every top-level collection is a real Yjs container so concurrent edits to the
 * same item merge with no loss. Scalar fields (rating, notes, value, …) remain
 * lazy — they are set on demand via applyItemPatch.
 */
function buildItemMap(): Y.Map<unknown> {
    const item = new Y.Map<unknown>();

    // attributes: Y.Map — structured property bag (e.g. checkbox fields)
    item.set('attributes', new Y.Map<unknown>());

    // tabs: Y.Map holding three arrays of canned-comment entries
    const tabs = new Y.Map<unknown>();
    tabs.set('information', new Y.Array<unknown>());
    tabs.set('limitations', new Y.Array<unknown>());
    tabs.set('defects', new Y.Array<unknown>());
    item.set('tabs', tabs);

    // photos: Y.Array of photo attachment Y.Maps
    item.set('photos', new Y.Array<unknown>());

    // recommendations: Y.Array of attached repair-item snapshot Y.Maps
    item.set('recommendations', new Y.Array<unknown>());

    // customComments: Y.Map holding three arrays of custom-comment Y.Maps
    const customComments = new Y.Map<unknown>();
    customComments.set('information', new Y.Array<unknown>());
    customComments.set('limitations', new Y.Array<unknown>());
    customComments.set('defects', new Y.Array<unknown>());
    item.set('customComments', customComments);

    return item;
}

/** Get the item Y.Map for `findingKey`, seeding it first if absent. */
export function getOrSeedItem(
    results: Y.Map<unknown>,
    findingKey: FindingKey,
): Y.Map<unknown> {
    if (results.get(findingKey) === undefined) {
        results.set(findingKey, buildItemMap());
    }
    return results.get(findingKey) as Y.Map<unknown>;
}

/**
 * Get a nested Y.Array on the item, tolerating items that were seeded by an
 * older buildItemMap (defensive — the field is created if absent).
 */
export function getOrCreateArray(parent: Y.Map<unknown>, key: string): Y.Array<unknown> {
    const existing = parent.get(key);
    if (existing instanceof Y.Array) return existing;
    const arr = new Y.Array<unknown>();
    parent.set(key, arr);
    return arr;
}

/** Get a nested Y.Map on the item, creating it if absent. */
export function getOrCreateMap(parent: Y.Map<unknown>, key: string): Y.Map<unknown> {
    const existing = parent.get(key);
    if (existing instanceof Y.Map) return existing;
    const map = new Y.Map<unknown>();
    parent.set(key, map);
    return map;
}

/**
 * Copy of `rows` with every repair-price key removed.
 *
 * The editor is a CRDT — a binary `Y.applyUpdate` the DO merges — so there is
 * no request to validate and no 400 to return: any key a caller invents lands
 * in the doc. `projectResults` is the boundary that decides what a finding IS,
 * because what it emits is the row every downstream reader trusts. Prices do
 * not cross it. See `scripts/check-price-capability.mjs`.
 */

/**
 * Core primitive: find a Y.Map element inside `arr` whose `identityField`
 * equals `identityValue`. Returns undefined if none matches.
 */
export function findElementByKey(
    arr: Y.Array<unknown>,
    identityField: string,
    identityValue: unknown,
): Y.Map<unknown> | undefined {
    for (let i = 0; i < arr.length; i++) {
        const el = arr.get(i);
        if (el instanceof Y.Map && el.get(identityField) === identityValue) {
            return el;
        }
    }
    return undefined;
}

/**
 * Set every own field of a plain object onto a Y.Map, one scalar at a time.
 *
 * Setting each field individually (rather than nesting the plain object as a
 * single value) keeps the element CRDT-mergeable at the field level. An array
 * field (e.g. a defect's `photos`) is stored as a plain JS array value: that is
 * deliberately LWW per element — element-level sub-array merge is out of scope
 * for this task; only the top-level collections are CRDT containers.
 */
export function assignFields(target: Y.Map<unknown>, source: Record<string, unknown>): void {
    for (const [k, v] of Object.entries(source)) {
        if (v === undefined) continue;
        target.set(k, v);
    }
}

/**
 * Upsert a Y.Map element keyed by `identityField` into `arr`: if an element
 * with the same identity exists, merge `entry`'s fields onto it; otherwise push
 * a new Y.Map built from `entry`.
 */
export function upsertElement(
    arr: Y.Array<unknown>,
    identityField: string,
    entry: Record<string, unknown>,
): void {
    const identityValue = entry[identityField];
    const existing = findElementByKey(arr, identityField, identityValue);
    if (existing) {
        assignFields(existing, entry);
        return;
    }
    const el = new Y.Map<unknown>();
    assignFields(el, entry);
    arr.push([el]);
}

/** Remove the first Y.Map element keyed by `identityField` === `identityValue`. */
export function removeElement(
    arr: Y.Array<unknown>,
    identityField: string,
    identityValue: unknown,
): void {
    for (let i = 0; i < arr.length; i++) {
        const el = arr.get(i);
        if (el instanceof Y.Map && el.get(identityField) === identityValue) {
            arr.delete(i, 1);
            return;
        }
    }
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Seed the results doc with a fully-formed nested Y.Map for each item.
 *
 * Idempotent: if the item key already exists in the map it is left untouched,
 * so existing values (rating, notes, etc.) are never clobbered.
 *
 * This satisfies Condition A — the structure is present before any client
 * begins editing, so concurrent writes to different fields of the same item
 * cannot collide on the nested Y.Map identity.
 */
export function seedResultsDoc(
    doc: Y.Doc,
    items: Array<{ findingKey: FindingKey }>,
): void {
    const results = doc.getMap<unknown>('results');

    doc.transact(() => {
        for (const { findingKey } of items) {
            if (results.get(findingKey) !== undefined) {
                // Already seeded — leave it intact.
                continue;
            }
            results.set(findingKey, buildItemMap());
        }
    });
}

/**
 * Apply a single SCALAR-field patch to an item inside a Y.Doc transaction.
 *
 * The item is expected to be pre-seeded via `seedResultsDoc`; if absent (defensive path) it is seeded first.
 *
 * This function only handles scalar fields — last-write-wins per scalar is the
 * correct semantics for them. Nested fields (attributes, tabs, photos,
 * recommendations, customComments) are NO LONGER set through this function:
 * setting a plain JS array/object here would REPLACE the seeded Yjs container
 * with a plain value, defeating CRDT merge and breaking projectResults'
 * instanceof checks. Use the dedicated container mutators below for those.
 */
export function applyItemPatch(
    doc: Y.Doc,
    findingKey: FindingKey,
    field:
        | 'rating'
        | 'notes'
        | 'value'
        | 'recommendation'
        | 'followupStatus'
        | 'followupNotes'
        | 'defectPromptDismissed'
        | 'monitorPauseDismissed'
        | 'categoryCheckDismissed',
    value: unknown,
): void {
    const results = doc.getMap<unknown>('results');
    if ((results.get(findingKey) as Y.Map<unknown> | undefined)?.get?.(field) === value) return; // already there: not a write

    doc.transact(() => {
        const item = getOrSeedItem(results, findingKey);
        item.set(field, value);
    });
}

/** Set a key on the item's `attributes` Y.Map (creates the item if absent). */
export function setItemAttribute(
    doc: Y.Doc,
    findingKey: FindingKey,
    key: string,
    value: unknown,
): void {
    const results = doc.getMap<unknown>('results');
    doc.transact(() => {
        const item = getOrSeedItem(results, findingKey);
        getOrCreateMap(item, 'attributes').set(key, value);
    });
}
