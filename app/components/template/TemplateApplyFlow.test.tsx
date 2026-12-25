// @vitest-environment happy-dom
/**
 * #519 — apply-after-save must survive a stale save error: when the route's
 * cleanup dialog opens instead of submitting, the previous save's error is
 * still the last result, and it must not cancel the new intent. Only the
 * failure of THIS flow's save cancels it.
 */
import { describe, it, expect, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";

import { useTemplateApplyFlow } from "./TemplateApplyFlow";

type SaveResult = { ok?: boolean; error?: string } | undefined;

function harness(initial: { dirty: boolean; saving: boolean; saveResult: SaveResult }) {
  const onSave = vi.fn();
  const hook = renderHook(
    (props: typeof initial) => useTemplateApplyFlow({ ...props, onSave }),
    { initialProps: initial },
  );
  return { ...hook, onSave };
}

describe("useTemplateApplyFlow", () => {
  it("a previous save error does not cancel the intent while the cleanup dialog is open", () => {
    const staleError = { error: "earlier save failed" };
    const { result, rerender, onSave } = harness({ dirty: true, saving: false, saveResult: staleError });

    act(() => result.current.requestApply());
    expect(result.current.dirtyPrompt).toBe(true);
    // Save-and-continue: onSave opens the cleanup dialog without submitting,
    // so saving stays false and saveResult is still the stale error.
    act(() => result.current.saveThenApply());
    expect(onSave).toHaveBeenCalledTimes(1);
    rerender({ dirty: true, saving: false, saveResult: staleError });
    expect(result.current.applyModalOpen).toBe(false);

    // The author confirms cleanup; the save lands clean and Apply opens.
    rerender({ dirty: false, saving: false, saveResult: { ok: true } });
    expect(result.current.applyModalOpen).toBe(true);
  });

  it("a failure from this flow's save still cancels the intent", () => {
    const { result, rerender } = harness({ dirty: true, saving: false, saveResult: undefined });
    act(() => result.current.requestApply());
    act(() => result.current.saveThenApply());
    rerender({ dirty: true, saving: true, saveResult: undefined });
    rerender({ dirty: true, saving: false, saveResult: { error: "save failed" } });
    expect(result.current.applyModalOpen).toBe(false);
    // A later unrelated clean save must not open Apply on the dead intent.
    rerender({ dirty: false, saving: false, saveResult: { ok: true } });
    expect(result.current.applyModalOpen).toBe(false);
  });

  it("a save already in flight failing cancels the intent, even if its error is already on show", () => {
    // The action answered with an error but the fetcher is still busy
    // revalidating, so saveResult already holds THIS save's failure while
    // saving is true. Recording it as the stale baseline would keep the
    // intent armed past the failure.
    const inFlightError = { error: "in-flight save failed" };
    const { result, rerender, onSave } = harness({ dirty: true, saving: true, saveResult: inFlightError });
    act(() => result.current.requestApply());
    act(() => result.current.saveThenApply());
    expect(onSave).not.toHaveBeenCalled();
    rerender({ dirty: true, saving: false, saveResult: inFlightError });
    expect(result.current.applyModalOpen).toBe(false);
    // A later unrelated clean save must not open Apply on the dead intent.
    rerender({ dirty: false, saving: false, saveResult: { ok: true } });
    expect(result.current.applyModalOpen).toBe(false);
  });

  it("opens directly when the editor is already clean", () => {
    const { result } = harness({ dirty: false, saving: false, saveResult: undefined });
    act(() => result.current.requestApply());
    expect(result.current.applyModalOpen).toBe(true);
    expect(result.current.dirtyPrompt).toBe(false);
  });
});
