// @vitest-environment happy-dom
/**
 * #491 — dictation on the notes field: the button hides itself where the
 * browser has no speech recogniser, and appends a dictated transcript
 * where it does.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, act, cleanup } from "@testing-library/react";
import { DictationButton, dictationSupported } from "./DictationButton";
import { m } from "../../i18n";

afterEach(() => {
  cleanup();
  delete (window as unknown as Record<string, unknown>).SpeechRecognition;
  delete (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
});

class FakeRecognition {
  lang = "";
  continuous = false;
  interimResults = false;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  started = false;
  stopped = false;
  static instances: FakeRecognition[] = [];
  constructor() {
    FakeRecognition.instances.push(this);
  }
  start() {
    this.started = true;
  }
  stop() {
    this.stopped = true;
    this.onend?.();
  }
  emit(text: string) {
    this.onresult?.({ results: [[{ transcript: text }]] });
  }
}

describe("DictationButton", () => {
  it("renders nothing where the browser has no speech recogniser", () => {
    expect(dictationSupported()).toBe(false);
    render(<DictationButton onDictated={vi.fn()} />);
    expect(screen.queryByTestId("notes-dictate-trigger")).toBeNull();
  });

  it("starts listening on tap, appends the transcript, and stops on a second tap", () => {
    FakeRecognition.instances = [];
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRecognition;
    expect(dictationSupported()).toBe(true);
    const onDictated = vi.fn();
    render(<DictationButton onDictated={onDictated} />);
    const button = screen.getByTestId("notes-dictate-trigger");
    expect(button.textContent).toContain(m.editor_notes_dictate());
    fireEvent.click(button);
    expect(FakeRecognition.instances).toHaveLength(1);
    expect(FakeRecognition.instances[0].started).toBe(true);
    expect(button.textContent).toContain(m.editor_notes_dictating());
    FakeRecognition.instances[0].emit("cracked flashing at the ridge");
    expect(onDictated).toHaveBeenCalledWith("cracked flashing at the ridge");
    fireEvent.click(button);
    expect(FakeRecognition.instances[0].stopped).toBe(true);
    expect(button.textContent).toContain(m.editor_notes_dictate());
  });

  it("a recognition error returns the button to idle", () => {
    FakeRecognition.instances = [];
    (window as unknown as Record<string, unknown>).SpeechRecognition = FakeRecognition;
    render(<DictationButton onDictated={vi.fn()} />);
    const button = screen.getByTestId("notes-dictate-trigger");
    fireEvent.click(button);
    act(() => {
      FakeRecognition.instances[0].onerror?.({ error: "not-allowed" });
    });
    expect(button.textContent).toContain(m.editor_notes_dictate());
  });
});
