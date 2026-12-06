// @vitest-environment happy-dom
/**
 * #483 — the three delete flows through the real route UI: section, leaf
 * item and canned comment each ask for confirmation naming what goes, and
 * each offers Undo on a toast that puts it back.
 *
 * The ToastPortal is rendered alongside the stub: the route test's stub has
 * no root layout, and the portal is what makes the Undo button exist.
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { createRoutesStub } from "react-router";
import TemplateEdit from "~/routes/template-edit";
import { ToastPortal } from "~/components/Toast";

const LOADER_DATA = {
  id: "t1",
  name: "Standard Residential Inspection",
  version: 3,
  schema: {
    schemaVersion: 2,
    sections: [
      {
        id: "s1",
        title: "Roof",
        items: [
          {
            id: "i1", label: "Shingles", type: "rich",
            ratingOptions: ["Satisfactory", "Defect"],
            tabs: {
              information: [{ id: "c1", title: "Old shingles", comment: "Worn.", default: false }],
              limitations: [],
              defects: [],
            },
          },
          { id: "i2", label: "Gutters", type: "text" },
        ],
      },
      {
        id: "s2",
        title: "Plumbing",
        items: [
          { id: "i4", label: "Pipes", type: "text" },
          { id: "i5", label: "Faucets", type: "text" },
        ],
      },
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
};

// Stubbed ONCE for the file, not per test, and never unstubbed (see
// template-edit-name-width.test.tsx).
vi.stubGlobal(
  "fetch",
  vi.fn(async () => new Response("{}", { headers: { "content-type": "application/json" } })),
);

function renderEditor() {
  const Stub = createRoutesStub([
    {
      path: "/templates/:id/edit",
      Component: TemplateEdit,
      loader: () => LOADER_DATA,
      action: async () => ({ ok: true, version: 4 }),
    },
    { path: "/library/templates", Component: () => <div>Template list</div> },
    { path: "/resources/comments-library", loader: () => ({ comments: [] }) },
  ]);
  render(
    <>
      <Stub initialEntries={["/templates/t1/edit"]} />
      <ToastPortal />
    </>,
  );
}

async function confirmDelete() {
  fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
}

describe("template editor — delete confirm + undo (#483)", () => {
  it("section delete asks, names the count, and Undo puts it back", async () => {
    renderEditor();
    await screen.findByText("Plumbing");
    fireEvent.click(screen.getByRole("button", { name: "Section options for Plumbing" }));
    await confirmDelete();
    // The dialog names the section and its item count.
    expect(await screen.findByText('Delete "Plumbing" and its 2 items?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.queryByText("Plumbing")).not.toBeInTheDocument();
    expect(await screen.findByText('Section "Plumbing" deleted')).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Plumbing")).toBeInTheDocument();
    expect(screen.queryByText('Section "Plumbing" deleted')).not.toBeInTheDocument();
  });

  it("leaf item delete asks, and Undo puts it back", async () => {
    renderEditor();
    await screen.findByText("Gutters");
    fireEvent.click(screen.getByText("Gutters"));
    fireEvent.click(screen.getByRole("button", { name: "Edit Gutters" }));
    await confirmDelete();
    expect(await screen.findByText('Delete "Gutters"?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.queryByText("Gutters")).not.toBeInTheDocument();
    expect(await screen.findByText('Item "Gutters" deleted')).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Gutters")).toBeInTheDocument();
  });

  it("canned comment delete asks, and Undo puts it back", async () => {
    renderEditor();
    await screen.findByText("Shingles");
    fireEvent.click(screen.getByText("Shingles"));
    fireEvent.click(screen.getByRole("button", { name: "Comments" }));
    expect(await screen.findByDisplayValue("Old shingles")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete comment" }));
    expect(await screen.findByText('Delete "Old shingles"?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.queryByDisplayValue("Old shingles")).not.toBeInTheDocument();
    expect(await screen.findByText('Comment "Old shingles" deleted')).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByDisplayValue("Old shingles")).toBeInTheDocument();
  });
});
