// @vitest-environment happy-dom
/**
 * #495 — the canned search filters every tab, not just Defects; and a
 * library hit inserts as a saved custom defect at once (significant →
 * Safety, anything else → Recommendation), instead of seeding the form.
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ItemEditorCannedTabs, type ItemEditorCannedTabsProps } from "./ItemEditorCannedTabs";

function baseProps(overrides: Partial<ItemEditorCannedTabsProps> = {}): ItemEditorCannedTabsProps {
    return {
        hasTabs: true,
        tabs: {
            information: [
                { id: "i1", title: "Roof covering serviceable", comment: "No visible defects at the covering.", default: true },
                { id: "i2", title: "Flashing loose", comment: "Flashing pulling away at the chimney.", default: false },
            ],
            limitations: [],
            defects: [],
        },
        getIncludedSet: () => new Set(["i1"]),
        activeTab: "information",
        onChangeTab: () => {},
        defectQuery: "",
        onDefectQueryChange: () => {},
        resultAttributes: undefined,
        onToggleCanned: () => {},
        defectStates: new Map(),
        locationSuggestions: [],
        onDefectFields: () => {},
        missingFields: new Map(),
        requiredDefectFields: { location: false, trade: false },
        defectPhotoChip: () => null,
        cannedDefectPhotoCount: () => 0,
        categoryColor: new Map(),
        libraryMatches: [],
        customDefects: [],
        onToggleCustomDefect: () => {},
        onEditCustomDefect: undefined,
        editingCustomDefectId: null,
        setEditingCustomDefectId: () => {},
        onAddCustomDefect: undefined,
        customFormOpen: false,
        customTitle: "",
        customComment: "",
        customCategory: "recommendation",
        customTrade: "",
        customCategories: [],
        saveToLibrary: false,
        showSaveToLibrary: false,
        onCustomTitleChange: () => {},
        onCustomCommentChange: () => {},
        onCustomCategoryChange: () => {},
        onCustomTradeChange: () => {},
        onSaveToLibraryChange: () => {},
        setCustomFormOpen: () => {},
        onSubmitCustomDefect: () => {},
        attachedRepairItems: [],
        onAttachRepairItem: undefined,
        onDetachRepairItem: undefined,
        itemId: "item-1",
        ...overrides,
    } as ItemEditorCannedTabsProps;
}

describe("ItemEditorCannedTabs — one consistent search (#495)", () => {
    it("filters the Information tab by the query, not just Defects", () => {
        render(<ItemEditorCannedTabs {...baseProps({ defectQuery: "flashing" })} />);
        expect(screen.queryByText("Roof covering serviceable")).toBeNull();
        expect(screen.getByText("Flashing loose")).toBeTruthy();
    });

    it("shows all entries of the tab with an empty query", () => {
        render(<ItemEditorCannedTabs {...baseProps()} />);
        expect(screen.getByText("Roof covering serviceable")).toBeTruthy();
        expect(screen.getByText("Flashing loose")).toBeTruthy();
    });

    it("inserts a significant library hit as a Safety custom defect at once", () => {
        const onAddCustomDefect = vi.fn();
        render(<ItemEditorCannedTabs {...baseProps({
            activeTab: "defects",
            tabs: { information: [], limitations: [], defects: [] },
            onAddCustomDefect,
            libraryMatches: [{ id: "lib-1", text: "Flashing is loose at the chimney. Recommend repair.", severity: "significant", section: "Roof" }],
        })} />);
        fireEvent.click(screen.getByRole("button", { name: /Flashing is loose at the chimney/ }));
        expect(onAddCustomDefect).toHaveBeenCalledTimes(1);
        expect(onAddCustomDefect).toHaveBeenCalledWith({
            title: "Flashing is loose at the chimney.",
            comment: "Flashing is loose at the chimney. Recommend repair.",
            category: "safety",
            trade: null,
        });
    });

    it("inserts a non-significant library hit as a Recommendation", () => {
        const onAddCustomDefect = vi.fn();
        render(<ItemEditorCannedTabs {...baseProps({
            activeTab: "defects",
            tabs: { information: [], limitations: [], defects: [] },
            onAddCustomDefect,
            libraryMatches: [{ id: "lib-2", text: "Downspout discharges against the foundation.", severity: "marginal", section: "Exterior" }],
        })} />);
        fireEvent.click(screen.getByRole("button", { name: /Downspout discharges/ }));
        expect(onAddCustomDefect).toHaveBeenCalledWith(expect.objectContaining({ category: "recommendation" }));
    });
});
