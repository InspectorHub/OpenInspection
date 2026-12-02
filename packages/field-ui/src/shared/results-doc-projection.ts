/**
 * Projection (Y.Doc <-> inspection_results.data JSON) for the results doc,
 * split from results-doc.ts to keep that file under the file-size cap.
 *
 * `loadResultsProjection` is the faithful inverse of `projectResults`:
 * after loading, projecting deep-equals the input.
 */
import * as Y from 'yjs';
import type {
    ItemEntry,
    ResultsProjection,
    PhotoEntry,
    CannedState,
    DefectState,
    RepairItemSnapshot,
    CustomCommentEntry,
} from './results-doc.types';
import { withoutRepairPriceRows } from './repair-price-keys';
import { isMetaKey } from './finding-key';
import {
    getOrSeedItem,
    getOrCreateMap,
    assignFields,
    applyItemPatch,
    setItemAttribute,
} from './results-doc-core';
import {
    appendPhoto,
    appendVideo,
    videoIdentity,
    type VideoEntry,
} from './results-doc-photos';
import {
    upsertCanned,
    upsertCustomComment,
    upsertRecommendation,
} from './results-doc-comments';

/**
 * Hydrate a Y.Doc from an existing `inspection_results.data` projection blob.
 *
 * The faithful INVERSE of `projectResults`: after `loadResultsProjection(doc, p)`,
 * `projectResults(doc)` deep-equals `p`. Used by the Durable Object (#181) to
 * import the legacy/current D1 blob on first connect so collaborative editing
 * starts from current truth instead of an empty doc (which would otherwise wipe
 * the D1 row on the first persist).
 *
 * Pure Yjs, no I/O. Idempotent: every nested collection is rebuilt through the
 * upsert-by-identity-key mutators, so re-loading the same blob never duplicates
 * array elements. The whole load runs in a single `doc.transact`.
 */
export function loadResultsProjection(doc: Y.Doc, projection: ResultsProjection): void {
    const results = doc.getMap<unknown>('results');

    doc.transact(() => {
        // Meta keys (the inspector signature) are not findings; see `isMetaKey`.
        for (const [findingKey, entry] of Object.entries(projection).filter(([key]) => !isMetaKey(key))) {
            // Idempotent structure first (Condition A): never clobber existing.
            getOrSeedItem(results, findingKey);

            // ── Scalar fields (LWW) ────────────────────────────────────────────
            // Only set fields that projectResults would surface, matching its
            // type/empty guards so the round-trip is exact.
            if (typeof entry.rating === 'string' && entry.rating.length > 0) {
                applyItemPatch(doc, findingKey, 'rating', entry.rating);
            }
            if (typeof entry.notes === 'string' && entry.notes.length > 0) {
                applyItemPatch(doc, findingKey, 'notes', entry.notes);
            }
            if (entry.value !== undefined && entry.value !== null) {
                applyItemPatch(doc, findingKey, 'value', entry.value);
            }
            if (typeof entry.recommendation === 'string' && entry.recommendation.length > 0) {
                applyItemPatch(doc, findingKey, 'recommendation', entry.recommendation);
            }
            // No estimateMin / estimateMax: re-hydrating them from an old blob
            // is how a retired capability quietly resumes.
            if (entry.followupStatus !== undefined) {
                applyItemPatch(doc, findingKey, 'followupStatus', entry.followupStatus);
            }
            if (entry.followupNotes !== undefined) {
                applyItemPatch(doc, findingKey, 'followupNotes', entry.followupNotes);
            }

            // Rating-model scheme v11.6, §3/§4 — the per-item ignore flags.
            // Only `true` is hydrated: `false` is the default.
            if (entry.defectPromptDismissed === true) {
                applyItemPatch(doc, findingKey, 'defectPromptDismissed', true);
            }
            if (entry.monitorPauseDismissed === true) {
                applyItemPatch(doc, findingKey, 'monitorPauseDismissed', true);
            }
            if (entry.categoryCheckDismissed === true) {
                applyItemPatch(doc, findingKey, 'categoryCheckDismissed', true);
            }

            // ── attributes ─────────────────────────────────────────────────────
            if (entry.attributes) {
                for (const [k, v] of Object.entries(entry.attributes)) {
                    setItemAttribute(doc, findingKey, k, v);
                }
            }

            // ── photos ─────────────────────────────────────────────────────────
            if (entry.photos) {
                for (const photo of entry.photos) {
                    // A video's `key` is empty, so keyed upsert would merge every clip into the first; it has its own identity.
                    if (photo.mediaType === 'video' && videoIdentity(photo)) appendVideo(doc, findingKey, photo as VideoEntry);
                    // A video with no identity cannot be told from any other: by key if it has one, otherwise skipped.
                    else if (photo.mediaType !== 'video' || photo.key) appendPhoto(doc, findingKey, photo);
                }
            }

            // ── tabs (information / limitations / defects) ──────────────────────
            if (entry.tabs) {
                for (const e of entry.tabs.information ?? []) {
                    upsertCanned(doc, findingKey, 'information', e);
                }
                for (const e of entry.tabs.limitations ?? []) {
                    upsertCanned(doc, findingKey, 'limitations', e);
                }
                for (const e of withoutRepairPriceRows(entry.tabs.defects ?? [])) {
                    upsertCanned(doc, findingKey, 'defects', e);
                }
            }

            // ── customComments ─────────────────────────────────────────────────
            if (entry.customComments) {
                for (const e of entry.customComments.information ?? []) {
                    upsertCustomComment(doc, findingKey, 'information', e);
                }
                for (const e of entry.customComments.limitations ?? []) {
                    upsertCustomComment(doc, findingKey, 'limitations', e);
                }
                for (const e of withoutRepairPriceRows(entry.customComments.defects ?? [])) {
                    upsertCustomComment(doc, findingKey, 'defects', e);
                }
            }

            // ── recommendations ────────────────────────────────────────────────
            if (entry.recommendations) {
                for (const rec of entry.recommendations) {
                    upsertRecommendation(doc, findingKey, rec);
                }
            }

            // ── re-inspection `original` snapshot ──────────────────────────────
            // projectResults reads `original` as a Y.Map (rating/notes scalars +
            // a photos Y.Array). It is a read-only snapshot, so LWW assignment is
            // correct. Rebuild the Y.Map in place (idempotent — overwrite).
            if (entry.original) {
                const item = getOrSeedItem(results, findingKey);
                const orig = getOrCreateMap(item, 'original');
                if (entry.original.rating !== undefined) {
                    orig.set('rating', entry.original.rating);
                }
                if (entry.original.notes !== undefined) {
                    orig.set('notes', entry.original.notes);
                }
                if (entry.original.photos && entry.original.photos.length > 0) {
                    // Replace the photos array wholesale (idempotent snapshot).
                    const photosArr = new Y.Array<unknown>();
                    for (const photo of entry.original.photos) {
                        const el = new Y.Map<unknown>();
                        assignFields(el, { ...photo });
                        photosArr.push([el]);
                    }
                    orig.set('photos', photosArr);
                }
            }
        }
    });
}

/**
 * Project the Y.Doc to the `inspection_results.data` JSON shape.
 *
 * Empty optionals are omitted so the output equals what the legacy blob
 * stored (no spurious `photos: []` / `tabs: {}` / `attributes: {}` keys).
 * Existing readers — the report service, PDF renderer — rely on this shape
 * and must receive it unchanged.
 */
export function projectResults(doc: Y.Doc): ResultsProjection {
    const results = doc.getMap<unknown>('results');
    const projection: ResultsProjection = {};

    results.forEach((rawItem, findingKey) => {
        if (!(rawItem instanceof Y.Map) || isMetaKey(findingKey)) return; // an old document may hold an empty map for a meta key

        const entry: ItemEntry = {};

        // ── Scalar fields ────────────────────────────────────────────────────

        const rating = rawItem.get('rating');
        if (typeof rating === 'string' && rating.length > 0) {
            entry.rating = rating;
        }

        const notes = rawItem.get('notes');
        if (typeof notes === 'string' && notes.length > 0) {
            entry.notes = notes;
        }

        const value = rawItem.get('value');
        if (value !== undefined && value !== null) {
            entry.value = value;
        }

        const recommendation = rawItem.get('recommendation');
        if (typeof recommendation === 'string' && recommendation.length > 0) {
            entry.recommendation = recommendation;
        }

        // No estimateMin / estimateMax read-back: a raw Y.applyUpdate can set
        // anything; not reading it is what keeps it out of the stored row.

        // ── attributes ───────────────────────────────────────────────────────

        const attributesRaw = rawItem.get('attributes');
        if (attributesRaw instanceof Y.Map && attributesRaw.size > 0) {
            entry.attributes = attributesRaw.toJSON() as Record<string, unknown>;
        }

        // ── tabs ─────────────────────────────────────────────────────────────

        const tabsRaw = rawItem.get('tabs');
        if (tabsRaw instanceof Y.Map) {
            const information = tabsRaw.get('information');
            const limitations = tabsRaw.get('limitations');
            const defects     = tabsRaw.get('defects');

            const infoArr = information instanceof Y.Array
                ? (information.toJSON() as CannedState[])
                : [];
            const limArr  = limitations instanceof Y.Array
                ? (limitations.toJSON() as CannedState[])
                : [];
            // `toJSON()` is wholesale — whatever a client put on the element
            // comes out. The defect tab is the one that used to carry money.
            const defArr  = defects instanceof Y.Array
                ? withoutRepairPriceRows(defects.toJSON() as DefectState[])
                : [];

            const tabsEntry: ItemEntry['tabs'] = {};
            if (infoArr.length > 0) tabsEntry.information = infoArr;
            if (limArr.length  > 0) tabsEntry.limitations = limArr;
            if (defArr.length  > 0) tabsEntry.defects      = defArr;

            // Only include the tabs key when at least one array is non-empty.
            if (
                infoArr.length > 0 ||
                limArr.length  > 0 ||
                defArr.length  > 0
            ) {
                entry.tabs = tabsEntry;
            }
        }

        // ── photos ───────────────────────────────────────────────────────────

        const photosRaw = rawItem.get('photos');
        if (photosRaw instanceof Y.Array && photosRaw.length > 0) {
            entry.photos = photosRaw.toJSON() as PhotoEntry[];
        }

        // ── recommendations ────────────────────────────────────────────────────

        const recsRaw = rawItem.get('recommendations');
        if (recsRaw instanceof Y.Array && recsRaw.length > 0) {
            entry.recommendations = recsRaw.toJSON() as RepairItemSnapshot[];
        }

        // ── customComments ─────────────────────────────────────────────────────

        const customRaw = rawItem.get('customComments');
        if (customRaw instanceof Y.Map) {
            const ccInfo = customRaw.get('information');
            const ccLim  = customRaw.get('limitations');
            const ccDef  = customRaw.get('defects');

            const ccInfoArr = ccInfo instanceof Y.Array
                ? (ccInfo.toJSON() as CustomCommentEntry[])
                : [];
            const ccLimArr  = ccLim instanceof Y.Array
                ? (ccLim.toJSON() as CustomCommentEntry[])
                : [];
            const ccDefArr  = ccDef instanceof Y.Array
                ? withoutRepairPriceRows(ccDef.toJSON() as CustomCommentEntry[])
                : [];

            if (ccInfoArr.length > 0 || ccLimArr.length > 0 || ccDefArr.length > 0) {
                const ccEntry: NonNullable<ItemEntry['customComments']> = {};
                if (ccInfoArr.length > 0) ccEntry.information = ccInfoArr;
                if (ccLimArr.length  > 0) ccEntry.limitations = ccLimArr;
                if (ccDefArr.length  > 0) ccEntry.defects     = ccDefArr;
                entry.customComments = ccEntry;
            }
        }

        // ── re-inspection fields ──────────────────────────────────────────────

        const originalRaw = rawItem.get('original');
        if (originalRaw instanceof Y.Map) {
            const orig: ItemEntry['original'] = {};
            const origRating = originalRaw.get('rating');
            const origNotes  = originalRaw.get('notes');
            const origPhotos = originalRaw.get('photos');

            if (origRating !== undefined) orig.rating = origRating as string | null;
            if (origNotes  !== undefined) orig.notes  = origNotes  as string | null;
            if (origPhotos instanceof Y.Array && origPhotos.length > 0) {
                orig.photos = origPhotos.toJSON() as PhotoEntry[];
            }
            entry.original = orig;
        }

        const followupStatus = rawItem.get('followupStatus');
        if (followupStatus !== undefined) {
            entry.followupStatus = followupStatus as string | null;
        }

        const followupNotes = rawItem.get('followupNotes');
        if (followupNotes !== undefined) {
            entry.followupNotes = followupNotes as string | null;
        }

        // Rating-model scheme v11.6, §3/§4 — the per-item ignore flags.
        // Only `true` is surfaced: `false` is the default, and the
        // projection stays minimal (same as the other scalar guards above).
        // Without this read-back the flags would be written to the doc and
        // never seen by the editor again.
        if (rawItem.get('defectPromptDismissed') === true) {
            entry.defectPromptDismissed = true;
        }
        if (rawItem.get('monitorPauseDismissed') === true) {
            entry.monitorPauseDismissed = true;
        }
        if (rawItem.get('categoryCheckDismissed') === true) {
            entry.categoryCheckDismissed = true;
        }

        projection[findingKey] = entry;
    });

    return projection;
}
