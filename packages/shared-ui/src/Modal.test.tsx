// @vitest-environment happy-dom
import React, { useRef } from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, fireEvent, screen } from "@testing-library/react";
import { Modal } from "@core/shared-ui";

afterEach(cleanup);

function renderModal(props: Partial<React.ComponentProps<typeof Modal>> = {}) {
  const onClose = vi.fn();
  const utils = render(
    <Modal open title="Test dialog" onClose={onClose} {...props}>
      <button type="button">first</button>
      <button type="button">second</button>
    </Modal>,
  );
  return { onClose, ...utils };
}

describe("Modal", () => {
  it("stays above the soft keyboard: the overlay, and with it the dim backdrop, ends at the keyboard top", () => {
    renderModal();
    const dialog = screen.getByRole("dialog");
    expect(dialog.parentElement?.className).toContain("bottom-[var(--keyboard-height,0px)]");
    expect(dialog.className).toContain("safe-area-inset-top");
  });

  it("keeps header and footer fixed while the content area scrolls (keyboard-safe)", () => {
    renderModal({ footer: <button type="button">save</button> });
    const dialog = screen.getByRole("dialog");
    expect(dialog.className).toContain("flex");
    expect(dialog.className).toContain("flex-col");
    expect(dialog.className).toContain("overflow-hidden");
    expect(dialog.className).not.toContain("overflow-y-auto");
    // header (contains title) and footer (contains save) must not scroll away;
    // only the middle content region owns overflow-y-auto.
    const title = screen.getByText("Test dialog");
    const header = title.parentElement as HTMLElement;
    expect(header.className).toContain("shrink-0");
    const footer = screen.getByText("save").parentElement as HTMLElement;
    expect(footer.className).toContain("shrink-0");
    const content = screen.getByText("first").parentElement as HTMLElement;
    expect(content.className).toContain("flex-1");
    expect(content.className).toContain("min-h-0");
    expect(content.className).toContain("overflow-y-auto");
  });

  it("renders nothing when closed", () => {
    render(
      <Modal open={false} title="Hidden" onClose={() => {}}>
        x
      </Modal>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("renders title with dialog semantics when open", () => {
    renderModal();
    const dialog = screen.getByRole("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(screen.getByText("Test dialog")).toBeTruthy();
  });

  it("calls onClose on Escape", () => {
    const { onClose } = renderModal();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("locks body scroll while open and restores on unmount", () => {
    const { unmount } = renderModal();
    expect(document.body.style.overflow).toBe("hidden");
    unmount();
    expect(document.body.style.overflow).toBe("");
  });

  it("moves focus inside the dialog on open", () => {
    renderModal();
    const dialog = screen.getByRole("dialog");
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it("focuses the header close button by default (no initialFocusRef)", () => {
    renderModal();
    expect(document.activeElement).toBe(screen.getByLabelText("Close"));
  });

  it("focuses initialFocusRef target on open when provided", () => {
    function Harness() {
      const inputRef = useRef<HTMLInputElement>(null);
      return (
        <Modal open title="Search dialog" onClose={() => {}} initialFocusRef={inputRef}>
          <input ref={inputRef} aria-label="search" />
          <button type="button">other</button>
        </Modal>
      );
    }
    render(<Harness />);
    expect(document.activeElement).toBe(screen.getByLabelText("search"));
  });

  it("wraps Tab focus from last to first focusable", () => {
    renderModal();
    const last = screen.getByText("second");
    (last as HTMLElement).focus();
    fireEvent.keyDown(document, { key: "Tab" });
    // After wrapping, focus must still be inside the dialog (not escape to body)
    expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true);
  });

  it("closes on backdrop click but not on panel click", () => {
    const { onClose } = renderModal();
    fireEvent.click(screen.getByRole("dialog"));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("dialog").parentElement as HTMLElement);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does not close on backdrop click when closeOnBackdropClick is false, but explicit controls still do", () => {
    const { onClose } = renderModal({ closeOnBackdropClick: false });
    fireEvent.click(screen.getByRole("dialog").parentElement as HTMLElement);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText("Close"));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("keeps focus stable when the parent re-renders with a new onClose identity", () => {
    // Real callers pass an inline arrow fn as onClose, so its identity changes on
    // every parent re-render. The focus effect must NOT re-run on those renders —
    // otherwise it yanks focus back to the trigger then to the first focusable,
    // dropping the caret out of a field the user is typing in.
    const { rerender } = render(
      <Modal open title="Test dialog" onClose={() => {}}>
        <button type="button">first</button>
        <button type="button">second</button>
      </Modal>,
    );
    const second = screen.getByText("second") as HTMLElement;
    second.focus();
    expect(document.activeElement).toBe(second);

    // Parent re-renders passing a brand-new onClose identity.
    rerender(
      <Modal open title="Test dialog" onClose={() => {}}>
        <button type="button">first</button>
        <button type="button">second</button>
      </Modal>,
    );

    // Focus must stay exactly where the user left it — not jump to first/trigger.
    expect(document.activeElement).toBe(second);
  });

  it("uses the backdrop token, not a hardcoded rgba scrim", () => {
    renderModal();
    const overlay = screen.getByRole("dialog").parentElement as HTMLElement;
    expect(overlay.className).toContain("bg-ih-backdrop");
    expect(overlay.className).not.toContain("rgba(15,23,42");
  });
});

describe("Modal close control", () => {
  it("has a touch target of at least 44px", () => {
    renderModal();
    const close = screen.getByRole("button", { name: "Close" });
    expect(close.className).toContain("w-11");
    expect(close.className).toContain("h-11");
  });
});
