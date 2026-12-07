// @vitest-environment happy-dom
/**
 * #495 — one consistent search for canned comments, in the editor and in
 * the library. The search box renders on every canned tab (not just
 * Defects), and a library hit inserts as a saved custom defect at once
 * (one-tap insert) instead of seeding the add form.
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { CannedCommentTabs, type CannedCommentTabsProps } from "./CannedCommentTabs";

function baseProps(overrides: Partial<CannedCommentTabsProps> = {}): CannedCommentTabsProps {
    return {
        visibleTabs: [
            { id: "information", label: "Information" },
            { id: "limitations", label: "Limitations" },
            { id: "defects", label: "Defects" },
        ],
        activeTab: "information",
        onChangeTab: () => {},
        rawTabEntries: [
            { id: "i1", title: "Roof covering serviceable", comment: "No visible defects at the covering.", default: true },
            { id: "i2", title: "Flashing loose", comment: "Flashing pulling away at the chimney.", default: false },
        ],
        currentTabEntries: [
            { id: "i1", title: "Roof covering serviceable", comment: "No visible defects at the covering.", default: true },
            { id: "i2", title: "Flashing loose", comment: "Flashing pulling away at the chimney.", default: false },
        ],
        includedSet: new Set(["i1"]),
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

describe("CannedCommentTabs — one consistent search (#495)", () => {
    it("shows the search box on the Information tab, not just Defects", () => {
        render(<CannedCommentTabs {...baseProps()} />);
        expect(screen.getByRole("searchbox", { name: "Search comments" })).toBeTruthy();
    });

    it("shows the defects placeholder on the Defects tab", () => {
        render(<CannedCommentTabs {...baseProps({ activeTab: "defects" })} />);
        expect(screen.getByRole("searchbox", { name: "Search defects" })).toBeTruthy();
    });

    it("typing in the box reports the query", () => {
        const onDefectQueryChange = vi.fn();
        render(<CannedCommentTabs {...baseProps({ onDefectQueryChange })} />);
        fireEvent.change(screen.getByRole("searchbox"), { target: { value: "flashing" } });
        expect(onDefectQueryChange).toHaveBeenCalledWith("flashing");
    });

    it("a library hit inserts at once instead of seeding the form", () => {
        const onInsertFromLibrary = vi.fn();
        render(<CannedCommentTabs {...baseProps({
            activeTab: "defects",
            onAddCustomDefect: () => {},
            onInsertFromLibrary,
            libraryMatches: [{ id: "lib-1", text: "Flashing is loose at the chimney. Recommend repair.", severity: "significant", section: "Roof" }],
        })} />);
        fireEvent.click(screen.getByRole("button", { name: /Flashing is loose at the chimney/ }));
        expect(onInsertFromLibrary).toHaveBeenCalledTimes(1);
        expect(onInsertFromLibrary).toHaveBeenCalledWith(
            expect.objectContaining({ id: "lib-1", severity: "significant" }),
        );
    });

    it("hides the library hits when the add path is not wired", () => {
        render(<CannedCommentTabs {...baseProps({
            activeTab: "defects",
            onAddCustomDefect: undefined,
            libraryMatches: [{ id: "lib-1", text: "Flashing is loose.", severity: "significant" }],
        })} />);
        expect(screen.queryByText("From your library")).toBeNull();
    });
});
