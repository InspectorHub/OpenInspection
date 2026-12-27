// @vitest-environment happy-dom
/**
 * Speed mode's rating and Undo, apart from any layout: the queue, the last item staying up as "all rated" so it can
 * be undone, the write going to the unit the rating was made in, and a cleared '' meaning null.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useRef, useState } from "react";
import * as Y from "yjs";
import { readResultMap } from "../collab/results-binding";
import { useSpeedRating, type SpeedStateSlice } from "./useSpeedRating";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const ITEMS = [
  { id: "i1", label: "One", sectionName: "S", sectionIdx: 0, rating: null },
  { id: "i2", label: "Two", sectionName: "S", sectionIdx: 0, rating: null },
];
// Rating-model scheme v11.6, §3 — the pause tests need real severities:
// `def` is a defect level (pauses), `mon` a monitor level (pauses),
// `ok` a plain level (advances).
const LEVELS = [
  { id: "ok", label: "OK", severity: "good" },
  { id: "mon", label: "Monitor", severity: "marginal", pausesAdvance: true },
  { id: "def", label: "Def", severity: "significant", isDefect: true, pausesAdvance: true },
];

function setup(opts: { activeUnitId?: string | null; noDoc?: boolean; writesReady?: boolean; onUndoUnavailable?: () => void; results?: Record<string, Record<string, unknown>>; onIgnore?: (itemId: string, kind: "defect" | "monitor") => void; restoreRatingForUnit?: (unitId: string | null, sectionId: string, itemId: string, rating: string | null) => void } = {}) {
  const doc = new Y.Doc();
  const writes: unknown[][] = [];
  const results = opts.results ?? {};
  const hook = renderHook(
    ({ activeUnitId }: { activeUnitId: string | null }) => {
      const [speedMode, setSpeedMode] = useState(true);
      const [speedQueue, setSpeedQueue] = useState([0, 1]);
      const [speedCurrent, setSpeedCurrent] = useState(0);
      const speedItemsRef = useRef(ITEMS);
      const state: SpeedStateSlice = {
        speedMode, speedQueue, speedCurrent, speedItemsRef, ratingLevels: LEVELS,
        getResult: (itemId) => results[itemId] ?? {},
        setSpeedMode, setSpeedQueue, setSpeedCurrent,
        sectionIdForItem: () => "s1",
        setDirty: () => {},
      };
      const commitRating = (sid: string, id: string, r: string | null) => { writes.push([sid, id, r]); };
      return { state, api: useSpeedRating({ state, commitRating, doc: opts.noDoc ? null : doc, activeUnitId, writesReady: opts.writesReady, onUndoUnavailable: opts.onUndoUnavailable, onIgnore: opts.onIgnore, restoreRatingForUnit: opts.restoreRatingForUnit }) };
    },
    { initialProps: { activeUnitId: opts.activeUnitId ?? null } },
  );
  return { hook, doc, writes };
}

describe("useSpeedRating", () => {
  it("rating the last item keeps the overlay as 'all rated' for the toast, then leaves it", () => {
    const { hook } = setup();
    act(() => hook.result.current.api.speedRate(0));
    act(() => hook.result.current.api.speedRate(0));
    expect(hook.result.current.state.speedQueue).toEqual([]);
    expect(hook.result.current.state.speedMode).toBe(true);
    expect(hook.result.current.api.finishedItem?.id).toBe("i2");
    // Still up while the 3 s toast could still be showing ...
    act(() => { vi.advanceTimersByTime(3000); });
    expect(hook.result.current.state.speedMode).toBe(true);
    // ... and gone shortly after it.
    act(() => { vi.advanceTimersByTime(600); });
    expect(hook.result.current.state.speedMode).toBe(false);
  });

  it("undoing the last item puts it back in the queue, shows it again, and cancels the exit", () => {
    const { hook, writes } = setup();
    act(() => hook.result.current.api.speedRate(0));
    act(() => hook.result.current.api.speedRate(1));
    act(() => hook.result.current.api.undoSpeedRating("i2", null));
    expect(writes.at(-1)).toEqual(["s1", "i2", null]);
    expect(hook.result.current.state.speedQueue).toEqual([1]);
    expect(hook.result.current.api.finishedItem).toBeNull();
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(hook.result.current.state.speedMode).toBe(true);
  });

  it("an empty string as the previous value is written back as null", () => {
    const { hook, writes } = setup();
    act(() => hook.result.current.api.speedRate(0));
    act(() => hook.result.current.api.undoSpeedRating("i1", ""));
    expect(writes.at(-1)).toEqual(["s1", "i1", null]);
  });

  it("an Undo after the unit changed writes to the unit the rating was made in", () => {
    const { hook, doc, writes } = setup({ activeUnitId: "u1" });
    act(() => hook.result.current.api.speedRate(1));
    hook.rerender({ activeUnitId: null });
    act(() => hook.result.current.api.undoSpeedRating("i1", "ok"));
    // The write did not go through the current (common) scope's commit; it went to u1's finding in the document.
    expect(writes.filter((w) => w[2] === "ok")).toHaveLength(0);
    expect(readResultMap(doc)["u1:s1:i1"]?.rating).toBe("ok");
    expect(readResultMap(doc)["_default:s1:i1"]).toBeUndefined();
  });

  it("an Undo for another unit with no live document says so instead of doing nothing", () => {
    const onUndoUnavailable = vi.fn();
    const { hook, writes } = setup({ activeUnitId: "u1", noDoc: true, onUndoUnavailable });
    act(() => hook.result.current.api.speedRate(1));
    hook.rerender({ activeUnitId: null });
    act(() => hook.result.current.api.undoSpeedRating("i1", "ok"));
    expect(onUndoUnavailable).toHaveBeenCalledTimes(1);
    expect(writes.filter((w) => w[2] === "ok")).toHaveLength(0);
  });

  it("CONTROL - with a live document the same Undo writes and does not complain", () => {
    const onUndoUnavailable = vi.fn();
    const { hook, doc } = setup({ activeUnitId: "u1", onUndoUnavailable });
    act(() => hook.result.current.api.speedRate(1));
    hook.rerender({ activeUnitId: null });
    act(() => hook.result.current.api.undoSpeedRating("i1", "ok"));
    expect(onUndoUnavailable).not.toHaveBeenCalled();
    expect(readResultMap(doc)["u1:s1:i1"]?.rating).toBe("ok");
  });

  it("rating a Defect level pauses: the item stays in the queue", () => {
    const { hook, writes } = setup();
    let paused: boolean | undefined;
    act(() => { paused = hook.result.current.api.speedRate(2); });
    expect(paused).toBe(true);
    expect(writes).toEqual([["s1", "i1", "def"]]);
    expect(hook.result.current.state.speedQueue).toEqual([0, 1]);
    expect(hook.result.current.api.paused).toEqual({ itemId: "i1", kind: "defect", formOpen: true });
  });

  it("rating a Monitor level pauses the same way", () => {
    const { hook } = setup();
    act(() => { hook.result.current.api.speedRate(1); });
    expect(hook.result.current.state.speedQueue).toEqual([0, 1]);
    expect(hook.result.current.api.paused).toEqual({ itemId: "i1", kind: "monitor", formOpen: true });
  });

  it("CONTROL - a plain level still advances and never pauses", () => {
    const { hook } = setup();
    let paused: boolean | undefined;
    act(() => { paused = hook.result.current.api.speedRate(0); });
    expect(paused).toBe(false);
    expect(hook.result.current.state.speedQueue).toEqual([1]);
    expect(hook.result.current.api.paused).toBeNull();
  });

  it("a defect level does not pause when its Defect prompt was ignored", () => {
    const { hook } = setup({ results: { i1: { defectPromptDismissed: true } } });
    act(() => { hook.result.current.api.speedRate(2); });
    expect(hook.result.current.state.speedQueue).toEqual([1]);
    expect(hook.result.current.api.paused).toBeNull();
  });

  it("a monitor level does not pause when told not to pause on this item", () => {
    const { hook } = setup({ results: { i1: { monitorPauseDismissed: true } } });
    act(() => { hook.result.current.api.speedRate(1); });
    expect(hook.result.current.state.speedQueue).toEqual([1]);
    expect(hook.result.current.api.paused).toBeNull();
  });

  it("a custom word in defectOptions pauses like a Defect level", () => {
    const customItems = [
      { ...ITEMS[0], ratingOptions: ["Good", "Needs Repair"], ratingCustom: { defectOptions: ["Needs Repair"] } },
      ITEMS[1],
    ];
    const doc = new Y.Doc();
    const writes: unknown[][] = [];
    const hook = renderHook(() => {
      const [speedMode, setSpeedMode] = useState(true);
      const [speedQueue, setSpeedQueue] = useState([0, 1]);
      const [speedCurrent, setSpeedCurrent] = useState(0);
      const speedItemsRef = useRef(customItems);
      const state: SpeedStateSlice = {
        speedMode, speedQueue, speedCurrent, speedItemsRef, ratingLevels: LEVELS,
        getResult: () => ({}),
        setSpeedMode, setSpeedQueue, setSpeedCurrent,
        sectionIdForItem: () => "s1",
        setDirty: () => {},
      };
      const commitRating = (sid: string, id: string, r: string | null) => { writes.push([sid, id, r]); };
      return { state, api: useSpeedRating({ state, commitRating, doc, activeUnitId: null }) };
    });
    act(() => { hook.result.current.api.speedRate(1); });
    expect(writes).toEqual([["s1", "i1", "Needs Repair"]]);
    expect(hook.result.current.api.paused).toEqual({ itemId: "i1", kind: "defect", formOpen: true });
    expect(hook.result.current.state.speedQueue).toEqual([0, 1]);
  });

  it("re-rating a paused item to a plain level collapses the pause and advances", () => {
    const { hook } = setup();
    act(() => { hook.result.current.api.speedRate(2); });
    expect(hook.result.current.api.paused?.kind).toBe("defect");
    act(() => { hook.result.current.api.speedRate(0); });
    expect(hook.result.current.api.paused).toBeNull();
    expect(hook.result.current.state.speedQueue).toEqual([1]);
  });

  it("re-rating a paused item to the other pausing kind follows the rating", () => {
    const { hook } = setup();
    act(() => { hook.result.current.api.speedRate(2); });
    act(() => { hook.result.current.api.speedRate(1); });
    expect(hook.result.current.api.paused).toEqual({ itemId: "i1", kind: "monitor", formOpen: true });
    expect(hook.result.current.state.speedQueue).toEqual([0, 1]);
  });

  it("[Continue] advances and clears the pause", () => {
    const { hook } = setup();
    act(() => { hook.result.current.api.speedRate(2); });
    act(() => { hook.result.current.api.speedContinue(); });
    expect(hook.result.current.api.paused).toBeNull();
    expect(hook.result.current.state.speedQueue).toEqual([1]);
    expect(hook.result.current.state.speedCurrent).toBe(0);
  });

  it("[Skip] advances and re-queues the item at the end, once", () => {
    const { hook } = setup();
    act(() => { hook.result.current.api.speedRate(2); });
    act(() => { hook.result.current.api.speedSkip(); });
    // i1 left the front and is now last; i2 is on screen.
    expect(hook.result.current.state.speedQueue).toEqual([1, 0]);
    expect(hook.result.current.api.paused).toBeNull();
    // Rate i2 plain, then i1 comes back and pauses again.
    act(() => { hook.result.current.api.speedRate(0); });
    expect(hook.result.current.state.speedQueue).toEqual([0]);
    act(() => { hook.result.current.api.speedRate(2); });
    expect(hook.result.current.api.paused?.itemId).toBe("i1");
    // A second Skip on the re-queued item behaves as Continue: no re-queue.
    act(() => { hook.result.current.api.speedSkip(); });
    expect(hook.result.current.state.speedQueue).toEqual([]);
  });

  it("[Ignore] persists the ignore for the item, then advances", () => {
    const onIgnore = vi.fn();
    const { hook } = setup({ onIgnore });
    act(() => { hook.result.current.api.speedRate(1); });
    act(() => { hook.result.current.api.speedIgnore(); });
    expect(onIgnore).toHaveBeenCalledWith("i1", "monitor");
    expect(hook.result.current.state.speedQueue).toEqual([1]);
    expect(hook.result.current.api.paused).toBeNull();
  });

  it("Escape collapses the form only: the pause and the item stay", () => {
    const { hook } = setup();
    act(() => { hook.result.current.api.speedRate(2); });
    act(() => { hook.result.current.api.speedCollapseForm(); });
    expect(hook.result.current.api.paused).toEqual({ itemId: "i1", kind: "defect", formOpen: false });
    expect(hook.result.current.state.speedQueue).toEqual([0, 1]);
    act(() => { hook.result.current.api.speedExpandForm(); });
    expect(hook.result.current.api.paused?.formOpen).toBe(true);
  });

  it("leaving Speed Mode clears the pause", () => {
    const { hook } = setup();
    act(() => { hook.result.current.api.speedRate(2); });
    act(() => { hook.result.current.state.setSpeedMode(false); });
    expect(hook.result.current.api.paused).toBeNull();
  });

  it("Undo before first sync queues the restore instead of dropping it on the expected-current check", () => {
    // Pre-sync the rating write only queued: neither doc nor state carries
    // it yet, so expectedCurrent cannot match. The restore must queue
    // behind it (queue order makes the previous value win on flush), not
    // silently vanish with the toast.
    const { hook, writes } = setup({ writesReady: false });
    let restored = false;
    act(() => { restored = hook.result.current.api.restoreRating("i1", null, null, "ok"); });
    expect(restored).toBe(true);
    expect(writes).toEqual([["s1", "i1", null]]);
  });

  it("cross-unit Undo before first sync queues the restore in that unit instead of writing the doc directly", () => {
    // Rated in u_a pre-sync (write queued), switched to u_b, Undo inside
    // the toast window. A direct doc write here would be overwritten when
    // the queue flushes the original rating; the restore must join u_a's
    // queue behind it.
    const queued: unknown[][] = [];
    const { hook, doc } = setup({
      activeUnitId: "u_b",
      writesReady: false,
      restoreRatingForUnit: (unitId, sid, itemId, rating) => { queued.push([unitId, sid, itemId, rating]); },
    });
    let restored = false;
    act(() => { restored = hook.result.current.api.restoreRating("i1", null, "u_a", "ok"); });
    expect(restored).toBe(true);
    expect(queued).toEqual([["u_a", "s1", "i1", null]]);
    expect(readResultMap(doc)).toEqual({});
  });

  it("Undo after sync still refuses to overwrite a superseding rating", () => {
    const { hook, writes } = setup({ writesReady: true, results: { i1: { rating: "def" } } });
    let restored = true;
    act(() => { restored = hook.result.current.api.restoreRating("i1", null, null, "ok"); });
    expect(restored).toBe(false);
    expect(writes).toEqual([]);
  });
});
