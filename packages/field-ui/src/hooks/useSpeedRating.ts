import { useCallback, useEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type * as Y from "yjs";
import { readResultMap, setRating as bindingSetRating } from "../collab/results-binding";
import { findingKey } from "./findings/shared";
import type { SpeedUndo } from "../components/editor/SpeedMode";
import {
  ratingPauseKind,
  resolveItemLevels,
  type EditorRatingLevel,
  type ItemRatingWords,
} from "../shared/rating-levels";

/** One entry of the flat list Speed mode walks. */
export interface SpeedItem {
  id: string;
  label: string;
  sectionName: string;
  sectionIdx: number;
  rating: string | null;
  /** Rating-model scheme v11.6, §2 — the item's own words + override
   *  marker, so the queue resolves this item's levels (not the global
   *  standard's) when it decides whether a rating pauses. */
  ratingOptions?: readonly string[];
  ratingCustom?: ItemRatingWords["ratingCustom"];
}

/**
 * Rating-model scheme v11.6, §3 — a paused item: the queue stopped on a
 * defect or monitor rating and the inline area is up. `formOpen` is the
 * note form itself; Escape collapses the form only, the exits stay.
 */
export interface SpeedPause {
  itemId: string;
  kind: "defect" | "monitor";
  formOpen: boolean;
}

/** The part of the editor state Speed mode reads and moves. */
export interface SpeedStateSlice {
  speedMode: boolean;
  speedQueue: number[];
  speedCurrent: number;
  speedItemsRef: MutableRefObject<SpeedItem[]>;
  ratingLevels: EditorRatingLevel[];
  getResult: (itemId: string, sectionId?: string) => Record<string, unknown>;
  setSpeedMode: Dispatch<SetStateAction<boolean>>;
  setSpeedQueue: Dispatch<SetStateAction<number[]>>;
  setSpeedCurrent: Dispatch<SetStateAction<number>>;
  sectionIdForItem: (itemId: string) => string | null;
  setDirty: (dirty: boolean) => void;
}

/** After the last item is rated the overlay stays this long, a little longer than the Undo toast, then closes. */
const SPEED_DONE_LINGER_MS = 3500;

/**
 * Speed mode's rating and Undo. Every write goes through the editor's one `commitRating`.
 *
 * - Rating takes the item out of the queue; the cursor then already points at the next one.
 * - Rating the LAST item leaves the overlay up ("all rated", showing that item) until the toast is gone, so the
 *   last rating can be undone like any other; Undo puts the item back and the overlay carries on.
 * - Undo names the item (the screen has moved on by then) and writes where the rating was made: if the unit
 *   changed in between, the write goes to the recorded unit's finding, not the one now on screen.
 * - A previous value of '' (an old document's cleared rating) is written back as null.
 * - The toast's state is held here, above any layout tree, so it survives a rotation across a breakpoint.
 *
 * Rating-model scheme v11.6, §3 — pause: rating a defect or monitor level
 * does NOT take the item out of the queue. The item stays on screen with an
 * inline area (defect note + photo entry, or notes) and three exits:
 * [Continue] advances, [Skip] advances and re-queues the item to the end
 * once per inspection (a second Skip behaves as Continue), [Ignore]
 * persistently ignores the pause for this item (written by the host) and
 * advances. An ignored pause never pauses again: a defect rating skips the
 * pause while `defectPromptDismissed` is set, a monitor rating while
 * `monitorPauseDismissed` is set.
 */
export function useSpeedRating({ state, commitRating, doc, activeUnitId, writesReady, restoreRatingForUnit, onUndoUnavailable, onIgnore }: {
  state: SpeedStateSlice;
  commitRating: (sectionId: string, itemId: string, rating: string | null) => void;
  doc: Y.Doc | null;
  activeUnitId: string | null;
  /** False in the pre-sync window, where rating writes only queue and
   *  neither doc nor state carries them yet. The Undo expected-current
   *  check must not run then: it cannot match, and the restore would be
   *  silently dropped instead of queueing behind the rating it undoes.
   *  Omitted means writes land immediately (the check always runs). */
  writesReady?: boolean;
  /** Queue a rating restore in a named unit (the findings pre-sync queue).
   *  Required for a cross-unit Undo while `writesReady === false`: the
   *  restore must queue behind the rating it undoes, because a direct doc
   *  write would be overwritten when that queue flushes. */
  restoreRatingForUnit?: (unitId: string | null, sectionId: string, itemId: string, rating: string | null) => void;
  /** Called when an Undo cannot be written (no live document to write the other unit's finding into), so the person is told instead of seeing nothing happen. */
  onUndoUnavailable?: () => void;
  /** Persist a pause ignore for one item (the host writes the collab-doc flag). */
  onIgnore?: (itemId: string, kind: "defect" | "monitor") => void;
}) {
  // The toast outlives the render that rated: what it needs later is read from refs, not from that render's closure.
  const queueRef = useRef(state.speedQueue);
  queueRef.current = state.speedQueue;
  const unitRef = useRef(activeUnitId);
  unitRef.current = activeUnitId;
  const ratedUnit = useRef(new Map<string, string | null>());
  const lastRated = useRef<SpeedItem | null>(null);
  const [pendingUndo, setPendingUndo] = useState<SpeedUndo | null>(null);
  const [paused, setPaused] = useState<SpeedPause | null>(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  // [Skip] re-queues an item once per inspection; a second Skip on the
  // re-queued item behaves as [Continue], or the queue would never finish.
  const skippedOnceRef = useRef(new Set<string>());

  /** Take the item at the cursor out of the queue, keeping the cursor valid. */
  const removeCurrentFromQueue = useCallback(() => {
    const newQueue = [...queueRef.current];
    newQueue.splice(state.speedCurrent, 1);
    state.setSpeedQueue(newQueue);
    if (newQueue.length > 0 && state.speedCurrent >= newQueue.length) state.setSpeedCurrent(newQueue.length - 1);
  }, [state]);

  const clearPause = useCallback(() => setPaused(null), []);

  const speedRate = useCallback(
    (levelIdx: number): boolean => {
      if (!state.speedMode) return false;
      const qi = state.speedQueue.at(state.speedCurrent);
      if (qi == null) return false;
      const item = state.speedItemsRef.current.at(qi);
      if (!item) return false;
      const itemLevels = resolveItemLevels(state.ratingLevels, item);
      const level = itemLevels.at(levelIdx);
      if (!level) return false;
      const sid = state.sectionIdForItem(item.id);
      if (sid) commitRating(sid, item.id, level.id);
      ratedUnit.current.set(item.id, unitRef.current);
      lastRated.current = item;
      const result = state.getResult(item.id, sid ?? undefined);
      // The pause decision is shared with the mobile checklist's inline
      // rows (`ratingPauseKind`): same defect/monitor pause, same ignores.
      const pauseKind = ratingPauseKind(level, result);
      if (pauseKind) {
        setPaused({ itemId: item.id, kind: pauseKind, formOpen: true });
        return true;
      }
      // A non-pausing rating (or an ignored pause) leaves the item: the
      // auto-expanded area collapses with it, content already written kept.
      if (pausedRef.current?.itemId === item.id) setPaused(null);
      removeCurrentFromQueue();
      return false;
    },
    [state, commitRating, removeCurrentFromQueue],
  );

  /** [Continue]: the pause is over; the item leaves the queue. */
  const speedContinue = useCallback(() => {
    if (!pausedRef.current) return;
    setPaused(null);
    removeCurrentFromQueue();
  }, [removeCurrentFromQueue]);

  /**
   * [Skip]: advance, and show the item once more later — at the end of the
   * queue. Only once per item per inspection; a second Skip behaves as
   * [Continue].
   */
  const speedSkip = useCallback(() => {
    const pause = pausedRef.current;
    if (!pause) return;
    const flatIdx = state.speedItemsRef.current.findIndex((it) => it.id === pause.itemId);
    setPaused(null);
    const newQueue = [...queueRef.current];
    newQueue.splice(state.speedCurrent, 1);
    if (flatIdx >= 0 && !skippedOnceRef.current.has(pause.itemId)) {
      skippedOnceRef.current.add(pause.itemId);
      newQueue.push(flatIdx);
    }
    state.setSpeedQueue(newQueue);
    if (newQueue.length > 0 && state.speedCurrent >= newQueue.length) state.setSpeedCurrent(newQueue.length - 1);
  }, [state]);

  /** [Ignore]: persist the ignore for this item, then advance. */
  const speedIgnore = useCallback(() => {
    const pause = pausedRef.current;
    if (!pause) return;
    onIgnore?.(pause.itemId, pause.kind);
    setPaused(null);
    removeCurrentFromQueue();
  }, [onIgnore, removeCurrentFromQueue]);

  /** Escape: collapse the inline form only — no advance, the item stays. */
  const speedCollapseForm = useCallback(() => {
    setPaused((p) => (p && p.formOpen ? { ...p, formOpen: false } : p));
  }, []);

  /** Re-open the collapsed form (the exits stay visible while collapsed). */
  const speedExpandForm = useCallback(() => {
    setPaused((p) => (p && !p.formOpen ? { ...p, formOpen: true } : p));
  }, []);

  /**
   * Write a rating back to its exact previous value ('' reads as null),
   * in the unit it was rated in — the one Undo write both quick-rating
   * surfaces share. Speed Mode's Undo adds its queue repair on top; the
   * mobile checklist's inline rows call this directly, because their item
   * never left the list. `ratedUnitId` is the unit captured when the
   * rating was made; omitted, the unit Speed Mode recorded (or the one on
   * screen) is used. `expectedCurrent` is the rating the Undo is undoing:
   * when the finding no longer carries it, a newer rating has superseded
   * the one being undone and the snapshot restore must not overwrite it.
   * Returns false when the write could not be made (no live document for
   * another unit's finding, after saying so, or a superseded rating).
   */
  const restoreRating = useCallback(
    (itemId: string, previous: string | null, ratedUnitId?: string | null, expectedCurrent?: string): boolean => {
      const sid = state.sectionIdForItem(itemId);
      if (!sid) return false;
      const restored = previous || null;
      const unit = ratedUnitId !== undefined
        ? ratedUnitId
        : ratedUnit.current.has(itemId) ? ratedUnit.current.get(itemId) ?? null : unitRef.current;
      if (expectedCurrent !== undefined && writesReady !== false) {
        const current = doc
          ? readResultMap(doc)[findingKey(unit, sid, itemId)]?.rating
          : unit === unitRef.current ? state.getResult(itemId, sid)?.rating : undefined;
        if ((typeof current === "string" && current ? current : null) !== expectedCurrent) return false;
      }
      if (unit !== unitRef.current) {
        // Pre-sync the rating only queued in its unit: the restore must
        // queue behind it there, or the flush writes the rating back over
        // a direct doc write. Without a queue entry point the restore
        // cannot be made safely, so say so instead of writing the doc.
        if (writesReady === false) {
          if (restoreRatingForUnit) {
            restoreRatingForUnit(unit, sid, itemId, restored);
            return true;
          }
          onUndoUnavailable?.();
          return false;
        }
        // The unit on screen is not the one this was rated in: write to that unit's finding directly.
        if (doc) {
          bindingSetRating(doc, sid, itemId, restored, unit);
          state.setDirty(true);
          return true;
        }
        onUndoUnavailable?.();
        return false;
      }
      commitRating(sid, itemId, restored);
      return true;
    },
    [state, commitRating, doc, writesReady, restoreRatingForUnit, onUndoUnavailable],
  );

  const undoSpeedRating = useCallback(
    (itemId: string, previous: string | null, expectedCurrent?: string) => {
      const restored = previous || null;
      const unit = ratedUnit.current.has(itemId) ? ratedUnit.current.get(itemId) ?? null : unitRef.current;
      if (!restoreRating(itemId, previous, undefined, expectedCurrent)) return;
      if (unit !== unitRef.current) return;
      if (pausedRef.current?.itemId === itemId) setPaused(null);
      if (restored) return;
      const flatIdx = state.speedItemsRef.current.findIndex((it) => it.id === itemId);
      if (flatIdx < 0 || queueRef.current.includes(flatIdx)) return;
      const queue = [...queueRef.current, flatIdx].sort((a, b) => a - b);
      state.setSpeedQueue(queue);
      state.setSpeedCurrent(queue.indexOf(flatIdx));
    },
    [state, restoreRating],
  );

  // Everything rated: linger for the toast, then close. An Undo refills the queue, which cancels this.
  const done = state.speedMode && state.speedQueue.length === 0;
  const setSpeedMode = state.setSpeedMode;
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setSpeedMode(false), SPEED_DONE_LINGER_MS);
    return () => clearTimeout(t);
  }, [done, setSpeedMode]);
  useEffect(() => {
    if (!state.speedMode) {
      setPendingUndo(null);
      setPaused(null);
    }
  }, [state.speedMode]);

  return { speedRate, undoSpeedRating, restoreRating, finishedItem: done ? lastRated.current : null, pendingUndo, setPendingUndo, paused, speedContinue, speedSkip, speedIgnore, speedCollapseForm, speedExpandForm, clearPause };
}
