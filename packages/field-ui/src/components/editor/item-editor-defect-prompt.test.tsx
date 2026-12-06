// @vitest-environment happy-dom
/**
 * User decision 2026-12-06 — a note started from the Defect prompt
 * ("Rated Defect. Add a defect note") defaults to Safety: only `safety`
 * drives the report summary among the seed categories, so a prompt note
 * must clear the item's pending state. The global custom-defect default
 * stays `recommendation` (makeCustomDefect); only this prompt flow
 * overrides it — here, and in Speed Mode's inline defect form.
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { ItemEditor } from "./ItemEditor";
import type { ComponentProps } from "react";
import { FieldDataSourceProvider } from "../../context";
import { createEmptyEditorData, createFakeDataSource } from "../../testing/fake-data-source";
import { m } from "../../i18n";

const fake = createFakeDataSource({ data: createEmptyEditorData() });
function IE(props: ComponentProps<typeof ItemEditor>) {
  return (
    <FieldDataSourceProvider dataSource={fake}>
      <ItemEditor {...props} />
    </FieldDataSourceProvider>
  );
}

const CATEGORIES = [
  { id: "safety", name: "safety", drivesSummary: true },
  { id: "maintenance", name: "maintenance", drivesSummary: false },
  { id: "recommendation", name: "recommendation", drivesSummary: false },
];

const base = {
  sectionTitle: "Roof",
  onRating: vi.fn(),
  onNotes: vi.fn(),
  onNotesBlur: vi.fn(),
  defectCategories: CATEGORIES,
};

describe("ItemEditor — Defect prompt defaults the note category to Safety", () => {
  it("a note added from the prompt is created with category safety", () => {
    const onAddCustomDefect = vi.fn();
    const { unmount } = render(
      <IE
        {...base}
        item={{ id: "i1", label: "Roof Covering", type: "rich" }}
        result={{ rating: "Defect" }}
        onAddCustomDefect={onAddCustomDefect}
      />,
    );
    try {
      // The prompt shows: rated defect, no defect comment at all.
      expect(screen.getByTestId("defect-prompt")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: m.editor_defect_prompt_add() }));
      // The form opens with Safety pre-selected (not the `recommendation`
      // global default).
      const category = screen.getByRole("combobox", { name: m.editor_customdefect_category_aria() });
      if (!(category instanceof HTMLSelectElement)) throw new Error("expected a category <select>");
      expect(category.value).toBe("safety");
      fireEvent.change(screen.getByLabelText(m.editor_customdefect_title_aria()), { target: { value: "Loose flashing" } });
      fireEvent.click(screen.getByRole("button", { name: m.editor_customdefect_add() }));
      expect(onAddCustomDefect).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Loose flashing", category: "safety" }),
      );
    } finally {
      unmount();
      cleanup();
    }
  });

  it("a keyboard rating to Defect auto-opens the form with Safety too", () => {
    const onAddCustomDefect = vi.fn();
    const { rerender, unmount } = render(
      <IE
        {...base}
        item={{ id: "i1", label: "Roof Covering", type: "rich" }}
        result={{ rating: "Satisfactory" }}
        lastRatingSource="keyboard"
        onAddCustomDefect={onAddCustomDefect}
      />,
    );
    try {
      expect(screen.queryByTestId("defect-prompt")).toBeNull();
      rerender(
        <IE
          {...base}
          item={{ id: "i1", label: "Roof Covering", type: "rich" }}
          result={{ rating: "Defect" }}
          lastRatingSource="keyboard"
          onAddCustomDefect={onAddCustomDefect}
        />,
      );
      expect(screen.getByTestId("defect-prompt")).toBeTruthy();
      fireEvent.change(screen.getByLabelText(m.editor_customdefect_title_aria()), { target: { value: "Cracked tile" } });
      fireEvent.click(screen.getByRole("button", { name: m.editor_customdefect_add() }));
      expect(onAddCustomDefect).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Cracked tile", category: "safety" }),
      );
    } finally {
      unmount();
      cleanup();
    }
  });

  it("no prompt, no form for a non-defect rating", () => {
    const { unmount } = render(
      <IE
        {...base}
        item={{ id: "i1", label: "Roof Covering", type: "rich" }}
        result={{ rating: "Satisfactory" }}
        onAddCustomDefect={vi.fn()}
      />,
    );
    try {
      expect(screen.queryByTestId("defect-prompt")).toBeNull();
      expect(screen.queryByLabelText(m.editor_customdefect_title_aria())).toBeNull();
    } finally {
      unmount();
      cleanup();
    }
  });
});
