// @vitest-environment happy-dom
/**
 * What the publish dialog PROMISES, and what it says afterwards.
 *
 * Two defects, one screen:
 *
 *  1. The dialog said *"Publishing will finalize this inspection and make the
 *     report available to clients."* Publishing makes the report published,
 *     writes a version row and fires the automations — it mints no link and
 *     sends no mail in that request; the queued notices are delivered later by
 *     the five-minute `automation-flush` cron, and the actual put-it-in-their-
 *     inbox control is "Send report" on the inspection page. An inspector who
 *     read that sentence and stopped had a client with nothing.
 *  2. Pressing Publish produced no acknowledgement at all — no toast, no
 *     summary, no next step, and the Publish button still sitting there.
 *
 * The receipt reuses the dialog's own delivery sentence on purpose, so the two
 * cannot drift into promising different things.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, screen } from "@testing-library/react";
import { PublishModal, type PublishModalProps } from "./PublishModal";
import { FieldDataSourceProvider } from "../../context";
import { createEmptyEditorData, createFakeDataSource } from "../../testing/fake-data-source";

const fakes = new Map<string, ReturnType<typeof createFakeDataSource>>();
/** One data source per editor path: a fresh one per render would change `urls` under the modal's effect. */
function fakeFor(editorPath: string | undefined) {
  const key = editorPath ?? "";
  let fake = fakes.get(key);
  if (!fake) {
    fake = createFakeDataSource({
      data: createEmptyEditorData(),
      urls: editorPath ? { editorPath: () => editorPath } : {},
    });
    fakes.set(key, fake);
  }
  return fake;
}

/** The dialog reads the viewer's zone, clock and the editor path off the data source. */
function PM({ editorPath, ...props }: PublishModalProps & { editorPath?: string }) {
  return (
    <FieldDataSourceProvider dataSource={fakeFor(editorPath)}>
      <PublishModal {...props} />
    </FieldDataSourceProvider>
  );
}

afterEach(cleanup);

/** The claim this work removed. Quoted in full — a partial match would let a reword through. */
const OLD_CLAIM = "make the report available to clients";

function props(over: Partial<PublishModalProps & { editorPath: string }> = {}): PublishModalProps & { editorPath?: string } {
  return {
    open: true,
    inspectionId: "abc123",
    progress: { rated: 40, total: 40, pct: 100 },
    status: "completed",
    publishError: null,
    isSubmitting: false,
    onClose: vi.fn(),
    onPublish: vi.fn(),
    autoSign: false,
    onAutoSignToggle: vi.fn(),
    isAmendment: false,
    ...over,
  };
}

describe("PublishModal — what the dialog claims publishing does", () => {
  it("does not say publishing makes the report available to clients", () => {
    const { container } = render(<PM {...props()} />);
    expect(container.textContent).not.toContain(OLD_CLAIM);
  });

  it("says what publishing achieves AND that it sends nothing by itself", () => {
    // The discriminating half: deleting the old sentence and saying nothing
    // would satisfy the test above. The dialog has to state both halves, and
    // name where sending actually happens.
    const { container } = render(<PM {...props()} />);
    const text = container.textContent ?? "";
    expect(text).toContain("records a new version");
    expect(text).toContain("does not email the report itself");
    expect(text).toContain("send it from the inspection");
  });
});

describe("PublishModal — the receipt", () => {
  /** Mount submitting, then re-render as the owning route does on success. */
  function publishThen(over: Partial<PublishModalProps & { editorPath: string }> = {}) {
    const view = render(<PM {...props({ isSubmitting: true, ...over })} />);
    view.rerender(<PM {...props({ open: false, isSubmitting: false, ...over })} />);
    return view;
  }

  it("reports the publish, and states that nothing has been emailed yet", () => {
    publishThen();
    expect(screen.getByText("Report published")).toBeTruthy();
    expect(screen.getByText(/Nothing has been emailed by this step/)).toBeTruthy();
    // The same sentence the dialog showed before the click.
    expect(screen.getByText(/does not email the report itself/)).toBeTruthy();
  });

  it("an UNCHANGED publish prints only the unchanged sentence: no 'final / new version' line, no 'nothing emailed' line", () => {
    publishThen({ unchangedSinceVersion: 4 });
    expect(screen.getByText(/Nothing changed since version 4, so nothing was published and no notices were sent/)).toBeTruthy();
    expect(screen.queryByText(/a new version is recorded/)).toBeNull();
    expect(screen.queryByText(/Nothing has been emailed by this step/)).toBeNull();
    // Nothing was published, so the title says so; the next step is still offered.
    expect(screen.getByText("Nothing to publish")).toBeTruthy();
    expect(screen.queryByText("Report published")).toBeNull();
    // The lone sentence carries no top margin (it is not the second paragraph of anything).
    expect(screen.getByText(/Nothing changed since version 4/).className).not.toContain("mt-2");
  });

  it("(control) a changed publish still prints the final / nothing-emailed line", () => {
    publishThen({ unchangedSinceVersion: null });
    expect(screen.getByText(/a new version is recorded/)).toBeTruthy();
    expect(screen.queryByText(/Nothing changed since version/)).toBeNull();
    expect(screen.getByText("Report published")).toBeTruthy();
    expect(screen.queryByText("Nothing to publish")).toBeNull();
  });

  it("offers View report and Send report as the next steps", () => {
    publishThen({ reportViewHref: "/report-view/acme/abc123", canSendReport: true });
    const view = screen.getByRole("link", { name: "View report" });
    // Raw attribute, not `.href` — the DOM would resolve that to an absolute URL.
    expect(view.getAttribute("href")).toBe("/report-view/acme/abc123");
    const send = screen.getByRole("link", { name: "Send report" });
    expect(send.getAttribute("href")).toBe("/inspections/abc123?send=1");
    // The dialog chrome has its own Close (the x); the footer one is the second.
    expect(screen.getAllByRole("button", { name: "Close" }).length).toBe(2);
  });

  it("falls back to the publish answer's report address for View report", () => {
    publishThen({ publishedReportUrl: "/report/acme/abc123", canSendReport: true });
    expect(screen.getByRole("link", { name: "View report" }).getAttribute("href")).toBe("/report/acme/abc123");
  });

  it("offers no Send report to a viewer who may not send", () => {
    publishThen({ reportViewHref: "/report-view/acme/abc123", canSendReport: false });
    expect(screen.getByRole("link", { name: "View report" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Send report" })).toBeNull();
  });

  it("states the next step without a Send link when the address is not the editor's", () => {
    // Degrading to words beats a button that navigates somewhere wrong: the path
    // is the only thing this dialog can derive the inspection page from.
    const { container } = publishThen({ editorPath: "/somewhere/else", canSendReport: true });
    expect(screen.getByText("Report published")).toBeTruthy();
    expect(container.querySelector("a")).toBeNull();
  });

  it("shows no receipt when the publish FAILED", () => {
    // The route keeps the dialog open and puts the reason in `publishError`, so
    // "closed" is the success signal — this pins that it is read as such.
    const view = render(<PM {...props({ isSubmitting: true })} />);
    view.rerender(
      <PM {...props({ open: true, isSubmitting: false, publishError: "Nope." })} />,
    );
    expect(screen.queryByText("Report published")).toBeNull();
    expect(screen.getByText("Nope.")).toBeTruthy();
  });

  it("shows no receipt when a REFUSED publish is followed by Cancel", () => {
    // The route clears the error and closes the dialog in the same step on Cancel, which looks exactly like a
    // successful close unless the refusal itself forgets that a submit was seen.
    const view = render(<PM {...props({ isSubmitting: true })} />);
    view.rerender(<PM {...props({ open: true, isSubmitting: false, publishError: "Nope." })} />);
    view.rerender(<PM {...props({ open: false, isSubmitting: false, publishError: null })} />);
    expect(screen.queryByText("Report published")).toBeNull();
  });

  it("CONTROL - a retry that succeeds after a refusal still shows the receipt", () => {
    const view = render(<PM {...props({ isSubmitting: true })} />);
    view.rerender(<PM {...props({ open: true, isSubmitting: false, publishError: "Nope." })} />);
    view.rerender(<PM {...props({ open: true, isSubmitting: true, publishError: null })} />);
    view.rerender(<PM {...props({ open: false, isSubmitting: false, publishError: null })} />);
    expect(screen.getByText("Report published")).toBeTruthy();
  });

  it("shows no receipt when the dialog is merely cancelled", () => {
    // Opened, closed, never submitted. A receipt here would report a publish
    // that did not happen — the same class of untruth as the old claim.
    const view = render(<PM {...props()} />);
    view.rerender(<PM {...props({ open: false })} />);
    expect(screen.queryByText("Report published")).toBeNull();
  });
});
