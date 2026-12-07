// @vitest-environment happy-dom
/**
 * NI reason chips (phone-ni-reason, NCHILLC's fork): a Not Inspected rating
 * needs a recorded limitation, or the report prints a bare "Not inspected".
 * The item screen shows the reason row; the sheet offers the standard
 * one-tap reasons plus free text, all stored as custom limitations.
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

const base = {
  sectionTitle: "Roof",
  onRating: vi.fn(),
  onNotes: vi.fn(),
  onNotesBlur: vi.fn(),
  defectCategories: [],
};

const item = { id: "i1", label: "Roof Covering", type: "rich" };

describe("ItemEditor — NI reason", () => {
  it("a Not Inspected rating with no limitation shows the reason row, and the sheet records a tapped reason", () => {
    const onAddCustomLimitation = vi.fn();
    const { unmount } = render(
      <IE
        {...base}
        item={item}
        result={{ rating: "Not Inspected" }}
        onAddCustomLimitation={onAddCustomLimitation}
        onToggleCustomLimitation={vi.fn()}
      />,
    );
    try {
      fireEvent.click(screen.getByTestId("ni-reason-needed"));
      expect(screen.getByTestId("limitations-panel")).toBeTruthy();
      expect(screen.getByText(m.editor_ni_reason_title({ label: "Roof Covering" }))).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: m.editor_limitation_reason_locked() }));
      expect(onAddCustomLimitation).toHaveBeenCalledTimes(1);
      expect(onAddCustomLimitation).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Locked", included: true }),
      );
    } finally {
      unmount();
      cleanup();
    }
  });

  it("a recorded limitation clears the row", () => {
    const { unmount } = render(
      <IE
        {...base}
        item={item}
        result={{
          rating: "Not Inspected",
          customComments: { limitations: [{ id: "c1", title: "Locked", comment: "", included: true }] },
        }}
        onAddCustomLimitation={vi.fn()}
        onToggleCustomLimitation={vi.fn()}
      />,
    );
    try {
      expect(screen.queryByTestId("ni-reason-needed")).toBeNull();
    } finally {
      unmount();
      cleanup();
    }
  });

  it("an included template limitation clears the row too", () => {
    const { unmount } = render(
      <IE
        {...base}
        item={item}
        result={{
          rating: "Not Inspected",
          tabs: { limitations: [{ cannedId: "t1", included: true }] },
        }}
        onAddCustomLimitation={vi.fn()}
        onToggleCustomLimitation={vi.fn()}
      />,
    );
    try {
      expect(screen.queryByTestId("ni-reason-needed")).toBeNull();
    } finally {
      unmount();
      cleanup();
    }
  });

  it("no row for a Satisfactory rating or for Not Present", () => {
    const { unmount } = render(
      <IE {...base} item={item} result={{ rating: "Satisfactory" }} onAddCustomLimitation={vi.fn()} onToggleCustomLimitation={vi.fn()} />,
    );
    try {
      expect(screen.queryByTestId("ni-reason-needed")).toBeNull();
    } finally {
      unmount();
      cleanup();
    }
    const second = render(
      <IE {...base} item={item} result={{ rating: "Not Present" }} onAddCustomLimitation={vi.fn()} onToggleCustomLimitation={vi.fn()} />,
    );
    try {
      expect(screen.queryByTestId("ni-reason-needed")).toBeNull();
    } finally {
      second.unmount();
      cleanup();
    }
  });
});
