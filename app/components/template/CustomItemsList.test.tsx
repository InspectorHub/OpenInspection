// @vitest-environment happy-dom
// Rating-model scheme v11.6, §9 — the custom-items list is where the owner
// reviews what the backfill inferred. These tests pin the per-word review
// actions (confirm keeps the defect class, uncheck records the word as
// not defect, marking it defect again reverses that), the order fix
// (only severity-bearing words move, among their own slots), and restore
// follow (marker cleared, words back to the standard).
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { CustomItemsList } from "./CustomItemsList";
import type { RatingLevel, TemplateItem, TemplateSection } from "./types";

const STANDARD: RatingLevel[] = [
    { id: "S", label: "Satisfactory", severity: "good", isDefect: false },
    { id: "M", label: "Monitor", severity: "marginal", isDefect: false },
    { id: "D", label: "Defect", severity: "significant", isDefect: true },
];

function makeSections(): TemplateSection[] {
    return [
        {
            id: "s1",
            title: "Roof",
            items: [
                {
                    id: "i-custom", label: "Shingles", type: "rich",
                    ratingOptions: ["Poor", "Fair", "Good"],
                    ratingCustom: { defectOptions: ["Poor"], pendingDefectReview: ["Poor"] },
                } as TemplateItem,
                {
                    id: "i-follow", label: "Flashing", type: "rich",
                    ratingOptions: ["Satisfactory", "Monitor", "Defect"],
                } as TemplateItem,
            ],
        } as TemplateSection,
    ];
}

function harness() {
    let sections = makeSections();
    const updateSections = vi.fn((fn: (s: TemplateSection[]) => TemplateSection[]) => {
        sections = structuredClone(fn(structuredClone(sections)));
    });
    const onJumpToItem = vi.fn();
    const renderList = () => render(
        <CustomItemsList
            sections={sections}
            standardLevels={STANDARD}
            updateSections={updateSections}
            onJumpToItem={onJumpToItem}
        />,
    );
    const r = renderList();
    const rerender = () => { r.rerender(
        <CustomItemsList
            sections={sections}
            standardLevels={STANDARD}
            updateSections={updateSections}
            onJumpToItem={onJumpToItem}
        />,
    ); };
    return { get: () => sections, updateSections, onJumpToItem, rerender };
}

describe("CustomItemsList", () => {
    it("shows the custom item with its pending word and the counts", () => {
        harness();
        expect(screen.getByText("Shingles")).toBeTruthy();
        // The word tag carries the "· Needs review" mark (the filter chip is
        // the bare "Needs review" label, so the tag needs the middot).
        expect(screen.getByText("· Needs review")).toBeTruthy();
        expect(screen.getByText("1 custom · 1 need review · 1 reversed order")).toBeTruthy();
        expect(screen.getByText("Order runs opposite to good → bad.")).toBeTruthy();
    });

    it("confirming a guessed word keeps the defect class and clears the review mark", () => {
        const h = harness();
        fireEvent.click(screen.getByText("Confirm"));
        h.rerender();
        expect(h.get()[0].items[0].ratingCustom).toEqual({ defectOptions: ["Poor"] });
        expect(screen.queryByText("· Needs review")).toBeNull();
    });

    it("unchecking a guessed word records it as not defect", () => {
        const h = harness();
        fireEvent.click(screen.getByText("Uncheck"));
        h.rerender();
        // Recorded, not just removed: without the record the resolver
        // would derive defect from the word's label again.
        expect(h.get()[0].items[0].ratingCustom).toEqual({ nonDefectOptions: ["Poor"] });
        expect(screen.queryByText("· Needs review")).toBeNull();
        expect(screen.getByText("· Not a defect")).toBeTruthy();
    });

    it("marking an unchecked word defect again moves it back", () => {
        const h = harness();
        fireEvent.click(screen.getByText("Uncheck"));
        h.rerender();
        fireEvent.click(screen.getByText("Mark as defect"));
        h.rerender();
        expect(h.get()[0].items[0].ratingCustom).toEqual({ defectOptions: ["Poor"] });
        expect(screen.queryByText("· Not a defect")).toBeNull();
    });

    it("fixing the order moves only the severity-bearing words", () => {
        const h = harness();
        fireEvent.click(screen.getByText("Fix order"));
        h.rerender();
        // "Fair" carries no severity, so it stays in the middle; Poor (defect)
        // and Good swap around it.
        expect(h.get()[0].items[0].ratingOptions).toEqual(["Good", "Fair", "Poor"]);
        expect(screen.queryByText("Order runs opposite to good → bad.")).toBeNull();
    });

    it("keeping the order records the confirmation and hides the banner", () => {
        const h = harness();
        fireEvent.click(screen.getByText("Keep this order"));
        h.rerender();
        expect(h.get()[0].items[0].ratingCustom?.orderDeviationConfirmed).toBe(true);
        expect(screen.queryByText("Order runs opposite to good → bad.")).toBeNull();
    });

    it("restoring follow clears the marker and resets the words to the standard", () => {
        const h = harness();
        fireEvent.click(screen.getByText("Restore follow"));
        h.rerender();
        const item = h.get()[0].items[0];
        expect(item.ratingCustom).toBeUndefined();
        expect(item.ratingOptions).toEqual(["Satisfactory", "Monitor", "Defect"]);
    });

    it("the needs-review filter hides follow items", () => {
        harness();
        fireEvent.click(screen.getByText("Needs review"));
        expect(screen.getByText("Shingles")).toBeTruthy();
        expect(screen.queryByText("Flashing")).toBeNull();
    });

    it("the per-row button opens the per-item editor for that row", () => {
        const onCustomizeItem = vi.fn();
        render(
            <CustomItemsList
                sections={makeSections()}
                standardLevels={STANDARD}
                updateSections={vi.fn()}
                onJumpToItem={vi.fn()}
                onCustomizeItem={onCustomizeItem}
            />,
        );
        const buttons = screen.getAllByText("Customize rating options");
        expect(buttons).toHaveLength(2);
        fireEvent.click(buttons[0]!);
        expect(onCustomizeItem).toHaveBeenCalledWith("i-custom");
        fireEvent.click(buttons[1]!);
        expect(onCustomizeItem).toHaveBeenCalledWith("i-follow");
    });
});
