// @vitest-environment happy-dom
/**
 * The pause area's unmount contracts: monitor notes commit through the
 * callback bound when the pause opened (its unit), never a later render's
 * rebinding; the defect draft echoes locally per keystroke (the host
 * stores it without re-rendering) and clears to null on submit.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SpeedModeInlineArea, EMPTY_DEFECT_DRAFT, type SpeedModeInlineAreaProps } from "./SpeedModeInlineArea";
import { m } from "../../i18n";

afterEach(cleanup);

function props(over: Partial<SpeedModeInlineAreaProps> = {}): SpeedModeInlineAreaProps {
  return {
    itemId: "i1",
    kind: "monitor",
    formOpen: true,
    customDefects: [],
    onAddCustomDefect: () => {},
    notes: "",
    onNotesChange: () => {},
    onNotesCommit: () => {},
    hasDefectComment: false,
    leavePrompt: false,
    onContinue: () => {},
    onSkip: () => {},
    onIgnore: () => {},
    onExpandForm: () => {},
    ...over,
  };
}

describe("SpeedModeInlineArea", () => {
  it("unmount commits monitor notes through the callback bound at open, not a later unit's rebinding", () => {
    const commitUnitA = vi.fn();
    const commitUnitB = vi.fn();
    const { rerender, unmount } = render(<SpeedModeInlineArea {...props({ onNotesCommit: commitUnitA })} />);
    fireEvent.change(screen.getByTestId("speedmode-notes"), { target: { value: "Watch the flashing" } });
    // The unit switch re-renders with findings rebound to the new unit
    // before the parent effect closes the pause; the unmount cleanup
    // must still write to the unit the words were typed in.
    rerender(<SpeedModeInlineArea {...props({ onNotesCommit: commitUnitB })} />);
    unmount();
    expect(commitUnitA).toHaveBeenCalledWith("Watch the flashing");
    expect(commitUnitB).not.toHaveBeenCalled();
  });

  it("defect draft echoes locally while the host prop stays stale, and submit clears it to null", () => {
    const onDefectDraftChange = vi.fn();
    const onAddCustomDefect = vi.fn();
    render(
      <SpeedModeInlineArea
        {...props({
          kind: "defect",
          defectDraft: EMPTY_DEFECT_DRAFT,
          onDefectDraftChange,
          onAddCustomDefect,
        })}
      />,
    );
    const title = screen.getByPlaceholderText(m.editor_customdefect_title_placeholder()) as HTMLInputElement;
    fireEvent.change(title, { target: { value: "Flashing lifted" } });
    // The host stores drafts in a ref (no re-render per keystroke), so
    // the prop never updates — the field must still show the typing.
    expect(title.value).toBe("Flashing lifted");
    expect(onDefectDraftChange).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Flashing lifted" }));
    fireEvent.click(screen.getByRole("button", { name: m.editor_customdefect_add() }));
    expect(onAddCustomDefect).toHaveBeenCalled();
    // Cleared, not rewritten as an empty draft entry in the host store.
    expect(onDefectDraftChange).toHaveBeenLastCalledWith(null);
    expect(title.value).toBe("");
  });
});
