/**
 * Defect / recommendation / notes write helpers for the live Y.Doc results map.
 *
 * Split out of `results-binding.ts` (file-size cap): the custom-defect,
 * repair-item, defect-photo and notes helpers. Signatures mirror the editor's
 * existing write hooks (useInspection.ts) so Task 9 can swap them in 1:1.
 * `results-binding.ts` re-exports them, so existing import sites are unchanged.
 */

import type * as Y from 'yjs';
import { findingKey } from '../shared/finding-key';
import {
    applyItemPatch,
    upsertCanned,
    upsertCustomComment,
    upsertRecommendation,
    removeRecommendation,
} from '../shared/results-doc';
import type { RepairItemSnapshot } from '../shared/results-doc.types';
import { readResultMap } from './results-binding';

/**
 * Add (or merge) a custom defect entry into `customComments.defects`.
 * Keyed by `entry.id`.
 */
export function addCustomDefect(
    doc: Y.Doc,
    sectionId: string,
    itemId: string,
    entry: { id: string } & Record<string, unknown>,
    unitId: string | null = null,
): void {
    upsertCustomComment(doc, findingKey(unitId, sectionId, itemId), 'defects', entry);
}

/**
 * Add (or merge) a custom limitation entry into `customComments.limitations`.
 * Keyed by `entry.id`. The NI reason path (shared/limitations): a tapped
 * standard reason or a typed one lands here, and the report reads it as the
 * Not Inspected reason through `notInspectedReasonFor`.
 */
export function addCustomLimitation(
    doc: Y.Doc,
    sectionId: string,
    itemId: string,
    entry: { id: string } & Record<string, unknown>,
    unitId: string | null = null,
): void {
    upsertCustomComment(doc, findingKey(unitId, sectionId, itemId), 'limitations', entry);
}

/**
 * Include or exclude a custom limitation entry, mirroring `toggleCustomDefect`.
 * The entry itself stays (an excluded reason is still recorded, just not
 * printed), so the toggle only flips `included`.
 */
export function toggleCustomLimitation(
    doc: Y.Doc,
    sectionId: string,
    itemId: string,
    customId: string,
    included: boolean,
    unitId: string | null = null,
): void {
    upsertCustomComment(doc, findingKey(unitId, sectionId, itemId), 'limitations', { id: customId, included });
}

/**
 * Attach a repair-item snapshot to the finding's recommendations list.
 * Keyed by `rec.recommendationId`.
 */
export function attachRepairItem(
    doc: Y.Doc,
    sectionId: string,
    itemId: string,
    rec: RepairItemSnapshot,
    unitId: string | null = null,
): void {
    // The editor's AttachedRepairItem is structurally a RepairItemSnapshot
    // (recommendationId + summary / contractor / attachedAt) so the boundary is
    // typed — no cast. The legacy estimate keys are optional and it sets none.
    upsertRecommendation(doc, findingKey(unitId, sectionId, itemId), rec);
}

/**
 * Remove a repair-item (recommendation) snapshot from the finding.
 * Mirrors the editor's detachRepairItem(itemId, recommendationId) call.
 */
export function detachRepairItem(
    doc: Y.Doc,
    sectionId: string,
    itemId: string,
    recommendationId: string,
    unitId: string | null = null,
): void {
    removeRecommendation(doc, findingKey(unitId, sectionId, itemId), recommendationId);
}

/**
 * Flip the `included` flag on a custom defect entry in `customComments.defects`.
 * The upsert merges `included` onto the existing custom-defect Y.Map keyed by id.
 */
export function toggleCustomDefect(
    doc: Y.Doc,
    sectionId: string,
    itemId: string,
    customId: string,
    included: boolean,
    unitId: string | null = null,
): void {
    upsertCustomComment(doc, findingKey(unitId, sectionId, itemId), 'defects', { id: customId, included });
}

/**
 * Is `photo` already in `existing`?
 *
 * Dedup is by `key`, which is right for an uploaded photo and WRONG for a
 * pending offline one: every pending entry carries `key: ''` until the drain
 * swaps in its R2 key, so a plain key match declares the second photo of a
 * defect a duplicate of the first and silently drops it. Pending entries are
 * therefore deduped by `pendingId`, which is a fresh UUID per capture.
 * (Credit: NCHILLC's fork, commit 85669e05, which found this latent bug
 * while fixing offline defect photos; reimplemented here for upstream.)
 */
function isDuplicatePhoto(
    existing: ReadonlyArray<{ key: string } & Record<string, unknown>>,
    photo: { key: string } & Record<string, unknown>,
): boolean {
    if (photo.key === '' && photo.pendingId !== undefined) {
        return existing.some((p) => p.pendingId === photo.pendingId);
    }
    return existing.some((p) => p.key === photo.key);
}

/**
 * Append a photo to a canned defect's photos array (dedup — see
 * `isDuplicatePhoto`).
 * Reads the current defect state from the live doc, then replaces the photos
 * array wholesale via upsertCanned — element-level LWW is the documented
 * behavior for a defect's photos sub-array (Task 7p).
 * No-ops if the canned defect with `cannedId` is not found.
 */
export function addPhotoToCannedDefect(
    doc: Y.Doc,
    sectionId: string,
    itemId: string,
    cannedId: string,
    photo: { key: string } & Record<string, unknown>,
    unitId: string | null = null,
): void {
    const fk = findingKey(unitId, sectionId, itemId);
    const entry = readResultMap(doc)[fk];
    if (!entry) return;

    const tabs = entry.tabs as {
        defects?: Array<{ cannedId: string; photos?: Array<{ key: string } & Record<string, unknown>> }>;
    } | undefined;

    const defect = tabs?.defects?.find((d) => d.cannedId === cannedId);
    if (!defect) return;

    const existing: Array<{ key: string } & Record<string, unknown>> = defect.photos ?? [];
    if (isDuplicatePhoto(existing, photo)) return;

    const nextPhotos = [...existing, photo];
    upsertCanned(doc, fk, 'defects', { cannedId, photos: nextPhotos });
}

/**
 * Append a photo to a custom defect's photos array (dedup by key).
 * Reads the current custom defect state from the live doc, then replaces the
 * photos array wholesale via upsertCustomComment.
 * No-ops if the custom defect with `customId` is not found.
 */
export function addPhotoToCustomDefect(
    doc: Y.Doc,
    sectionId: string,
    itemId: string,
    customId: string,
    photo: { key: string } & Record<string, unknown>,
    unitId: string | null = null,
): void {
    const fk = findingKey(unitId, sectionId, itemId);
    const entry = readResultMap(doc)[fk];
    if (!entry) return;

    const customComments = entry.customComments as {
        defects?: Array<{ id: string; photos?: Array<{ key: string } & Record<string, unknown>> }>;
    } | undefined;

    const defect = customComments?.defects?.find((d) => d.id === customId);
    if (!defect) return;

    const existing: Array<{ key: string } & Record<string, unknown>> = defect.photos ?? [];
    if (isDuplicatePhoto(existing, photo)) return;

    const nextPhotos = [...existing, photo];
    upsertCustomComment(doc, fk, 'defects', { id: customId, photos: nextPhotos });
}

/**
 * Append `text` to the item's `notes` scalar field.
 *
 * Library-comment insertion join semantics:
 *   - empty existing notes → just `text`
 *   - otherwise → `oldNotes.trimEnd() + sep + text`
 *     where sep is `'\n\n'` when `withExtraNewline` is true, else `'\n'`.
 */
export function appendNote(
    doc: Y.Doc,
    sectionId: string,
    itemId: string,
    text: string,
    withExtraNewline?: boolean,
    unitId: string | null = null,
): void {
    const fk = findingKey(unitId, sectionId, itemId);
    const entry = readResultMap(doc)[fk];
    const oldNotes = (entry?.notes as string | undefined) ?? '';
    const sep = withExtraNewline ? '\n\n' : '\n';
    const merged = oldNotes ? oldNotes.trimEnd() + sep + text : text;
    applyItemPatch(doc, fk, 'notes', merged);
}
