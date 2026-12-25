// @vitest-environment happy-dom
/**
 * #522 — the template editor's responsive bands: desktop keeps its three
 * columns, tablet keeps the item pane beside the editor with sections in a
 * drawer, and phone shows the editor alone behind a bottom trigger bar.
 * Rendered with stub surfaces so the arrangement itself is what is proved.
 */
import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { useState } from "react";

import { TemplateEditLayout, type TemplateEditDrawer } from "./TemplateEditLayout";
import type { EditorLayout } from "@core/field-ui/hooks/useBreakpoint";

function Harness({ layout }: { layout: EditorLayout }) {
  const [drawer, setDrawer] = useState<TemplateEditDrawer>(null);
  return (
    <TemplateEditLayout
      layout={layout}
      drawer={drawer}
      onDrawerChange={setDrawer}
      sectionTitle="Roof"
      sectionRail={<div>rail column</div>}
      sectionDrawer={<div>rail drawer</div>}
      itemColumn={<div>item column</div>}
      itemPane={<div>item pane</div>}
      itemDrawer={<div>item drawer</div>}
      editor={<div>editor surface</div>}
    />
  );
}

describe("TemplateEditLayout — #522", () => {
  it("desktop: rail, item column and editor side by side, no trigger bar or drawers", () => {
    const { container } = render(<Harness layout="desktop" />);

    const root = container.querySelector('[data-layout="desktop"]')!;
    // Side by side means a row, in rail -> items -> editor order; a stacked
    // or reordered layout must not pass as desktop.
    expect(root.className).toContain("flex");
    expect(root.className).not.toContain("flex-col");
    const rail = screen.getByText("rail column");
    const column = screen.getByText("item column");
    const editor = screen.getByText("editor surface");
    expect(rail.compareDocumentPosition(column) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(column.compareDocumentPosition(editor) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("rail column")).toBeTruthy();
    expect(screen.getByText("item column")).toBeTruthy();
    expect(screen.getByText("editor surface")).toBeTruthy();
    expect(screen.queryByText("item pane")).toBeNull();
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("tablet: item pane beside the editor, sections behind the named trigger", () => {
    const { container } = render(<Harness layout="tablet" />);

    const root = container.querySelector('[data-layout="tablet"]')!;
    expect(root.className).toContain("flex");
    expect(root.className).not.toContain("flex-col");
    // Item pane first, editor after it: beside, not stacked.
    expect(screen.getByText("item pane").compareDocumentPosition(screen.getByText("editor surface"))
      & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("item pane")).toBeTruthy();
    expect(screen.getByText("editor surface")).toBeTruthy();
    expect(screen.queryByText("rail column")).toBeNull();
    expect(screen.queryByText("item column")).toBeNull();

    // The trigger names the section being edited; opening it shows the
    // sections drawer, and its Close button puts it away.
    fireEvent.click(screen.getByRole("button", { name: /Roof/ }));
    const dialog = screen.getByRole("dialog", { name: "Sections" });
    expect(dialog.textContent).toContain("rail drawer");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("phone: editor alone, bottom trigger bar opens sections and items drawers", () => {
    const { container } = render(<Harness layout="phone" />);

    expect(container.querySelector('[data-layout="phone"]')).toBeTruthy();
    expect(screen.getByText("editor surface")).toBeTruthy();
    expect(screen.queryByText("rail column")).toBeNull();
    expect(screen.queryByText("item pane")).toBeNull();

    // The phone bar carries the data-mobile-nav mark so floating notices
    // lift above it instead of covering its labels.
    expect(document.documentElement.hasAttribute("data-mobile-nav")).toBe(true);

    const nav = screen.getByRole("navigation", { name: "Template sections and items" });
    // The bar carries the safe-area inset so its labels clear the home
    // indicator; it is in flow, so it never covers the editor.
    expect(nav.className).toContain("pb-[env(safe-area-inset-bottom)]");

    fireEvent.click(screen.getByRole("button", { name: "Sections" }));
    expect(screen.getByRole("dialog", { name: "Sections" }).textContent).toContain("rail drawer");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Items" }));
    expect(screen.getByRole("dialog", { name: "Items" }).textContent).toContain("item drawer");
  });

  it("clears the data-mobile-nav mark when the phone nav unmounts, and never sets it on desktop", () => {
    const phone = render(<Harness layout="phone" />);
    expect(document.documentElement.hasAttribute("data-mobile-nav")).toBe(true);
    phone.unmount();
    expect(document.documentElement.hasAttribute("data-mobile-nav")).toBe(false);
    render(<Harness layout="desktop" />);
    expect(document.documentElement.hasAttribute("data-mobile-nav")).toBe(false);
  });

  it("phone trigger bar uses template labels, not the inspection editor's preview/theme tabs", () => {
    render(<Harness layout="phone" />);

    expect(screen.queryByRole("button", { name: /preview/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /theme/i })).toBeNull();
  });
});
