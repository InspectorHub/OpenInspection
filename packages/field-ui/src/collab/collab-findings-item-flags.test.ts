// @vitest-environment node
/**
 * Rating-model scheme v11.6, §3/§4 — the three per-item ignore flags.
 *
 * The flags live on the item's Y.Map entry (via `applyItemPatch`), so they
 * travel with the inspection draft — offline sync included — and are never
 * local UI state. An ignore voids when the comments it was about change:
 * toggling a defect comment off clears the Defect-prompt ignore (the prompt
 * comes back when the item is again rated defect with no comment), and
 * toggling a defect comment either way clears the [Check category] ignore.
 * Toggling an information/limitations comment touches neither flag.
 */
import { describe, it, expect, vi } from "vitest";
import * as Y from "yjs";
import { buildCollabFindingsApi } from "./collab-findings-api";
import { readResultMap } from "./results-binding";
import { loadResultsProjection } from "../shared/results-doc-projection";

function api(doc: Y.Doc, activeUnitId: string | null = null) {
    return buildCollabFindingsApi(doc, {
        getResult: () => ({}),
        sectionIdForItem: () => "roof",
        setResults: () => {},
        setDirty: vi.fn(),
        setSaveStatus: () => {},
        activeUnitId,
    });
}

function flags(doc: Y.Doc) {
    return readResultMap(doc)["_default:roof:item1"] as Record<string, unknown> | undefined;
}

describe("collab findings API — summary-check ignore flags", () => {
    it("setItemFlag writes each flag onto the finding", () => {
        const doc = new Y.Doc();
        const f = api(doc);
        f.setItemFlag("roof", "item1", "defectPromptDismissed", true);
        f.setItemFlag("roof", "item1", "monitorPauseDismissed", true);
        f.setItemFlag("roof", "item1", "categoryCheckDismissed", true);
        expect(flags(doc)).toMatchObject({
            defectPromptDismissed: true,
            monitorPauseDismissed: true,
            categoryCheckDismissed: true,
        });
    });

    it("setItemFlag can clear a flag again (explicit re-open)", () => {
        const doc = new Y.Doc();
        const f = api(doc);
        f.setItemFlag("roof", "item1", "defectPromptDismissed", true);
        f.setItemFlag("roof", "item1", "defectPromptDismissed", false);
        // The projection only surfaces `true`; a cleared flag is absent.
        expect(flags(doc)?.defectPromptDismissed).toBeUndefined();
    });

    it("toggling a defect comment off voids the Defect-prompt and category ignores", () => {
        const doc = new Y.Doc();
        const f = api(doc);
        f.setItemFlag("roof", "item1", "defectPromptDismissed", true);
        f.setItemFlag("roof", "item1", "categoryCheckDismissed", true);
        f.toggleCannedComment("roof", "item1", "defects", "d1", false);
        expect(flags(doc)?.defectPromptDismissed).toBeUndefined();
        expect(flags(doc)?.categoryCheckDismissed).toBeUndefined();
    });

    it("toggling a defect comment on voids the category ignore but not the Defect-prompt ignore", () => {
        const doc = new Y.Doc();
        const f = api(doc);
        f.setItemFlag("roof", "item1", "defectPromptDismissed", true);
        f.setItemFlag("roof", "item1", "categoryCheckDismissed", true);
        f.toggleCannedComment("roof", "item1", "defects", "d1", true);
        expect(flags(doc)?.defectPromptDismissed).toBe(true);
        expect(flags(doc)?.categoryCheckDismissed).toBeUndefined();
    });

    it("toggling an information comment touches neither flag", () => {
        const doc = new Y.Doc();
        const f = api(doc);
        f.setItemFlag("roof", "item1", "defectPromptDismissed", true);
        f.setItemFlag("roof", "item1", "categoryCheckDismissed", true);
        f.toggleCannedComment("roof", "item1", "information", "i1", false);
        expect(flags(doc)).toMatchObject({
            defectPromptDismissed: true,
            categoryCheckDismissed: true,
        });
    });

    it("toggling a custom defect off voids the Defect-prompt ignore", () => {
        const doc = new Y.Doc();
        const f = api(doc);
        f.setItemFlag("roof", "item1", "defectPromptDismissed", true);
        f.toggleCustomDefect("roof", "item1", "c1", false);
        expect(flags(doc)?.defectPromptDismissed).toBeUndefined();
    });

    it("adding a custom defect voids the category ignore", () => {
        const doc = new Y.Doc();
        const f = api(doc);
        f.setItemFlag("roof", "item1", "categoryCheckDismissed", true);
        f.addCustomDefect("roof", "item1", {
            id: "c1", title: "Flashing torn", comment: "", included: true, category: "safety",
        });
        expect(flags(doc)?.categoryCheckDismissed).toBeUndefined();
    });

    it("a hydrated true flag survives the load → project round-trip", () => {
        const doc = new Y.Doc();
        loadResultsProjection(doc, {
            "_default:roof:item1": { rating: "Defect", defectPromptDismissed: true, monitorPauseDismissed: true },
        });
        expect(flags(doc)).toMatchObject({
            rating: "Defect",
            defectPromptDismissed: true,
            monitorPauseDismissed: true,
        });
    });
});
