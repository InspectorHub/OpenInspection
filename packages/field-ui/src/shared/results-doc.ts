/**
 * Pure Yjs helpers for the inspection results collaborative document.
 *
 * No DB, no I/O — all functions operate on a Y.Doc in memory.
 * A Durable Object will call these helpers to manage the live document state.
 *
 * The three exports implement Condition A of the migration design (#181):
 *   - `seedResultsDoc`  — pre-creates full nested structure so two clients can
 *     never lazily create the same Y.Map and race to overwrite each other.
 *   - `applyItemPatch`  — mutates a single field inside a transaction.
 *   - `projectResults`  — converts the Y.Doc to the exact `inspection_results.data`
 *     JSON shape that existing readers (report service, PDF renderer) consume,
 *     omitting empty optionals so the output matches the legacy blob.
 */

// Split into focused modules to keep this file under the file-size cap;
// this module remains the public surface — every existing import path
// keeps resolving here.
export { seedResultsDoc, applyItemPatch, setItemAttribute } from './results-doc-core';
export {
    appendPhoto,
    pushPendingPhoto,
    appendVideo,
    updatePhoto,
    removePhoto,
    revertPhoto,
    replacePhoto,
    replacePhotoByPendingId,
    reorderPhotos,
    movePhoto,
} from './results-doc-photos';
export type { VideoEntry } from './results-doc-photos';
export {
    upsertCanned,
    upsertCustomComment,
    upsertRecommendation,
    removeRecommendation,
    removeFindingKeys,
} from './results-doc-comments';
export { loadResultsProjection, projectResults } from './results-doc-projection';
