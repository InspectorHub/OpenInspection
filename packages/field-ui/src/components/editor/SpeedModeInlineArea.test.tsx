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

  it("same scope adopts the live notes writer after sync, without changing unit", () => {
    const commitPreSync = vi.fn();
    const commitLive = vi.fn();
    const { rerender, unmount } = render(
      <SpeedModeInlineArea {...props({ onNotesCommit: commitPreSync, notesCommitScope: "u_a:s1:i1" })} />,
    );
    fireEvent.change(screen.getByTestId("speedmode-notes"), { target: { value: "Watch the flashing" } });
    // First sync lands: findings rebinds to the live writer for the SAME
    // unit. The pause stays mounted; Continue/unmount must use the live
    // writer, not queue into the drained pre-sync queue.
    rerender(<SpeedModeInlineArea {...props({ onNotesCommit: commitLive, notesCommitScope: "u_a:s1:i1" })} />);
    unmount();
    expect(commitLive).toHaveBeenCalledWith("Watch the flashing");
    expect(commitPreSync).not.toHaveBeenCalled();
  });

  it("a second mounted form adopts a draft typed in the first", () => {
    const draft = { title: "Flashing lifted", comment: "", category: "safety" as const, trade: "" as const };
    const { rerender } = render(
      <SpeedModeInlineArea {...props({ kind: "defect", defectDraft: EMPTY_DEFECT_DRAFT, onDefectDraftChange: () => {} })} />,
    );
    const title = screen.getByPlaceholderText(m.editor_customdefect_title_placeholder()) as HTMLInputElement;
    expect(title.value).toBe("");
    // The other mounted list (phone drawer) typed into the shared store;
    // this form receives the updated draft and must show it, not keep
    // its empty local copy to overwrite the store on its next keystroke.
    rerender(<SpeedModeInlineArea {...props({ kind: "defect", defectDraft: draft, onDefectDraftChange: () => {} })} />);
    expect(title.value).toBe("Flashing lifted");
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
