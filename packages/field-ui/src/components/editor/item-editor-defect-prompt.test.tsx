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
      const safety = screen.getByRole("radio", { name: /Safety/ });
      expect((safety as HTMLInputElement).checked).toBe(true);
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

  it("#493 — a tap (pointer) rating to Defect switches the canned-comments tab to Defects", () => {
    const item = {
      id: "i1",
      label: "Roof Covering",
      type: "rich",
      tabs: {
        information: [],
        limitations: [],
        defects: [{ id: "d1", title: "Loose flashing", category: "safety", location: "", comment: "Flashing is loose.", photos: [], default: false }],
      },
    };
    const { rerender, unmount } = render(
      <IE {...base} item={item} result={{ rating: "Satisfactory" }} onAddCustomDefect={vi.fn()} />,
    );
    try {
      // The defects search box only renders on the Defects tab.
      expect(screen.queryByLabelText(m.editor_canned_search_aria())).toBeNull();
      rerender(
        <IE {...base} item={item} result={{ rating: "Defect" }} lastRatingSource="pointer" onAddCustomDefect={vi.fn()} />,
      );
      expect(screen.getByLabelText(m.editor_canned_search_aria())).toBeTruthy();
    } finally {
      unmount();
      cleanup();
    }
  });
});

describe("ItemEditor — per-defect photo chip (#492)", () => {
  it("the chip is a 44px target", () => {
    const item = {
      id: "i1",
      label: "Roof Covering",
      type: "rich",
      tabs: {
        information: [],
        limitations: [],
        defects: [{ id: "d1", title: "Loose flashing", category: "safety", location: "", comment: "Flashing is loose.", photos: [], default: false }],
      },
    };
    const props = {
      ...base,
      item,
      result: { rating: "Satisfactory", tabs: { defects: [{ cannedId: "d1", included: true }] } },
      onAddCustomDefect: vi.fn(),
      onAddDefectPhoto: vi.fn(),
    };
    const { rerender, unmount } = render(<IE {...props} />);
    try {
      // Rating Defect auto-expands the Defects tab, which is where the
      // per-defect photo chip lives.
      rerender(<IE {...props} result={{ rating: "Defect", tabs: { defects: [{ cannedId: "d1", included: true }] } }} />);
      const chip = screen.getByRole("button", { name: m.editor_item_add_defect_photo_aria() });
      expect(chip.className).toContain("min-h-11");
    } finally {
      unmount();
      cleanup();
    }
  });
});
