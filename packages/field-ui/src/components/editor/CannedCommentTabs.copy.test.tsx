// @vitest-environment happy-dom
/**
 * Copying an included defect creates a custom defect that renders directly
 * under its source row. A copy at the bottom of the tab was off-screen, so
 * the original still looked unfinished ("the red line won't clear").
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { CannedCommentTabs, type CannedCommentTabsProps } from "./CannedCommentTabs";

const canned = [
    { id: "d1", title: "Cracked tile", comment: "Tile is cracked.", category: "recommendation" },
    { id: "d2", title: "Loose rail", comment: "Rail is loose.", category: "safety" },
] as CannedCommentTabsProps["currentTabEntries"];

function baseProps(overrides: Partial<CannedCommentTabsProps> = {}): CannedCommentTabsProps {
    return {
        visibleTabs: [{ id: "defects", label: "Defects" }],
        activeTab: "defects",
        onChangeTab: () => {},
        rawTabEntries: canned,
        currentTabEntries: canned,
        includedSet: new Set(["d1", "d2"]),
        defectQuery: "",
        onDefectQueryChange: () => {},
        resultAttributes: undefined,
        defectPhotoChip: () => null,
        cannedDefectPhotoCount: () => 0,
        libraryMatches: [],
        onInsertFromLibrary: () => {},
        customDefects: [],
        customFormOpen: false,
        onOpenCustomForm: () => {},
        customTitle: "",
        customComment: "",
        customCategory: "recommendation",
        customTrade: "",
        saveToLibrary: false,
        showSaveToLibrary: false,
        onCustomTitleChange: () => {},
        onCustomCommentChange: () => {},
        onCustomCategoryChange: () => {},
        onCustomTradeChange: () => {},
        onSaveToLibraryChange: () => {},
        onCancelCustomForm: () => {},
        onSubmitCustomDefect: () => {},
        ...overrides,
    };
}

describe("CannedCommentTabs — defect Copy next to the original", () => {
    afterEach(() => { vi.useRealTimers(); });
    it("Copy on an included canned defect adds a sourced custom defect without toggling it off", () => {
        vi.useFakeTimers();
        const onAddCustomDefect = vi.fn();
        const onToggleCanned = vi.fn();
        render(<CannedCommentTabs {...baseProps({ onAddCustomDefect, onToggleCanned })} />);
        fireEvent.click(screen.getAllByRole("button", { name: "Copy this defect" })[0]);
        expect(onAddCustomDefect).toHaveBeenCalledWith(expect.objectContaining({
            title: "Cracked tile", comment: "Tile is cracked.", sourceCannedId: "d1",
        }));
        expect(onToggleCanned).not.toHaveBeenCalled();
        vi.runAllTimers();
    });

    it("renders a sourced copy directly under its source, before the next canned row", () => {
        const { container } = render(<CannedCommentTabs {...baseProps({
            onAddCustomDefect: () => {},
            customDefects: [
                { id: "copy-1", title: "Cracked tile copy", comment: "Second one.", included: true, category: "recommendation", sourceCannedId: "d1" },
            ],
        })} />);
        const text = container.textContent ?? "";
        expect(text.indexOf("Cracked tile copy")).toBeGreaterThan(text.indexOf("Cracked tile"));
        expect(text.indexOf("Cracked tile copy")).toBeLessThan(text.indexOf("Loose rail"));
        expect(container.querySelector('[data-defect-copy-of="d1"]')).toBeTruthy();
    });

    it("a copy whose source is filtered out still renders (bottom fallback)", () => {
        render(<CannedCommentTabs {...baseProps({
            currentTabEntries: [canned[1]],
            onAddCustomDefect: () => {},
            customDefects: [
                { id: "copy-1", title: "Cracked tile copy", comment: "Second one.", included: true, category: "recommendation", sourceCannedId: "d1" },
            ],
        })} />);
        expect(screen.getByText("Cracked tile copy")).toBeTruthy();
    });
});
