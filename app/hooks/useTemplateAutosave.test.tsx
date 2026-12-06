// @vitest-environment happy-dom
/**
 * #480 — autosave fires once, a few seconds after the last change, through
 * the plain submit path; a failed save does not retry itself forever; Ctrl+S
 * takes the manual-save path (dialogs included).
 */
import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { useTemplateAutosave, TEMPLATE_AUTOSAVE_DELAY_MS } from "./useTemplateAutosave";

function renderAutosave(props: {
  dirty?: boolean;
  saving?: boolean;
  paused?: boolean;
  stateKey?: string;
  onAutosave?: () => void;
  onManualSave?: () => void;
}) {
  const onAutosave = props.onAutosave ?? vi.fn();
  const onManualSave = props.onManualSave ?? vi.fn();
  const utils = renderHook(
    ({ dirty, saving, paused, stateKey }) =>
      useTemplateAutosave({
        dirty,
        saving,
        paused,
        stateKey,
        onAutosave,
        onManualSave,
      }),
    {
      initialProps: {
        dirty: props.dirty ?? false,
        saving: props.saving ?? false,
        paused: props.paused ?? false,
        stateKey: props.stateKey ?? "k0",
      },
    },
  );
  return { ...utils, onAutosave, onManualSave };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useTemplateAutosave", () => {
  it("does not fire while clean", () => {
    const { onAutosave } = renderAutosave({ dirty: false });
    act(() => {
      vi.advanceTimersByTime(TEMPLATE_AUTOSAVE_DELAY_MS + 1000);
    });
    expect(onAutosave).not.toHaveBeenCalled();
  });

  it("fires once after the delay when dirty", () => {
    const { onAutosave } = renderAutosave({ dirty: true });
    act(() => {
      vi.advanceTimersByTime(TEMPLATE_AUTOSAVE_DELAY_MS - 1);
    });
    expect(onAutosave).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onAutosave).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(TEMPLATE_AUTOSAVE_DELAY_MS * 2);
    });
    expect(onAutosave).toHaveBeenCalledTimes(1);
  });

  it("restarts the delay on every change and saves the latest state", () => {
    const onAutosave = vi.fn();
    const { rerender } = renderAutosave({ dirty: true, stateKey: "k1", onAutosave });
    act(() => {
      vi.advanceTimersByTime(TEMPLATE_AUTOSAVE_DELAY_MS - 500);
    });
    // Another keystroke just before the timer would have fired.
    rerender({ dirty: true, saving: false, paused: false, stateKey: "k2" });
    act(() => {
      vi.advanceTimersByTime(TEMPLATE_AUTOSAVE_DELAY_MS - 500);
    });
    expect(onAutosave).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(onAutosave).toHaveBeenCalledTimes(1);
  });

  it("waits out a save in flight, then fires for the state it has not tried", () => {
    const onAutosave = vi.fn();
    const { rerender } = renderAutosave({ dirty: true, saving: true, stateKey: "k1", onAutosave });
    act(() => {
      vi.advanceTimersByTime(TEMPLATE_AUTOSAVE_DELAY_MS * 2);
    });
    expect(onAutosave).not.toHaveBeenCalled();
    rerender({ dirty: true, saving: false, paused: false, stateKey: "k1" });
    act(() => {
      vi.advanceTimersByTime(TEMPLATE_AUTOSAVE_DELAY_MS);
    });
    expect(onAutosave).toHaveBeenCalledTimes(1);
  });

  it("does not fire while paused (a dialog owns the save decision)", () => {
    const { onAutosave } = renderAutosave({ dirty: true, paused: true });
    act(() => {
      vi.advanceTimersByTime(TEMPLATE_AUTOSAVE_DELAY_MS * 2);
    });
    expect(onAutosave).not.toHaveBeenCalled();
  });

  it("does not retry a failed save on the same unchanged state", () => {
    // The attempt went out (and failed — the hook cannot see that, but the
    // stateKey did not move, so no second attempt is armed). The next edit
    // re-arms it.
    const onAutosave = vi.fn();
    const { rerender } = renderAutosave({ dirty: true, stateKey: "k1", onAutosave });
    act(() => {
      vi.advanceTimersByTime(TEMPLATE_AUTOSAVE_DELAY_MS);
    });
    expect(onAutosave).toHaveBeenCalledTimes(1);
    // Still dirty, same state, save in flight settled as a failure: nothing.
    rerender({ dirty: true, saving: false, paused: false, stateKey: "k1" });
    act(() => {
      vi.advanceTimersByTime(TEMPLATE_AUTOSAVE_DELAY_MS * 3);
    });
    expect(onAutosave).toHaveBeenCalledTimes(1);
    // One more keystroke re-arms it.
    rerender({ dirty: true, saving: false, paused: false, stateKey: "k2" });
    act(() => {
      vi.advanceTimersByTime(TEMPLATE_AUTOSAVE_DELAY_MS);
    });
    expect(onAutosave).toHaveBeenCalledTimes(2);
  });

  it("Ctrl+S calls the manual save and swallows the browser dialog", () => {
    const onManualSave = vi.fn();
    const onAutosave = vi.fn();
    renderAutosave({ dirty: true, onAutosave, onManualSave });
    const event = new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true });
    act(() => {
      window.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
    expect(onManualSave).toHaveBeenCalledTimes(1);
    expect(onAutosave).not.toHaveBeenCalled();
  });

  it("a bare 's' keypress is not a save", () => {
    const onManualSave = vi.fn();
    renderAutosave({ dirty: true, onManualSave });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", bubbles: true, cancelable: true }));
    });
    expect(onManualSave).not.toHaveBeenCalled();
  });
});
