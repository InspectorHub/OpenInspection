// @vitest-environment happy-dom
/**
 * #514 — a saved custom defect shows an Edit button that opens the form
 * pre-filled (via `onEditCustomDefect`); the click must not flip the row's
 * included checkbox, because the row is a <label>. When the form is open
 * for an edit its submit reads "Save changes", not "Add defect".
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { CannedCommentTabs, type CannedCommentTabsProps } from "./CannedCommentTabs";

function baseProps(overrides: Partial<CannedCommentTabsProps> = {}): CannedCommentTabsProps {
    return {
        visibleTabs: [{ id: "defects", label: "Defects" }],
        activeTab: "defects",
        onChangeTab: () => {},
        rawTabEntries: [],
        currentTabEntries: [],
        includedSet: new Set(),
        defectQuery: "",
        onDefectQueryChange: () => {},
        resultAttributes: undefined,
        defectPhotoChip: () => null,
        cannedDefectPhotoCount: () => 0,
        libraryMatches: [],
        onInsertFromLibrary: () => {},
        customDefects: [
            { id: "cd-1", title: "Water stain", comment: "Stain on sheathing.", included: true, category: "recommendation", trade: "licensed-roofer" },
        ],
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

describe("CannedCommentTabs — edit a saved custom defect (#514)", () => {
    it("shows an Edit button per saved custom defect and calls onEditCustomDefect with it", () => {
        const onEditCustomDefect = vi.fn();
        render(<CannedCommentTabs {...baseProps({ onEditCustomDefect })} />);
        fireEvent.click(screen.getByRole("button", { name: "Edit custom defect Water stain" }));
        expect(onEditCustomDefect).toHaveBeenCalledTimes(1);
        expect(onEditCustomDefect).toHaveBeenCalledWith(
            expect.objectContaining({ id: "cd-1", title: "Water stain" }),
        );
    });

    it("clicking Edit does not flip the included checkbox", () => {
        const onToggleCustomDefect = vi.fn();
        render(<CannedCommentTabs {...baseProps({ onEditCustomDefect: () => {}, onToggleCustomDefect })} />);
        fireEvent.click(screen.getByRole("button", { name: "Edit custom defect Water stain" }));
        expect(onToggleCustomDefect).not.toHaveBeenCalled();
    });

    it("shows no Edit button when the update path is not wired", () => {
        render(<CannedCommentTabs {...baseProps()} />);
        expect(screen.queryByRole("button", { name: /Edit custom defect/ })).toBeNull();
    });

    it("labels the open form's submit 'Save changes' while editing", () => {
        render(<CannedCommentTabs {...baseProps({
            customFormOpen: true,
            onAddCustomDefect: () => {},
            editingCustomDefectId: "cd-1",
            customTitle: "Water stain",
        })} />);
        expect(screen.getByRole("button", { name: "Save changes" })).toBeTruthy();
        expect(screen.queryByRole("button", { name: "Add defect" })).toBeNull();
    });
});
