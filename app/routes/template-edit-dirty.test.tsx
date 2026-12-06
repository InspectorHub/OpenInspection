// @vitest-environment happy-dom
/**
 * #480 — the template editor shows a persistent dirty/saved state on the
 * Save button, autosaves a few seconds after the last change through the
 * plain submit path, and blocks leaving with unsaved changes.
 *
 * Rendered through the real route (the same shape as
 * template-edit-name-width.test.tsx): the guard is React Router's
 * `useBlocker`, so only a routed render proves it arms.
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { createRoutesStub } from "react-router";
import TemplateEdit from "~/routes/template-edit";
import { TEMPLATE_AUTOSAVE_DELAY_MS } from "~/hooks/useTemplateAutosave";

const LOADER_DATA = {
  id: "t1",
  name: "Standard Residential Inspection",
  version: 3,
  schema: {
    schemaVersion: 2,
    sections: [{ id: "s1", title: "Roof", items: [{ id: "i1", label: "Shingles", type: "rich" }] }],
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
// template-edit-name-width.test.tsx): the editor's comment-library fetcher
// is in flight when a test ends.
vi.stubGlobal(
  "fetch",
  vi.fn(async () => new Response("{}", { headers: { "content-type": "application/json" } })),
);

function renderEditor(action?: (formData: FormData) => Record<string, unknown>) {
  const saves: Array<Record<string, string>> = [];
  const Stub = createRoutesStub([
    {
      path: "/templates/:id/edit",
      Component: TemplateEdit,
      loader: () => LOADER_DATA,
      action: async ({ request }: { request: Request }) => {
        const formData = await request.formData();
        const entry: Record<string, string> = {};
        formData.forEach((value, key) => {
          entry[key] = String(value);
        });
        saves.push(entry);
        return action?.(formData) ?? { ok: true, version: 4 };
      },
    },
    { path: "/library/templates", Component: () => <div>Template list</div> },
    { path: "/resources/comments-library", loader: () => ({ comments: [] }) },
  ]);
  render(<Stub initialEntries={["/templates/t1/edit"]} />);
  return { saves };
}

// Real timers throughout: `findBy*` polls on timers, and the autosave delay
// is short enough (3 s) to wait out for real.
describe("template editor — dirty state and leave guard (#480)", () => {
  it("opens clean: the Save button reads Saved", async () => {
    renderEditor();
    expect(await screen.findByRole("button", { name: "Saved!" })).toBeInTheDocument();
    expect(screen.queryByTitle("Unsaved changes")).not.toBeInTheDocument();
  });

  it("typing the name marks the editor dirty, and the guard blocks leaving", async () => {
    renderEditor();
    const nameInput = await screen.findByDisplayValue("Standard Residential Inspection");
    fireEvent.change(nameInput, { target: { value: "Standard Residential Inspection v2" } });
    // Persistent dirty state on the button: "Save" plus the amber dot.
    expect(await screen.findByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(screen.getByTitle("Unsaved changes")).toBeInTheDocument();

    // The breadcrumb back is blocked while dirty: the stay/leave dialog
    // appears instead of navigating.
    fireEvent.click(screen.getByRole("link", { name: "Templates" }));
    expect(await screen.findByText("You have unsaved changes. Are you sure you want to leave?")).toBeInTheDocument();
    expect(screen.queryByText("Template list")).not.toBeInTheDocument();

    // Stay keeps the editor (and its edits) in place.
    fireEvent.click(screen.getByRole("button", { name: "Stay" }));
    expect(await screen.findByDisplayValue("Standard Residential Inspection v2")).toBeInTheDocument();

    // Leave navigates away.
    fireEvent.click(screen.getByRole("link", { name: "Templates" }));
    await screen.findByText("You have unsaved changes. Are you sure you want to leave?");
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    expect(await screen.findByText("Template list")).toBeInTheDocument();
  });

  it("autosaves a few seconds after the last change, then reads Saved again", async () => {
    const { saves } = renderEditor();
    const nameInput = await screen.findByDisplayValue("Standard Residential Inspection");
    fireEvent.change(nameInput, { target: { value: "Autosaved name" } });
    expect(await screen.findByRole("button", { name: "Save" })).toBeInTheDocument();

    await waitFor(() => expect(saves).toHaveLength(1), { timeout: TEMPLATE_AUTOSAVE_DELAY_MS + 5000 });
    // The plain submit path carried the edit (no dialog in between — the
    // autosave never opens the cleanup dialog by construction).
    expect(saves[0].name).toBe("Autosaved name");
    expect(JSON.parse(saves[0].schema).sections[0].items[0].label).toBe("Shingles");
    // The successful save re-baselined dirty tracking: clean again.
    expect(await screen.findByRole("button", { name: "Saved!" })).toBeInTheDocument();
  });
});
