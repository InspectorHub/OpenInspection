// @vitest-environment node
/**
 * #514 — a saved custom defect can be edited in place instead of deleted
 * and re-typed. An edit is an upsert by the same id: the edited fields are
 * overwritten, the photos and the included flag survive, and the other
 * defects on the item are untouched. Clearing the comment or the trade
 * writes the empty value ('' / null) — an omitted key would leave the old
 * value in place, which is how the add path behaves.
 */
import { describe, it, expect, vi } from "vitest";
import * as Y from "yjs";
import { buildCollabFindingsApi } from "./collab-findings-api";
import { readResultMap } from "./results-binding";
import type { CustomCommentEntry } from "../shared/findings-shared";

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

function defects(doc: Y.Doc) {
    const entry = readResultMap(doc)["_default:roof:item1"] as Record<string, unknown> | undefined;
    return (entry?.customComments as { defects?: Array<Record<string, unknown>> } | undefined)?.defects ?? [];
}

const FIRST: CustomCommentEntry = {
    id: "cd-1",
    title: "Water stain",
    comment: "Stain on sheathing.",
    included: true,
    category: "recommendation",
    trade: "licensed-roofer",
    photos: [{ key: "photo-1" }],
};

const SECOND = {
    id: "cd-2",
    title: "Loose flashing",
    comment: "Flashing loose at chimney.",
    included: false,
    category: "safety",
};

describe("collab findings API — updateCustomDefect (#514)", () => {
    it("overwrites the edited fields and keeps the photos", () => {
        const doc = new Y.Doc();
        const f = api(doc);
        f.addCustomDefect("roof", "item1", FIRST);
        f.updateCustomDefect("roof", "item1", {
            id: "cd-1",
            title: "Water stain at sheathing",
            comment: "Large stain, active leak suspected.",
            included: true,
            category: "safety",
            trade: "licensed-roofer",
        });
        const rows = defects(doc);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
            id: "cd-1",
            title: "Water stain at sheathing",
            comment: "Large stain, active leak suspected.",
            category: "safety",
            trade: "licensed-roofer",
        });
        expect(rows[0]?.photos).toEqual([{ key: "photo-1" }]);
    });

    it("does not re-include an excluded defect, and leaves the others alone", () => {
        const doc = new Y.Doc();
        const f = api(doc);
        f.addCustomDefect("roof", "item1", FIRST);
        f.addCustomDefect("roof", "item1", SECOND);
        f.updateCustomDefect("roof", "item1", {
            id: "cd-2",
            title: "Loose flashing at chimney",
            comment: "Flashing loose at chimney.",
            included: false,
            category: "safety",
        });
        const rows = defects(doc);
        expect(rows).toHaveLength(2);
        expect(rows[1]).toMatchObject({ id: "cd-2", title: "Loose flashing at chimney", included: false });
        expect(rows[0]).toMatchObject({ id: "cd-1", title: "Water stain" });
    });

    it("clearing the comment and the trade writes the empty values, not the old ones", () => {
        const doc = new Y.Doc();
        const f = api(doc);
        f.addCustomDefect("roof", "item1", FIRST);
        f.updateCustomDefect("roof", "item1", {
            id: "cd-1",
            title: "Water stain",
            comment: "",
            included: true,
            category: "recommendation",
            trade: null,
        });
        expect(defects(doc)[0]).toMatchObject({ id: "cd-1", comment: "", trade: null });
    });

    it("editing a defect clears a stale category-check ignore, like an add does", () => {
        const doc = new Y.Doc();
        const f = api(doc);
        f.addCustomDefect("roof", "item1", FIRST);
        f.setItemFlag("roof", "item1", "categoryCheckDismissed", true);
        f.updateCustomDefect("roof", "item1", { ...FIRST, category: "safety" });
        const entry = readResultMap(doc)["_default:roof:item1"] as Record<string, unknown> | undefined;
        expect(entry?.categoryCheckDismissed).toBeUndefined();
    });
});
