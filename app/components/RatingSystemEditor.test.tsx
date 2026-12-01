// @vitest-environment happy-dom
// Rating-model scheme v11.6, §8 + §6 — the standard editor's live counts,
// abbreviation rules, order validation, and library guardrail.
// The editor posts through a guarded submit, so it renders inside a routes
// stub (the same pattern as useGuardedSubmit.test.tsx); the template path
// (onSaveLevels) never touches the fetcher.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { createRoutesStub } from "react-router";
import { RatingSystemEditor, type EditorSystem } from "./RatingSystemEditor";

afterEach(cleanup);

const SYSTEM: EditorSystem = {
    id: "sys-3",
    name: "Standard 3-Level",
    slug: "standard-3-level",
    description: "",
    isDefault: false,
    levels: [
        { id: "S", abbreviation: "S", label: "Satisfactory", color: "#22c55e", severity: "good", isDefect: false, hotkey: "1" },
        { id: "M", abbreviation: "M", label: "Monitor", color: "#f59e0b", severity: "marginal", isDefect: false, hotkey: "2" },
        { id: "D", abbreviation: "D", label: "Defect", color: "#ef4444", severity: "significant", isDefect: true, pausesAdvance: true, hotkey: "3" },
    ],
};

const ITEM_WORDS: readonly (readonly string[])[] = [
    ["Satisfactory", "Monitor", "Defect"],
    ["Good", "Poor"],
];

/** Form bodies the stub action received, in order. */
let calls: Array<Record<string, string>> = [];
beforeEach(() => { calls = []; });

function renderEditor(props: Partial<React.ComponentProps<typeof RatingSystemEditor>> = {}) {
    const onSaveLevels = vi.fn();
    const onClose = vi.fn();
    const onBackfillDependents = vi.fn();
    const Stub = createRoutesStub([
        {
            path: "/",
            Component: () => (
                <RatingSystemEditor
                    open
                    onClose={onClose}
                    system={SYSTEM}
                    onSaveLevels={onSaveLevels}
                    itemWords={ITEM_WORDS}
                    {...props}
                />
            ),
            action: async ({ request }: { request: Request }) => {
                const fd = await request.formData();
                calls.push(Object.fromEntries([...fd.entries()].map(([k, v]) => [k, String(v)])));
                return { ok: true };
            },
        },
    ]);
    render(<Stub initialEntries={["/"]} />);
    return { onSaveLevels, onClose, onBackfillDependents };
}

function labelInputs() {
    return screen.getAllByPlaceholderText("Full label, e.g. Satisfactory") as HTMLInputElement[];
}
function abbrInputs() {
    return screen.getAllByPlaceholderText("ABBR") as HTMLInputElement[];
}
/** Click a level's "Move up" button, re-querying each time: the click
 *  re-renders the list, so a captured button reference goes stale. */
function clickMoveUp(idx: number) {
    fireEvent.click(screen.getAllByLabelText("Move up")[idx]);
}

describe("RatingSystemEditor follow/custom counts", () => {
    it("shows the live counts and moves items when a label is renamed", () => {
        renderEditor();
        expect(screen.getByText(/1 follow · 1 custom/)).toBeTruthy();
        fireEvent.change(labelInputs()[2], { target: { value: "Repair Needed" } });
        expect(screen.getByText(/0 follow · 2 custom/)).toBeTruthy();
    });
});

describe("RatingSystemEditor abbreviations", () => {
    it("derives a new level’s abbreviation from its label", () => {
        renderEditor();
        fireEvent.click(screen.getByText("+ Add level"));
        fireEvent.change(labelInputs()[3], { target: { value: "Needs Review" } });
        expect(abbrInputs()[3].value).toBe("NR");
    });

    it("replaces a conflicting abbreviation with the first 3 letters of the label", () => {
        renderEditor();
        fireEvent.change(abbrInputs()[1], { target: { value: "S" } });
        fireEvent.blur(abbrInputs()[1]);
        expect(abbrInputs()[1].value).toBe("Mon");
    });

    it("blocks the save when a conflict survives the fallback", () => {
        renderEditor();
        // Give the Defect level the abbreviation "Def" first, then make
        // Monitor a second "Defective"/"Def": the fallback for its label is
        // "Def" too, so the duplicate stays and the save must block.
        fireEvent.change(abbrInputs()[2], { target: { value: "Def" } });
        fireEvent.blur(abbrInputs()[2]);
        fireEvent.change(labelInputs()[1], { target: { value: "Defective" } });
        fireEvent.change(abbrInputs()[1], { target: { value: "Def" } });
        fireEvent.blur(abbrInputs()[1]);
        expect(screen.getByText(/Abbreviation "DEF" is used more than once/)).toBeTruthy();
        expect((screen.getByText("Save changes") as HTMLButtonElement).disabled).toBe(true);
    });
});

describe("RatingSystemEditor order validation", () => {
    it("warns on a deviating order and fixes it without saving", () => {
        const { onSaveLevels } = renderEditor();
        // Defect moves up twice: 2 → 1, then 1 → 0.
        clickMoveUp(2);
        clickMoveUp(1);
        fireEvent.click(screen.getByText("Save changes"));
        expect(screen.getByText("The order runs opposite to good → bad. Inspectors tap by position, so a reversed order rates the wrong thing.")).toBeTruthy();
        expect(onSaveLevels).not.toHaveBeenCalled();
        fireEvent.click(screen.getByText("Fix order"));
        expect(screen.queryByText("The order runs opposite to good → bad. Inspectors tap by position, so a reversed order rates the wrong thing.")).toBeNull();
        fireEvent.click(screen.getByText("Save changes"));
        expect(onSaveLevels).toHaveBeenCalledTimes(1);
        const [levels, confirmed] = onSaveLevels.mock.calls[0] as [Array<{ label: string }>, boolean];
        expect(levels.map((l) => l.label)).toEqual(["Satisfactory", "Monitor", "Defect"]);
        expect(confirmed).toBe(false);
    });

    it("saving anyway stores the confirmation on the standard", () => {
        const { onSaveLevels } = renderEditor();
        clickMoveUp(2);
        clickMoveUp(1);
        fireEvent.click(screen.getByText("Save changes"));
        fireEvent.click(screen.getByText("Save anyway"));
        expect(onSaveLevels).toHaveBeenCalledTimes(1);
        const [levels, confirmed] = onSaveLevels.mock.calls[0] as [Array<{ label: string }>, boolean];
        expect(levels.map((l) => l.label)).toEqual(["Defect", "Satisfactory", "Monitor"]);
        expect(confirmed).toBe(true);
    });
});

describe("RatingSystemEditor guardrail", () => {
    it("lists dependents and offers the one-click backfill", () => {
        const onBackfill = vi.fn();
        renderEditor({
            onSaveLevels: undefined,
            dependents: [{ id: "t1", name: "Roof Template", via: "bound" }],
            onBackfillDependents: onBackfill,
        });
        expect(screen.getByText("Roof Template")).toBeTruthy();
        expect(screen.getByText(/bound/)).toBeTruthy();
        fireEvent.click(screen.getByText("Backfill these templates"));
        expect(onBackfill).toHaveBeenCalledTimes(1);
    });

    it("saving over dependents asks for an explicit confirmation", async () => {
        renderEditor({
            onSaveLevels: undefined,
            dependents: [{ id: "t1", name: "Roof Template", via: "bound" }],
        });
        fireEvent.change(labelInputs()[2], { target: { value: "Repair Needed" } });
        fireEvent.click(screen.getByText("Save changes"));
        expect(screen.getByText("Still save this standard?")).toBeTruthy();
        fireEvent.click(screen.getByText("Save anyway"));
        await waitFor(() => expect(calls.length).toBe(1));
        expect(calls[0].confirmUnbackfilledDependents).toBe("true");
        expect(calls[0].intent).toBe("save");
    });
});
