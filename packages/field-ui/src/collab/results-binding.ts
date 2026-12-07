/**
 * Bridges a live Y.Doc (from `use-results-doc.ts`) to the editor's in-memory
 * ResultMap, and provides write helpers that mirror the editor's existing hook
 * signatures so Task 9 can swap them in 1:1.
 *
 * NO React import. NO import of packages/field-ui/src/hooks/useInspection.ts (React-heavy).
 */

import type * as Y from 'yjs';
import { findingKey, parseFindingKey } from '../shared/finding-key';
import {
    projectResults,
    applyItemPatch,
    setItemAttribute as docSetItemAttribute,
    appendPhoto as docAppendPhoto,
    appendVideo as docAppendVideo,
    type VideoEntry,
    upsertCanned,
} from '../shared/results-doc';

// ─── ResultMap type ──────────────────────────────────────────────────────────
//
// Must stay structurally identical to `ResultMap` in `packages/field-ui/src/hooks/useInspection.ts`.
// It is a plain alias — no drift risk because the type is Record<string, Record<string, unknown>>.
// We define it locally to keep this file React-free.

/** Structural alias of `ResultMap` from `packages/field-ui/src/hooks/useInspection.ts`. Do not let this drift. */
export type ResultMap = Record<string, Record<string, unknown>>;

// ─── Read model ───────────────────────────────────────────────────────────────

/**
 * Build the dual-keyed ResultMap the editor consumes from the live doc.
 *
 * For each composite finding key (e.g. `_default:s1:i1`) the entry is stored
 * under BOTH the composite key AND the bare itemId. This mirrors the dual-key
 * writes in `useInspection.ts` that `getResult(itemId, sectionId?)` relies on.
 *
 * Phase U (per-unit keying) note: this projection stays FULL-SCOPE — it emits
 * every unit's composite key (`_default:…`, `u1:…`, `u2:…`) plus the bare
 * itemId. In per-unit mode two units share the same itemId, so the bare key is
 * ambiguous (last write wins). Scoping is therefore done at the READ-RESOLVER
 * layer (`getResult` / the item-list read), which resolves the composite
 * `findingKey(activeUnitId, sectionId, itemId)` and only falls back to the bare
 * itemId when `activeUnitId === null` (the `_default` view). Keeping the
 * projection full-scope means a `_default`-only doc produces byte-identical
 * output to before this change, and no re-projection is needed when the active
 * unit changes. See finding-key.ts / Phase U Batch C1.
 */
export function readResultMap(doc: Y.Doc): ResultMap {
    const projection = projectResults(doc);
    const result: ResultMap = {};

    for (const [key, entry] of Object.entries(projection)) {
        const { itemId } = parseFindingKey(key);
        // Cast is safe: ItemEntry fields are all Record<string, unknown>-compatible.
        const asRecord = entry as Record<string, unknown>;
        result[key]    = asRecord;
        result[itemId] = asRecord; // same object reference — mirrors editor's dual-key pattern
    }

    return result;
}

/**
 * Observe the doc's results map deeply; call `onChange(readResultMap(doc))` on
 * any change. Returns an unsubscribe function.
 */
export function bindResultMap(
    doc: Y.Doc,
    onChange: (next: ResultMap) => void,
): () => void {
    const handler = (): void => {
        onChange(readResultMap(doc));
    };
    doc.getMap('results').observeDeep(handler);
    return () => doc.getMap('results').unobserveDeep(handler);
}

// ─── Write helpers ────────────────────────────────────────────────────────────
//
// Signatures mirror the editor's existing write hooks (useInspection.ts) so
// Task 9 can swap them in 1:1. Each helper resolves the composite finding key
// and routes to the Task 7p mutator in results-doc.ts.
//
// Phase U (Batch C1): each helper accepts an OPTIONAL trailing
// `unitId: string | null` (default `null`) that is threaded into
// `findingKey(unitId, …)`. `null` yields the `_default` scope, so every existing
// call site (and every existing test) is byte-identical to before. A non-null
// unit id writes ONLY that unit's finding (`u1:sectionId:itemId`), so two units
// carrying the SAME itemId never collide. The param is trailing-optional (rather
// than a required scope arg) precisely to keep this a zero-behavior-change,
// zero-call-site-churn refactor until the scope switcher (Batch C2) lands.

/** Set the rating scalar on a finding (last-write-wins via CRDT scalar). */
export function setRating(
    doc: Y.Doc,
    sectionId: string,
    itemId: string,
    rating: string | null,
    unitId: string | null = null,
): void {
    applyItemPatch(doc, findingKey(unitId, sectionId, itemId), 'rating', rating);
}

/** Set the inspector notes scalar on a finding. */
export function setNotes(
    doc: Y.Doc,
    sectionId: string,
    itemId: string,
    notes: string,
    unitId: string | null = null,
): void {
    applyItemPatch(doc, findingKey(unitId, sectionId, itemId), 'notes', notes);
}

/** Set the non-rated value scalar on a finding (boolean/text/number/select/etc.). */
export function setValue(
    doc: Y.Doc,
    sectionId: string,
    itemId: string,
    value: unknown,
    unitId: string | null = null,
): void {
    applyItemPatch(doc, findingKey(unitId, sectionId, itemId), 'value', value);
}

/** Set a key on the finding's structured `attributes` property bag. */
export function setItemAttribute(
    doc: Y.Doc,
    sectionId: string,
    itemId: string,
    key: string,
    value: unknown,
    unitId: string | null = null,
): void {
    docSetItemAttribute(doc, findingKey(unitId, sectionId, itemId), key, value);
}

/**
 * Toggle a canned comment entry in the given tab (`information`, `limitations`,
 * or `defects`). Uses `upsertCanned` — CRDT-safe, keyed by `cannedId`.
 */
export function toggleCanned(
    doc: Y.Doc,
    sectionId: string,
    itemId: string,
    tab: 'information' | 'limitations' | 'defects',
    cannedId: string,
    included: boolean,
    unitId: string | null = null,
): void {
    upsertCanned(doc, findingKey(unitId, sectionId, itemId), tab, { cannedId, included });
}

/**
 * Merge per-defect override fields (location, category, photos, …) onto a
 * canned defect entry. Routed through `upsertCanned('defects', …)`.
 */
export function setDefectFields(
    doc: Y.Doc,
    sectionId: string,
    itemId: string,
    cannedId: string,
    patch: Record<string, unknown>,
    unitId: string | null = null,
): void {
    upsertCanned(doc, findingKey(unitId, sectionId, itemId), 'defects', { cannedId, ...patch });
}

/** Add a finished video clip to the finding's photo array, by the clip's own identity (not by `key`). */
export function appendVideo(
    doc: Y.Doc,
    sectionId: string,
    itemId: string,
    video: VideoEntry,
    unitId: string | null = null,
): void {
    docAppendVideo(doc, findingKey(unitId, sectionId, itemId), video);
}

/** Append (or merge) a photo attachment to the finding's photo array. */
export function appendPhoto(
    doc: Y.Doc,
    sectionId: string,
    itemId: string,
    photo: { key: string } & Record<string, unknown>,
    unitId: string | null = null,
): void {
    docAppendPhoto(doc, findingKey(unitId, sectionId, itemId), photo);
}

// ─── Split-out helpers (re-exported so existing import sites keep working) ──

export {
    reorderPhotos,
    movePhoto,
    removePhoto,
    revertPhoto,
    setPhotoCrop,
    setPhotoAnnotation,
    appendPendingPhoto,
    markPhotoPending,
    resolvePendingPhoto,
} from './results-binding-photos';
export {
    addCustomDefect,
    addCustomLimitation,
    toggleCustomLimitation,
    attachRepairItem,
    detachRepairItem,
    toggleCustomDefect,
    addPhotoToCannedDefect,
    addPhotoToCustomDefect,
    appendNote,
} from './results-binding-defects';
