// @vitest-environment happy-dom
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, fireEvent, screen } from "@testing-library/react";
import { useLayer } from "@core/shared-ui";
import { useKeyboard, type KeyboardHandlers } from "./useKeyboard";

afterEach(cleanup);

function handlers(over: Partial<KeyboardHandlers> = {}): KeyboardHandlers {
  return {
    onRate: vi.fn(),
    onClearRating: vi.fn(),
    onNARating: vi.fn(),
    onNextItem: vi.fn(),
    onPrevItem: vi.fn(),
    onToggleSpeed: vi.fn(),
    speedMode: false,
    onOpenLibrary: vi.fn(),
    onOpenSnippets: vi.fn(),
    showCommentLibrary: false,
    onPhoto: vi.fn(),
    onSave: vi.fn(),
    onPublish: vi.fn(),
    onCloneLast: vi.fn(),
    onSaveAsSnippet: vi.fn(),
    onToggleCheatsheet: vi.fn(),
    onGotoSection: vi.fn(),
    onOpenSectionPicker: vi.fn(),
    onOpenTagPicker: vi.fn(),
    onToggleFullscreen: vi.fn(),
    onExitFullscreen: vi.fn(),
    ...over,
  };
}

// useKeyboard's window listener is registered BEFORE the layer's, the order that
// made a defaultPrevented check alone insufficient.
function Harness({ h, layerOpen }: { h: KeyboardHandlers; layerOpen: boolean }) {
  useKeyboard(h);
  useLayer(layerOpen, { onEscape: () => {} });
  return null;
}

describe("useKeyboard Escape", () => {
  it("exits fullscreen on Escape when no overlay is open", () => {
    const h = handlers();
    render(<Harness h={h} layerOpen={false} />);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(h.onExitFullscreen).toHaveBeenCalledTimes(1);
  });

  it("leaves Escape to an open overlay instead of also exiting fullscreen", () => {
    const h = handlers();
    render(<Harness h={h} layerOpen />);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(h.onExitFullscreen).not.toHaveBeenCalled();
  });

  it("still handles other keys while an overlay is open", () => {
    const h = handlers();
    render(<Harness h={h} layerOpen />);
    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    expect(h.onSave).toHaveBeenCalledTimes(1);
  });
});

describe("useKeyboard comment-library keys", () => {
  const LIBRARY_KEYS: [string, Partial<KeyboardEvent>][] = [
    ["/", {}],
    [";", {}],
    ["d", { metaKey: true }],
  ];

  it.each(LIBRARY_KEYS)("claims %s for the library when the host provides it", (key, mods) => {
    const h = handlers();
    render(<Harness h={h} layerOpen={false} />);
    expect(fireEvent.keyDown(window, { key, ...mods })).toBe(false);
    expect(key === "/" ? h.onOpenLibrary : key === ";" ? h.onOpenSnippets : h.onSaveAsSnippet).toHaveBeenCalledTimes(1);
  });

  it.each(LIBRARY_KEYS)("leaves %s alone when the host has no library (not prevented, nothing thrown)", (key, mods) => {
    const h = handlers({ onOpenLibrary: undefined, onOpenSnippets: undefined, onSaveAsSnippet: undefined });
    render(<Harness h={h} layerOpen={false} />);
    expect(fireEvent.keyDown(window, { key, ...mods })).toBe(true);
  });
});

/**
 * Rating-model scheme v11.6, §3 — Speed Mode with the inline area open:
 * the hotkeys run 1–9, Tab walks into the note field instead of the next
 * item, Enter is [Continue], and a field in focus takes typed keys.
 */
describe("useKeyboard Speed Mode inline area", () => {
  function speedHandlers(over: Partial<KeyboardHandlers> = {}): KeyboardHandlers {
    return handlers({
      speedMode: true,
      onSpeedRate: vi.fn(),
      onSpeedNext: vi.fn(),
      onSpeedPrev: vi.fn(),
      onSpeedOpenEditor: vi.fn(),
      onSpeedContinue: vi.fn(),
      ...over,
    });
  }

  it("hotkeys run 1–9 in Speed Mode", () => {
    const h = speedHandlers();
    render(<Harness h={h} layerOpen={false} />);
    fireEvent.keyDown(window, { key: "6" });
    expect(h.onSpeedRate).toHaveBeenCalledWith(5);
    fireEvent.keyDown(window, { key: "9" });
    expect(h.onSpeedRate).toHaveBeenCalledWith(8);
  });

  it("CONTROL - a digit outside 1–9 does not rate", () => {
    const h = speedHandlers();
    render(<Harness h={h} layerOpen={false} />);
    fireEvent.keyDown(window, { key: "0" });
    expect(h.onSpeedRate).not.toHaveBeenCalled();
  });

  it("Tab advances while the inline area is closed", () => {
    const h = speedHandlers();
    render(<Harness h={h} layerOpen={false} />);
    fireEvent.keyDown(window, { key: "Tab" });
    expect(h.onSpeedNext).toHaveBeenCalledTimes(1);
  });

  it("Tab does not advance while the inline area is open (focus walks into the field)", () => {
    const h = speedHandlers({ speedInlineOpen: true });
    render(<Harness h={h} layerOpen={false} />);
    expect(fireEvent.keyDown(window, { key: "Tab" })).toBe(true);
    expect(h.onSpeedNext).not.toHaveBeenCalled();
  });

  it("Enter opens the editor while the inline area is closed", () => {
    const h = speedHandlers();
    render(<Harness h={h} layerOpen={false} />);
    fireEvent.keyDown(window, { key: "Enter" });
    expect(h.onSpeedOpenEditor).toHaveBeenCalledTimes(1);
    expect(h.onSpeedContinue).not.toHaveBeenCalled();
  });

  it("Enter is [Continue] while the inline area is open", () => {
    const h = speedHandlers({ speedInlineOpen: true });
    render(<Harness h={h} layerOpen={false} />);
    fireEvent.keyDown(window, { key: "Enter" });
    expect(h.onSpeedContinue).toHaveBeenCalledTimes(1);
    expect(h.onSpeedOpenEditor).not.toHaveBeenCalled();
  });

  it("a digit typed in a field does not rate", () => {
    function FieldHarness({ h }: { h: KeyboardHandlers }) {
      useKeyboard(h);
      return <input data-testid="note-field" />;
    }
    const h = speedHandlers({ speedInlineOpen: true });
    render(<FieldHarness h={h} />);
    (screen.getByTestId("note-field") as HTMLInputElement).focus();
    fireEvent.keyDown(window, { key: "2" });
    expect(h.onSpeedRate).not.toHaveBeenCalled();
    // ... and the key still types into the field.
    fireEvent.change(screen.getByTestId("note-field"), { target: { value: "2" } });
    expect((screen.getByTestId("note-field") as HTMLInputElement).value).toBe("2");
  });

  it("Tab in a field does not advance either", () => {
    function FieldHarness({ h }: { h: KeyboardHandlers }) {
      useKeyboard(h);
      return <input data-testid="note-field" />;
    }
    const h = speedHandlers({ speedInlineOpen: true });
    render(<FieldHarness h={h} />);
    (screen.getByTestId("note-field") as HTMLInputElement).focus();
    fireEvent.keyDown(window, { key: "Tab" });
    expect(h.onSpeedNext).not.toHaveBeenCalled();
  });
});
