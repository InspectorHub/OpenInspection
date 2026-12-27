/**
 * Pure (React-free) collab write-API builder for the inspection editor.
 *
 * `useFindings` returns ~19 write functions. When the `collabEditing` flag is on
 * and a live Y.Doc is present, the editor must route those writes to the Y.Doc
 * (via `./results-binding`) instead of the legacy fetcher / offline-queue path.
 * To keep this unit-testable without a React render harness, the collab write
 * surface lives here as a PURE builder and `useFindings` returns it 1:1.
 *
 * Every returned function's signature MUST match the legacy `useFindings`
 * return EXACTLY so the editor calls them unchanged. See #181 PR-C, Task 9b.
 *
 * NO React import.
 */

import type * as Y from 'yjs';
import { findingKey } from '../shared/finding-key';
import { applyItemPatch } from '../shared/results-doc-core';
import { orderPhotoBatch as docOrderPhotoBatch, type BatchPhotoName } from '../shared/photo-batch-order';
import { cloneByScope } from '../shared/findings-shared';
import type { VideoEntry } from '../shared/results-doc';
import type {
    AttachedRepairItem,
    CustomCommentEntry,
} from '../shared/findings-shared';
import type { ResultMap } from './results-binding';
import {
    setRating as bindingSetRating,
    setNotes as bindingSetNotes,
    setValue as bindingSetValue,
    setItemAttribute as bindingSetItemAttribute,
    toggleCanned as bindingToggleCanned,
    setDefectFields as bindingSetDefectFields,
    appendPhoto as bindingAppendPhoto,
    appendVideo as bindingAppendVideo,
    appendNote as bindingAppendNote,
    addCustomDefect as bindingAddCustomDefect,
    toggleCustomDefect as bindingToggleCustomDefect,
    addCustomLimitation as bindingAddCustomLimitation,
    toggleCustomLimitation as bindingToggleCustomLimitation,
    attachRepairItem as bindingAttachRepairItem,
    detachRepairItem as bindingDetachRepairItem,
    addPhotoToCannedDefect as bindingAddPhotoToCannedDefect,
    addPhotoToCustomDefect as bindingAddPhotoToCustomDefect,
} from './results-binding';

/** Save-status the editor surfaces. Mirrors the legacy `setSaveStatus` arg. */
type SaveStatus = 'idle' | 'saving' | 'saved' | 'saved-local' | 'error';

/**
 * The deps the editor wires in (all already available on the editor side).
 * `getResult` reads `results` (which the editor feeds from the doc projection
 * via `bindResultMap`); `setResults` is only used for the optimistic notes echo.
 */
export interface CollabFindingsDeps {
    getResult: (itemId: string, sectionId?: string) => Record<string, unknown>;
    sectionIdForItem: (itemId: string) => string | null;
    setResults: (fn: (prev: ResultMap) => ResultMap) => void;
    setDirty: (v: boolean) => void;
    setSaveStatus: (s: SaveStatus) => void;
    /**
     * Phase U (Batch C1) — the editor's active per-unit scope. `null`/undefined
     * (the default) means the `_default` common scope, so behavior is identical
     * to before this change. When a unit is active every write is keyed to that
     * unit (`findingKey(activeUnitId, …)`), so two units sharing an itemId never
     * collide. `getResult` is supplied ALREADY scoped by the editor, so reads
     * here go through it unchanged.
     */
    activeUnitId?: string | null;
}

/**
 * The collab write API — structurally identical to the legacy `useFindings`
 * return so the editor can consume it without changes.
 */
export interface CollabFindingsApi {
    /**
     * Doc-synced: `true` when writes land in the doc (and the projection)
     * immediately, `false` while the doc is still connecting and writes
     * queue invisibly (#477) until the first sync flushes them. Callers
     * that move the inspector off the item they just rated (keyboard
     * auto-advance) must not do so while this is `false` — the rating
     * would not be visible yet (hotkeys e2e, PR #551 CI).
     */
    ready: boolean;
    getResult: (itemId: string, sectionId?: string) => Record<string, unknown>;
    setRating: (sectionId: string, itemId: string, rating: string | null) => void;
    setRatingForUnit?: (unitId: string | null, sectionId: string, itemId: string, rating: string | null) => void; // cross-unit Undo restore; pre-sync queues in that unit
    setNotes: (sectionId: string, itemId: string, notes: string) => void;
    commitNotes: (sectionId: string, itemId: string, notes: string) => void;
    setItemValue: (sectionId: string, itemId: string, value: unknown) => void;
    /**
     * One key of a finding's structured `attributes` bag — the equipment and
     * choice sub-fields an item declares, and the source 47 statutory
     * `item_attribute` bindings read.
     *
     * ⚠️ It belongs HERE and not on a fetcher intent, and that distinction was
     * the whole bug: `inspection-edit.tsx` submitted a `set-item-attribute`
     * intent that no action ever handled, and even a write that DID reach D1
     * was erased by the next flush of the collab doc, which knew nothing about
     * it. Collaboration is the only editor write path (see `useFindings`), so
     * an attribute has to travel the same road as a rating or a note.
     */
    setItemAttribute: (sectionId: string, itemId: string, attributeId: string, value: unknown) => void;
    toggleCannedComment: (
        sectionId: string,
        itemId: string,
        tabName: string,
        cannedId: string,
        included: boolean,
    ) => void;
    setDefectFields: (
        sectionId: string,
        itemId: string,
        cannedId: string,
        patch: { location?: string | null; trade?: string | null; deadline?: string | null; timeframe?: string | null; category?: string | null },
    ) => void;
    insertComment: (
        sectionId: string,
        itemId: string,
        text: string,
        withExtraNewline?: boolean,
    ) => void;
    cloneLast: (
        sectionId: string,
        itemId: string,
        sectionItems: Array<{ id: string }>,
        scope: 'rating' | 'rating_notes',
    ) => boolean;
    batchSetRating: (
        sectionId: string,
        items: Array<{ id: string }>,
        selected: Record<string, boolean>,
        levelId: string,
    ) => number;
    addPhotoToItem: (itemId: string, photoKey: string, entry?: Record<string, unknown>) => void;
    /** Add a finished clip to the item. `true` when it was written into the document, `false` when it could not be (an item the
     *  editor cannot place): the caller must not tell the user it worked. */
    addVideoToItem: (itemId: string, video: VideoEntry) => boolean;
    addPhotoToDefect: (
        itemId: string,
        target: { kind: 'canned' | 'custom'; id: string },
        photoKey: string, entry?: Record<string, unknown>,
    ) => void;
    /** Put an upload batch's photos on the item back in selection order; see `orderPhotoBatch` in shared/photo-batch-order. */
    orderPhotoBatch: (itemId: string, selection: ReadonlyArray<BatchPhotoName>) => void;
    getPhotoCount: (itemId: string) => number;
    addCustomDefect: (sectionId: string, itemId: string, defect: CustomCommentEntry) => void;
    /**
     * #514 — edit a saved custom defect in place. An edit IS an add with the
     * same id: `upsertCustomComment` merges by `id`, so the title, comment,
     * category and trade are overwritten while the defect's photos and
     * `included` flag survive. The caller passes `comment: ''` / `trade: null`
     * explicitly to clear a value — an omitted key is left alone by the merge.
     */
    updateCustomDefect: (sectionId: string, itemId: string, defect: CustomCommentEntry) => void;
    toggleCustomDefect: (sectionId: string, itemId: string, customId: string, included: boolean) => void;
    /** NI reason path (shared/limitations): a tapped or typed custom limitation. */
    addCustomLimitation: (sectionId: string, itemId: string, limitation: CustomCommentEntry) => void;
    toggleCustomLimitation: (sectionId: string, itemId: string, customId: string, included: boolean) => void;
    /**
     * Rating-model scheme v11.6, §3/§4 — write one of the three per-item
     * ignore flags (`defectPromptDismissed`, `monitorPauseDismissed`,
     * `categoryCheckDismissed`). The flags live on the item's Y.Map entry,
     * so they travel with the inspection draft (offline sync included) —
     * never local UI state.
     */
    setItemFlag: (
        sectionId: string,
        itemId: string,
        flag: 'defectPromptDismissed' | 'monitorPauseDismissed' | 'categoryCheckDismissed',
        value: boolean,
    ) => void;
    attachRepairItem: (itemId: string, snap: AttachedRepairItem) => void;
    detachRepairItem: (itemId: string, recommendationId: string) => void;
    debounceSave: () => void;
    saveNow: () => void;
}

/**
 * Build the collab write API. Every write goes to `doc` via the binding; reads
 * go through `deps.getResult` (the editor feeds it from the doc projection).
 */
export function buildCollabFindingsApi(doc: Y.Doc, deps: CollabFindingsDeps): CollabFindingsApi {
    const { getResult, sectionIdForItem, setResults, setDirty, setSaveStatus } = deps;
    // Phase U (Batch C1): resolve the active per-unit scope once. `null` = the
    // `_default` common scope (byte-identical to pre-Phase-U behavior). Threaded
    // into every write binding so a non-null unit keys ONLY that unit's finding.
    const unit = deps.activeUnitId ?? null;

    const setRating = (sectionId: string, itemId: string, rating: string | null): void => { bindingSetRating(doc, sectionId, itemId, rating, unit); setDirty(true); };
    const setRatingForUnit = (unitId: string | null, sectionId: string, itemId: string, rating: string | null): void => { bindingSetRating(doc, sectionId, itemId, rating, unitId); setDirty(true); };

    // OPTIMISTIC LOCAL ONLY — do NOT write the doc here. Writing every keystroke
    // through the doc/observer round-trips back into `results` and jumps the
    // textarea cursor. The doc write happens on blur via `commitNotes`.
    //
    // Phase U (Batch C1): the bare `itemId` slot holds only ONE unit's entry, so
    // we only mirror the echo there in the common scope (`unit == null`) — the
    // legacy dual-key read pattern. Under a real unit the composite key IS what
    // the read resolvers consult, so writing the shared bare slot would leak this
    // unit's optimistic notes into another unit that lacks a composite entry.
    const setNotes = (sectionId: string, itemId: string, notes: string): void => {
        const key = findingKey(unit, sectionId, itemId);
        setResults((prev) => {
            const bare = unit == null ? ((prev[itemId] as Record<string, unknown>) || {}) : {};
            const merged = {
                ...((prev[key] as Record<string, unknown>) || {}),
                ...bare,
                notes,
            };
            return unit == null
                ? { ...prev, [key]: merged, [itemId]: merged }
                : { ...prev, [key]: merged };
        });
        setDirty(true);
    };

    const commitNotes = (sectionId: string, itemId: string, notes: string): void => {
        bindingSetNotes(doc, sectionId, itemId, notes, unit);
        setDirty(true);
    };

    const setItemValue = (sectionId: string, itemId: string, value: unknown): void => {
        bindingSetValue(doc, sectionId, itemId, value, unit);
        setDirty(true);
    };

    const setItemAttribute = (
        sectionId: string, itemId: string, attributeId: string, value: unknown,
    ): void => {
        // MERGED into the attributes Y.Map by key, never replaced whole: an item
        // carries up to a dozen attributes and two inspectors can answer two of
        // them at once. `docSetItemAttribute` sets one key inside the seeded
        // container, which is what keeps that a CRDT merge rather than a race.
        bindingSetItemAttribute(doc, sectionId, itemId, attributeId, value, unit);
        setDirty(true);
    };

    const setItemFlag = (
        sectionId: string,
        itemId: string,
        flag: 'defectPromptDismissed' | 'monitorPauseDismissed' | 'categoryCheckDismissed',
        value: boolean,
    ): void => {
        applyItemPatch(doc, findingKey(unit, sectionId, itemId), flag, value);
        setDirty(true);
    };

    /**
     * Rating-model scheme v11.6, §3/§4 — an ignore voids when the comments
     * it was about change. Toggling a defect comment OFF (the only way a
     * defect comment is "deleted" in this system) clears the Defect-prompt
     * ignore, so the prompt comes back when the item is again rated defect
     * with no comment; toggling a defect comment either way clears the
     * [Check category] ignore, whose row is about the comment set as it stands.
     * Toggling an information/limitations comment touches neither flag.
     */
    const voidStaleSummaryIgnores = (sectionId: string, itemId: string, included: boolean): void => {
        const key = findingKey(unit, sectionId, itemId);
        if (!included) applyItemPatch(doc, key, 'defectPromptDismissed', false);
        applyItemPatch(doc, key, 'categoryCheckDismissed', false);
    };

    const toggleCannedComment = (
        sectionId: string,
        itemId: string,
        tabName: string,
        cannedId: string,
        included: boolean,
    ): void => {
        bindingToggleCanned(doc, sectionId, itemId, tabName as 'information' | 'limitations' | 'defects', cannedId, included, unit);
        if (tabName === 'defects') voidStaleSummaryIgnores(sectionId, itemId, included);
        setDirty(true);
    };

    const setDefectFields = (
        sectionId: string,
        itemId: string,
        cannedId: string,
        patch: { location?: string | null; trade?: string | null; deadline?: string | null; timeframe?: string | null; category?: string | null },
    ): void => {
        bindingSetDefectFields(doc, sectionId, itemId, cannedId, patch as Record<string, unknown>, unit);
        setDirty(true);
    };

    const insertComment = (
        sectionId: string,
        itemId: string,
        text: string,
        withExtraNewline = false,
    ): void => {
        bindingAppendNote(doc, sectionId, itemId, text, withExtraNewline, unit);
        setDirty(true);
    };

    // Mirrors the legacy cloneLast: scan `sectionItems` backwards from `itemId`
    // for the first prior item with a rating, then project by scope onto the
    // target finding. Writes go straight to the doc (rating scalar always; notes
    // scalar when the scope carries it).
    const cloneLast = (
        sectionId: string,
        itemId: string,
        sectionItems: Array<{ id: string }>,
        scope: 'rating' | 'rating_notes',
    ): boolean => {
        const activeIdx = sectionItems.findIndex((it) => it.id === itemId);
        let priorResult: Record<string, unknown> | null = null;
        for (let i = activeIdx - 1; i >= 0; i--) {
            const r = getResult(sectionItems[i].id, sectionId);
            if (r && r.rating) {
                priorResult = r;
                break;
            }
        }
        if (!priorResult) return false;
        const projected = cloneByScope(priorResult, scope);
        if ('rating' in projected) {
            bindingSetRating(doc, sectionId, itemId, (projected.rating as string | null) ?? null, unit);
        }
        if ('notes' in projected && typeof projected.notes === 'string') {
            bindingSetNotes(doc, sectionId, itemId, projected.notes, unit);
        }
        setDirty(true);
        return true;
    };

    const batchSetRating = (
        sectionId: string,
        items: Array<{ id: string }>,
        selected: Record<string, boolean>,
        levelId: string,
    ): number => {
        let count = 0;
        for (const item of items) {
            if (!selected[item.id]) continue;
            bindingSetRating(doc, sectionId, item.id, levelId, unit);
            count++;
        }
        setDirty(true);
        return count;
    };

    const addPhotoToItem = (itemId: string, photoKey: string, entry?: Record<string, unknown>): void => {
        const sid = sectionIdForItem(itemId);
        if (!sid) return;
        bindingAppendPhoto(doc, sid, itemId, { ...entry, key: photoKey }, unit);
        setDirty(true);
    };

    const addVideoToItem = (itemId: string, video: VideoEntry): boolean => {
        const sid = sectionIdForItem(itemId);
        if (!sid) return false;
        bindingAppendVideo(doc, sid, itemId, video, unit);
        setDirty(true);
        return true;
    };

    const addPhotoToDefect = (
        itemId: string,
        target: { kind: 'canned' | 'custom'; id: string },
        photoKey: string, entry?: Record<string, unknown>,
    ): void => {
        const sid = sectionIdForItem(itemId);
        if (!sid) return;
        if (target.kind === 'canned') {
            bindingAddPhotoToCannedDefect(doc, sid, itemId, target.id, { ...entry, key: photoKey }, unit);
        } else {
            bindingAddPhotoToCustomDefect(doc, sid, itemId, target.id, { ...entry, key: photoKey }, unit);
        }
        setDirty(true);
    };

    const orderPhotoBatch = (itemId: string, selection: ReadonlyArray<BatchPhotoName>): void => {
        const sid = sectionIdForItem(itemId);
        if (!sid) return;
        docOrderPhotoBatch(doc, findingKey(unit, sid, itemId), selection);
    };

    // Mirrors the legacy read: count `photos` on the resolved entry.
    const getPhotoCount = (itemId: string): number => {
        const r = getResult(itemId);
        const photos = r.photos as unknown[] | undefined;
        return Array.isArray(photos) ? photos.length : 0;
    };

    const addCustomDefect = (sectionId: string, itemId: string, defect: CustomCommentEntry): void => {
        // CustomCommentEntry has no index signature; the binding only needs `id`
        // plus arbitrary fields. Widen via unknown (structurally compatible).
        bindingAddCustomDefect(doc, sectionId, itemId, defect as unknown as { id: string } & Record<string, unknown>, unit);
        // Rating-model scheme v11.6, §4 — a new defect comment changes the
        // [Check category] row's comment set; a stale ignore must not hide it.
        applyItemPatch(doc, findingKey(unit, sectionId, itemId), 'categoryCheckDismissed', false);
        setDirty(true);
    };

    // #514 — the same upsert as an add, keyed by the existing id (see the
    // interface comment): the merge overwrites the edited fields and keeps
    // the rest. An edit can also change the category, so the same stale-ignore
    // clearing applies as for an add.
    const updateCustomDefect = (sectionId: string, itemId: string, defect: CustomCommentEntry): void => {
        addCustomDefect(sectionId, itemId, defect);
    };

    const toggleCustomDefect = (
        sectionId: string,
        itemId: string,
        customId: string,
        included: boolean,
    ): void => {
        bindingToggleCustomDefect(doc, sectionId, itemId, customId, included, unit);
        voidStaleSummaryIgnores(sectionId, itemId, included);
        setDirty(true);
    };

    const addCustomLimitation = (sectionId: string, itemId: string, limitation: CustomCommentEntry): void => {
        bindingAddCustomLimitation(doc, sectionId, itemId, limitation as unknown as { id: string } & Record<string, unknown>, unit);
        setDirty(true);
    };

    const toggleCustomLimitation = (
        sectionId: string,
        itemId: string,
        customId: string,
        included: boolean,
    ): void => {
        bindingToggleCustomLimitation(doc, sectionId, itemId, customId, included, unit);
        setDirty(true);
    };

    const attachRepairItem = (itemId: string, snap: AttachedRepairItem): void => {
        const sid = sectionIdForItem(itemId);
        if (!sid) return;
        bindingAttachRepairItem(doc, sid, itemId, snap, unit);
        setDirty(true);
    };

    const detachRepairItem = (itemId: string, recommendationId: string): void => {
        const sid = sectionIdForItem(itemId);
        if (!sid) return;
        bindingDetachRepairItem(doc, sid, itemId, recommendationId, unit);
        setDirty(true);
    };

    // No-op in collab: the Durable Object persists the doc; there is no save-all
    // round-trip to debounce or flush. #477 — the write reached the LOCAL doc
    // only, so this reports 'saved-local' ("Saved on this device"), never
    // 'saved': the server has not confirmed it yet. The editor promotes
    // 'saved-local' to 'saved' on the collab sync step.
    const debounceSave = (): void => {
        setSaveStatus('saved-local');
    };
    const saveNow = (): void => {
        setSaveStatus('saved-local');
    };

    return {
        // The live API is only handed out once the doc has synced (see
        // `useFindings`): a write through it lands in the doc immediately.
        ready: true,
        getResult,
        setRating,
        setRatingForUnit,
        setNotes,
        commitNotes,
        setItemValue,
        setItemAttribute,
        toggleCannedComment,
        setDefectFields,
        insertComment,
        cloneLast,
        batchSetRating,
        addPhotoToItem,
        addVideoToItem,
        addPhotoToDefect,
        orderPhotoBatch,
        getPhotoCount,
        addCustomDefect,
        updateCustomDefect,
        toggleCustomDefect,
        addCustomLimitation,
        toggleCustomLimitation,
        setItemFlag,
        attachRepairItem,
        detachRepairItem,
        debounceSave,
        saveNow,
    };
}
