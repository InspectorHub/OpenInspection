// @vitest-environment happy-dom
/**
 * Task B — the defect comment form's category picker marks the categories
 * that put a note into the report summary with an "In summary" badge.
 * The badge comes from each category's own `drivesSummary` flag, never
 * hardcoded to Safety, so company-defined custom categories behave
 * correctly too. The badge is the existing shared-ui `Pill` in its
 * non-semantic `neutral` tone (colour already carries meanings here), and
 * its text carries the meaning on its own.
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { CustomDefectForm } from "./CustomDefectForm";
import { m } from "../../i18n";

const BADGE = m.editor_customdefect_category_in_summary();

function labelOf(radio: HTMLElement): string {
  const label = radio.closest("label");
  if (!label) throw new Error("expected the radio to sit inside a <label>");
  return label.textContent;
}

function form(over: Partial<React.ComponentProps<typeof CustomDefectForm>> = {}) {
  return render(
    <CustomDefectForm
      title=""
      comment=""
      category="recommendation"
      trade=""
      saveToLibrary={false}
      showSaveToLibrary={false}
      onTitleChange={() => {}}
      onCommentChange={() => {}}
      onCategoryChange={() => {}}
      onTradeChange={() => {}}
      onSaveToLibraryChange={() => {}}
      onCancel={() => {}}
      onSubmit={() => {}}
      {...over}
    />,
  );
}

describe("CustomDefectForm — 'In summary' badge", () => {
  it("badges Safety among the seeds and no other seed", () => {
    const { unmount } = form();
    try {
      expect(labelOf(screen.getByRole("radio", { name: /Safety/ }))).toContain(BADGE);
      expect(labelOf(screen.getByRole("radio", { name: "Recommendation" }))).not.toContain(BADGE);
      expect(labelOf(screen.getByRole("radio", { name: "Maintenance" }))).not.toContain(BADGE);
      // Exactly one badge in the whole picker.
      expect(screen.getAllByText(BADGE)).toHaveLength(1);
    } finally {
      unmount();
      cleanup();
    }
  });

  it("badges a driving custom category and not a non-driving one", () => {
    const { unmount } = form({
      categories: [
        { id: "c-urgent", name: "Urgent", drivesSummary: true },
        { id: "c-cosmetic", name: "Cosmetic", drivesSummary: false },
      ],
    });
    try {
      expect(labelOf(screen.getByRole("radio", { name: /Urgent/ }))).toContain(BADGE);
      expect(labelOf(screen.getByRole("radio", { name: "Cosmetic" }))).not.toContain(BADGE);
      // Safety (seed) + Urgent (custom): two badges, nothing else.
      expect(screen.getAllByText(BADGE)).toHaveLength(2);
    } finally {
      unmount();
      cleanup();
    }
  });

  it("a configured row wins over the seed rule, both ways", () => {
    const { unmount } = form({
      categories: [
        // The tenant reconfigured Safety not to drive the summary, and
        // Recommendation to drive it: the badge follows the config.
        { id: "safety", name: "safety", drivesSummary: false },
        { id: "recommendation", name: "recommendation", drivesSummary: true },
      ],
    });
    try {
      expect(labelOf(screen.getByRole("radio", { name: /Safety/ }))).not.toContain(BADGE);
      expect(labelOf(screen.getByRole("radio", { name: /Recommendation/ }))).toContain(BADGE);
      expect(screen.getAllByText(BADGE)).toHaveLength(1);
    } finally {
      unmount();
      cleanup();
    }
  });

  it("a custom category without the flag defaults to driving, like the report side", () => {
    const { unmount } = form({
      categories: [{ id: "c-misc", name: "Misc" }],
    });
    try {
      expect(labelOf(screen.getByRole("radio", { name: /Misc/ }))).toContain(BADGE);
    } finally {
      unmount();
      cleanup();
    }
  });

  it("picking a category reports its value, and the current value is checked", () => {
    const onCategoryChange = vi.fn();
    const { unmount } = form({
      category: "safety",
      categories: [{ id: "c-urgent", name: "Urgent", drivesSummary: true }],
      onCategoryChange,
    });
    try {
      expect((screen.getByRole("radio", { name: /Safety/ }) as HTMLInputElement).checked).toBe(true);
      fireEvent.click(screen.getByRole("radio", { name: /Urgent/ }));
      expect(onCategoryChange).toHaveBeenCalledWith("c-urgent");
    } finally {
      unmount();
      cleanup();
    }
  });

  it("the badge reads exactly 'In summary'", () => {
    expect(BADGE).toBe("In summary");
  });
});
