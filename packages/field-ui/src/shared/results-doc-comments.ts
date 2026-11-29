/**
 * Canned/custom-comment + recommendation mutators for the results doc,
 * split from results-doc.ts to keep that file under the file-size cap.
 */
import * as Y from 'yjs';
import type {
    FindingKey,
    CannedState,
    DefectState,
    RepairItemSnapshot,
    CustomCommentEntry,
} from './results-doc.types';
import type { CannedTab } from './results-doc-core';
import {
    getOrSeedItem,
    getOrCreateArray,
    getOrCreateMap,
    upsertElement,
    removeElement,
} from './results-doc-core';

/**
 * Upsert a canned-comment entry into `tabs[tab]`, keyed by `cannedId`.
 * Provided fields are merged onto the existing entry (or a new one is created).
 */
export function upsertCanned(
    doc: Y.Doc,
    findingKey: FindingKey,
    tab: CannedTab,
    entry: Partial<CannedState & DefectState> & { cannedId: string },
): void {
    const results = doc.getMap<unknown>('results');
    doc.transact(() => {
        const item = getOrSeedItem(results, findingKey);
        const tabs = getOrCreateMap(item, 'tabs');
        upsertElement(getOrCreateArray(tabs, tab), 'cannedId', { ...entry });
    });
}

/**
 * Upsert a custom-comment entry into `customComments[tab]`, keyed by `id`.
 * Provided fields are merged onto the existing entry (or a new one is created).
 */
export function upsertCustomComment(
    doc: Y.Doc,
    findingKey: FindingKey,
    tab: CannedTab,
    entry: Partial<CustomCommentEntry> & { id: string },
): void {
    const results = doc.getMap<unknown>('results');
    doc.transact(() => {
        const item = getOrSeedItem(results, findingKey);
        const cc = getOrCreateMap(item, 'customComments');
        upsertElement(getOrCreateArray(cc, tab), 'id', { ...entry });
    });
}

/**
 * Upsert a repair-item snapshot into the item's `recommendations` Y.Array,
 * keyed by `recommendationId`.
 */
export function upsertRecommendation(
    doc: Y.Doc,
    findingKey: FindingKey,
    rec: RepairItemSnapshot,
): void {
    const results = doc.getMap<unknown>('results');
    doc.transact(() => {
        const item = getOrSeedItem(results, findingKey);
        upsertElement(
            getOrCreateArray(item, 'recommendations'),
            'recommendationId',
            { ...rec },
        );
    });
}

/** Remove the recommendation snapshot matching `recommendationId`. */
export function removeRecommendation(
    doc: Y.Doc,
    findingKey: FindingKey,
    recommendationId: string,
): void {
    const results = doc.getMap<unknown>('results');
    doc.transact(() => {
        const item = getOrSeedItem(results, findingKey);
        removeElement(
            getOrCreateArray(item, 'recommendations'),
            'recommendationId',
            recommendationId,
        );
    });
}

/**
 * Delete each key in `keys` from `doc.getMap('results')` in a single transaction.
 *
 * Used by the DO restructure path (D8): when a templateSnapshot edit removes a
 * section or item, the corresponding findingKey entry is purged from the live doc
 * so the projection no longer includes stale keys. The change is broadcast to all
 * clients via broadcastRestore() (same convergence guarantee as restore).
 *
 * No-op when `keys` is empty (avoids an unnecessary transaction).
 * Silently ignores keys that are absent — idempotent.
 */
export function removeFindingKeys(doc: Y.Doc, keys: string[]): void {
    if (keys.length === 0) return;
    const results = doc.getMap<unknown>('results');
    doc.transact(() => {
        for (const k of keys) {
            results.delete(k);
        }
    });
}
