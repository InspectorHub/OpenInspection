// @vitest-environment happy-dom
/**
 * The revision reason, and the fact that it LEAVES the dialog.
 *
 * The publish endpoint has accepted a per-publish `summary` all along — max 500
 * chars, stored on the new `report_versions` row, surfaced as the reason in the
 * report's amendment trail and as the "what changed" line of the amendment
 * email. The editor's publish dialog offered exactly one control (auto-sign) and
 * posted an empty body, so every revision published from it recorded `null`:
 * measured on a real inspection as `[{"n":2,"summary":null},{"n":1,"summary":
 * null}]`.
 *
 * Every assertion here is about the VALUE REACHING `onPublish`, not about a
 * textarea existing. A field that renders and is then dropped on the way out is
 * the defect this fixes, not a fix for it.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, fireEvent, screen, act } from "@testing-library/react";
import { PublishModal, type PublishModalProps } from "./PublishModal";
import { FieldDataSourceProvider } from "../../context";
import { createEmptyEditorData, createFakeDataSource } from "../../testing/fake-data-source";

const fake = createFakeDataSource({ data: createEmptyEditorData() });
/** The dialog reads the viewer's zone, clock and the editor path off the data source. */
function PM(props: PublishModalProps) {
  return (
    <FieldDataSourceProvider dataSource={fake}>
      <PublishModal {...props} />
    </FieldDataSourceProvider>
  );
}

afterEach(cleanup);

function props(over: Partial<PublishModalProps> = {}): PublishModalProps {
  return {
    open: true,
    inspectionId: "insp-1",
    progress: { rated: 40, total: 40, pct: 100 },
    status: "completed",
    publishError: null,
    isSubmitting: false,
    onClose: vi.fn(),
    onPublish: vi.fn(),
    autoSign: false,
    onAutoSignToggle: vi.fn(),
    isAmendment: true,
    ...over,
  };
}

type View = ReturnType<typeof render>;

/** One attempt finishing the way the owning route reports it: busy goes up, then back down with the dialog still open. */
function attemptFinishes(view: View, over: Partial<PublishModalProps>) {
  view.rerender(<PM {...props({ ...over, isSubmitting: true })} />);
  view.rerender(<PM {...props({ ...over, isSubmitting: false })} />);
}

const reasonBox = () => screen.getByPlaceholderText(/Corrected the roof rating/i);
const publishBtn = () => screen.getByRole("button", { name: "Publish report" }) as HTMLButtonElement;

describe("PublishModal — the revision reason", () => {
  it("asks what changed when the next publish is a revision", () => {
    render(<PM {...props()} />);
    expect(screen.getByText(/What changed in this amendment\?/)).toBeTruthy();
    expect(reasonBox()).toBeTruthy();
  });

  it("does NOT ask on a first publish", () => {
    // The discriminating half: always rendering the box would satisfy the test
    // above and would ask every inspector what changed about a report nobody has
    // seen yet. `report_versions.summary` is NULL on a first publish by design.
    render(<PM {...props({ isAmendment: false })} />);
    expect(screen.queryByText(/What changed in this amendment\?/)).toBeNull();
  });

  it("hands the typed reason to the publish submission", () => {
    const onPublish = vi.fn();
    render(<PM {...props({ onPublish })} />);
    fireEvent.change(reasonBox(), { target: { value: "Corrected the roof rating." } });
    fireEvent.click(publishBtn());
    expect(onPublish).toHaveBeenCalledWith(false, { summary: "Corrected the roof rating." });
  });

  it("trims the reason, and sends NOTHING for a blank one", () => {
    // An empty string is not the same as no reason: the amendment trail would
    // render it as a reason someone wrote. Absent means the endpoint's own
    // default (NULL) stands.
    const onPublish = vi.fn();
    const view = render(<PM {...props({ onPublish })} />);
    fireEvent.change(reasonBox(), { target: { value: "   spaces   " } });
    fireEvent.click(publishBtn());
    expect(onPublish).toHaveBeenLastCalledWith(false, { summary: "spaces" });
    attemptFinishes(view, { onPublish });

    fireEvent.change(reasonBox(), { target: { value: "   " } });
    fireEvent.click(publishBtn());
    expect(onPublish).toHaveBeenLastCalledWith(false, {});
  });

  it("carries the reason whether or not mark-complete is ticked", () => {
    const onPublish = vi.fn();
    const view = render(<PM {...props({ onPublish, status: "scheduled" })} />);
    fireEvent.change(reasonBox(), { target: { value: "Reworded the summary." } });

    const markBox = screen.getByLabelText("Mark complete") as HTMLInputElement;
    expect(markBox.checked).toBe(true);
    fireEvent.click(markBox);
    fireEvent.click(publishBtn());
    expect(onPublish).toHaveBeenLastCalledWith(false, { summary: "Reworded the summary." });
    attemptFinishes(view, { onPublish, status: "scheduled" });

    fireEvent.click(screen.getByLabelText("Mark complete"));
    fireEvent.click(publishBtn());
    expect(onPublish).toHaveBeenLastCalledWith(true, { summary: "Reworded the summary." });
  });

  it("sends no reason at all on a first publish", () => {
    // Belt and braces on the payload builder rather than the render: the guard is
    // `isAmendment && trimmed`, so a first publish cannot post a stale reason.
    const onPublish = vi.fn();
    render(<PM {...props({ onPublish, isAmendment: false })} />);
    fireEvent.click(publishBtn());
    expect(onPublish).toHaveBeenCalledWith(false, {});
  });

  it("does not carry one revision's reason into the next", () => {
    // The dialog stays mounted across publishes. A reason left in the box would
    // pre-fill the NEXT revision with the previous one's sentence — shown, but
    // exactly the kind of prefilled text that gets submitted unread.
    const onPublish = vi.fn();
    const view = render(<PM {...props({ onPublish })} />);
    fireEvent.change(reasonBox(), { target: { value: "Corrected the roof rating." } });
    fireEvent.click(publishBtn());

    // The real lifecycle: the submission goes in flight, the route closes the
    // dialog on success, and reopening it is the NEXT publish. The in-flight
    // render is part of it — the dialog only treats a close as a successful
    // publish when it saw a submit, which is what makes a plain Cancel keep
    // whatever was typed.
    view.rerender(<PM {...props({ onPublish, isSubmitting: true })} />);
    view.rerender(<PM {...props({ onPublish, open: false, isSubmitting: false })} />);
    view.rerender(<PM {...props({ onPublish })} />);
    expect((reasonBox() as HTMLTextAreaElement).value).toBe("");
    fireEvent.click(publishBtn());
    expect(onPublish).toHaveBeenLastCalledWith(false, {});
  });

  it("a first publish has auto-sign as its only checkbox (the notify choice is for revisions; see publish-modal-notify-client.test.tsx)", () => {
    const { container } = render(<PM {...props({ isAmendment: false })} />);
    expect(container.querySelectorAll('input[type="checkbox"]')).toHaveLength(1);
    expect(container.textContent).toContain("Auto-sign");
  });
});

describe("PublishModal — the in-flight latch", () => {
  it("submits once when two clicks land in the same frame", () => {
    const onPublish = vi.fn();
    render(<PM {...props({ onPublish })} />);
    const btn = publishBtn();
    act(() => {
      btn.click();
      btn.click();
    });
    expect(onPublish).toHaveBeenCalledTimes(1);
  });

  it("submits again once the attempt has finished", () => {
    const onPublish = vi.fn();
    const view = render(<PM {...props({ onPublish })} />);
    const btn = publishBtn();
    act(() => {
      btn.click();
      btn.click();
    });
    expect(onPublish).toHaveBeenCalledTimes(1);
    attemptFinishes(view, { onPublish });
    fireEvent.click(publishBtn());
    expect(onPublish).toHaveBeenCalledTimes(2);
  });

  it("reopens one macrotask later when the handler declines without ever raising isSubmitting (human check dismissed)", async () => {
    const onPublish = vi.fn().mockResolvedValue(undefined);
    render(<PM {...props({ onPublish })} />);
    const btn = publishBtn();
    act(() => {
      btn.click();
      btn.click();
    });
    expect(onPublish).toHaveBeenCalledTimes(1);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 5));
    });
    fireEvent.click(publishBtn());
    expect(onPublish).toHaveBeenCalledTimes(2);
  });

  it("does not reopen at a microtask: a handler that settled but whose isSubmitting has not rendered yet stays latched", async () => {
    // The latch reopens one MACROTASK after closing. On a loaded runner act()'s own awaits can yield long enough for a
    // real setTimeout(0) to fire (it failed in both full web runs while passing alone), so hold the macrotask back and
    // let only microtasks pass.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const onPublish = vi.fn().mockResolvedValue(undefined);
      render(<PM {...props({ onPublish })} />);
      act(() => {
        publishBtn().click();
      });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      fireEvent.click(publishBtn());
      expect(onPublish).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("PublishModal — backdrop tap and draft preservation", () => {
  it("does not close on a backdrop tap, and keeps the typed summary when explicitly closed and reopened", () => {
    const onClose = vi.fn();
    const view = render(<PM {...props({ onClose })} />);
    fireEvent.change(reasonBox(), { target: { value: "Corrected the roof rating" } });
    // The overlay behind the dialog is the backdrop: an errant tap there used to discard the draft.
    fireEvent.click(screen.getByRole("dialog").parentElement as HTMLElement);
    expect(onClose).not.toHaveBeenCalled();
    expect((reasonBox() as HTMLTextAreaElement).value).toBe("Corrected the roof rating");

    view.rerender(<PM {...props({ onClose, open: false })} />);
    view.rerender(<PM {...props({ onClose, open: true })} />);
    expect((reasonBox() as HTMLTextAreaElement).value).toBe("Corrected the roof rating");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
