// @vitest-environment happy-dom
/**
 * #522 — the template editor route in its phone/tablet bands, rendered
 * through the real route (the same harness shape as
 * template-edit-dirty.test.tsx), with matchMedia stubbed to each band's
 * width — the loader's initialLayout is only the server snapshot, and
 * matchMedia has the last word after mount.
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { createRoutesStub } from "react-router";
import TemplateEdit from "~/routes/template-edit";

function loaderData(initialLayout: "phone" | "tablet" | "desktop") {
  return {
    id: "t1",
    name: "Standard Residential Inspection",
    version: 3,
    schema: {
      schemaVersion: 2,
      sections: [
        { id: "s1", title: "Roof", items: [{ id: "i1", label: "Shingles", type: "rich" }] },
        { id: "s2", title: "Attic", items: [{ id: "i2", label: "Insulation", type: "rich" }] },
      ],
      ratingSystem: {
        name: "Standard 5-Level",
        defaultLevelId: "S",
        levels: [
          { id: "S", label: "Satisfactory" },
          { id: "D", label: "Defect" },
        ],
      },
    },
    token: "test-token",
    defectCategories: [],
    defaultProfileId: null,
    statutoryFormId: null,
    initialLayout,
  };
}

// Stubbed ONCE for the file, not per test (see template-edit-dirty.test.tsx).
vi.stubGlobal(
  "fetch",
  vi.fn(async () => new Response("{}", { headers: { "content-type": "application/json" } })),
);

/** A matchMedia answering `max-width: Npx` queries from a fixed width. */
function stubWidth(width: number) {
  vi.stubGlobal("matchMedia", (query: string) => {
    const limit = Number(/max-width:\s*([\d.]+)px/.exec(query)?.[1] ?? "-1");
    return {
      matches: width <= limit,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
      onchange: null,
    };
  });
}

function renderEditor(initialLayout: "phone" | "tablet" | "desktop") {
  stubWidth(initialLayout === "phone" ? 390 : initialLayout === "tablet" ? 834 : 1280);
  const Stub = createRoutesStub([
    {
      path: "/templates/:id/edit",
      Component: TemplateEdit,
      loader: () => loaderData(initialLayout),
      action: async () => ({ ok: true, version: 4 }),
    },
    { path: "/library/templates", Component: () => <div>Template list</div> },
    { path: "/resources/comments-library", loader: () => ({ comments: [] }) },
  ]);
  return render(<Stub initialEntries={["/templates/t1/edit"]} />);
}

describe("template editor — responsive layout (#522)", () => {
  it("phone: editor surface with a Sections/Items trigger bar; picking an item closes the drawer onto its editor", async () => {
    const { container } = renderEditor("phone");

    expect(await screen.findByRole("navigation", { name: "Template sections and items" })).toBeTruthy();
    expect(container.querySelector('[data-layout="phone"]')).toBeTruthy();
    // No item picked yet: the main surface says how to pick one.
    expect(screen.getByText("Pick an item to edit it here.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Items" }));
    const itemsDrawer = screen.getByRole("dialog", { name: "Items" });
    fireEvent.click(within(itemsDrawer).getByRole("button", { name: /Shingles rich$/ }));

    // Drawer closed, and the item's properties are the main surface now.
    expect(itemsDrawer.getAttribute("aria-hidden")).toBe("true");
    expect(screen.getByRole("button", { name: "Properties" })).toBeTruthy();
    expect(screen.queryByText("Pick an item to edit it here.")).toBeNull();
  });

  it("phone: the Sections drawer switches the section the Items drawer lists", async () => {
    renderEditor("phone");

    fireEvent.click(await screen.findByRole("button", { name: "Sections" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Sections" })).getByRole("button", { name: /^Attic/ }));

    fireEvent.click(screen.getByRole("button", { name: "Items" }));
    expect(screen.getByRole("dialog", { name: "Items" }).textContent).toContain("Insulation");
  });

  it("tablet: item pane beside the editor, sections in a drawer", async () => {
    const { container } = renderEditor("tablet");

    expect(await screen.findByRole("button", { name: /Shingles rich$/ })).toBeTruthy();
    expect(container.querySelector('[data-layout="tablet"]')).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Template sections and items" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /^Roof Sections$/ }));
    expect(screen.getByRole("dialog", { name: "Sections" }).textContent).toContain("Attic");
  });

  it("desktop: three columns, no trigger bar", async () => {
    const { container } = renderEditor("desktop");

    expect(await screen.findByRole("button", { name: /Shingles rich$/ })).toBeTruthy();
    expect(container.querySelector('[data-layout="desktop"]')).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Template sections and items" })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
