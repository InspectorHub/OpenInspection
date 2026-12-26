import { describe, it, expect } from "vitest";
import { isRecommendedTemplate, operatorStateFromRegion, orderTemplatesForPicker, recommendedTemplateId } from "./template-order";

/**
 * What this pins down is the FIRST row of the template picker, because that row
 * is the one Enter selects.
 *
 * The list arrives from `GET /api/inspections/templates` in `created_at DESC`
 * order — newest first, which is nobody's preference about templates. A
 * workspace that installed a state's statutory form most recently therefore led
 * with that form, and an inspector who does not practise in that state was
 * offered it first.
 */

/** Newest-first, exactly as the API hands it over: the statutory form leads. */
const AS_THE_API_ORDERS_THEM = [
    { id: "trec", name: "Texas TREC REI 7-6", jurisdiction: "TX" },
    { id: "radon", name: "Radon Measurement Report", jurisdiction: null },
    { id: "4point", name: "Florida Four-Point", jurisdiction: "FL" },
    { id: "standard", name: "Standard Residential Inspection", jurisdiction: null },
];

const ids = (rows: Array<{ id: string }>) => rows.map((r) => r.id);

describe("operatorStateFromRegion", () => {
    it("reads the state out of a US-{ST} region", () => {
        expect(operatorStateFromRegion("US-TX")).toBe("TX");
        expect(operatorStateFromRegion("us-tx")).toBe("TX");
    });

    it("answers null for a country-only region, because a country is not a state", () => {
        expect(operatorStateFromRegion("US")).toBeNull();
    });

    it("answers null when the workspace has said nothing", () => {
        expect(operatorStateFromRegion(null)).toBeNull();
        expect(operatorStateFromRegion(undefined)).toBeNull();
        expect(operatorStateFromRegion("   ")).toBeNull();
    });
});

describe("orderTemplatesForPicker", () => {
    it("leads with the recommended standard template when the workspace's state is unknown", () => {
        const ordered = orderTemplatesForPicker(AS_THE_API_ORDERS_THEM, null);
        // Enter takes row 0: it is the standard template, never whichever
        // seed template happened to surface first (the radon form here).
        expect(ids(ordered)[0]).toBe("standard");
        expect(ids(ordered)).toEqual(["standard", "radon", "4point", "trec"]);
    });

    it("leads with the statutory form of the state the workspace works in", () => {
        expect(ids(orderTemplatesForPicker(AS_THE_API_ORDERS_THEM, "US-TX")))
            .toEqual(["trec", "standard", "radon", "4point"]);
        expect(ids(orderTemplatesForPicker(AS_THE_API_ORDERS_THEM, "US-FL")))
            .toEqual(["4point", "standard", "radon", "trec"]);
    });

    it("sinks another state's form below the general ones", () => {
        const ordered = ids(orderTemplatesForPicker(AS_THE_API_ORDERS_THEM, "US-OH"));
        expect(ordered[0]).toBe("standard");
        expect(ordered.indexOf("standard")).toBeLessThan(ordered.indexOf("trec"));
    });

    it("matches a jurisdiction written with its country prefix", () => {
        const rows = [{ id: "g", name: "General", jurisdiction: null }, { id: "tx", name: "TX form", jurisdiction: "US-TX" }];
        expect(ids(orderTemplatesForPicker(rows, "US-TX"))).toEqual(["tx", "g"]);
    });

    it("never offers a retired template first, even the matching one", () => {
        const rows = [
            { id: "trec-old", name: "Texas TREC REI 7-5", jurisdiction: "TX", retiredAt: 1_700_000_000_000 },
            { id: "trec", name: "Texas TREC REI 7-6", jurisdiction: "TX" },
            { id: "standard", name: "Standard Residential Inspection", jurisdiction: null },
        ];
        expect(ids(orderTemplatesForPicker(rows, "US-TX"))).toEqual(["trec", "standard", "trec-old"]);
        expect(ids(orderTemplatesForPicker(rows, null))).toEqual(["standard", "trec", "trec-old"]);
    });

    it("orders inside a group deterministically: newest first, name then id breaking same-millisecond ties", () => {
        const rows = [
            { id: "c", name: "C", jurisdiction: null, createdAt: 1000 },
            { id: "b", name: "B", jurisdiction: null, createdAt: 1000 },
            { id: "a", name: "A", jurisdiction: null, createdAt: 2000 },
            { id: "b2", name: "B", jurisdiction: null, createdAt: 1000 },
        ];
        // Same input in a different arrival order, same answer: seed installs
        // share a millisecond and must not shuffle between loads.
        expect(ids(orderTemplatesForPicker(rows, "US-TX"))).toEqual(["a", "b", "b2", "c"]);
        expect(ids(orderTemplatesForPicker([...rows].reverse(), "US-TX"))).toEqual(["a", "b", "b2", "c"]);
    });

    it("marks only the standard template as recommended, and never a retired one", () => {
        expect(isRecommendedTemplate({ name: "Standard Residential Inspection" })).toBe(true);
        expect(isRecommendedTemplate({ name: "Radon Measurement Report" })).toBe(false);
        expect(isRecommendedTemplate({ name: "Standard Residential Inspection", retiredAt: 1 })).toBe(false);
    });

    it("gives the recommendation to the earliest Standard, not a newer namesake", () => {
        const rows = [
            { id: "namesake", name: "Standard Residential Inspection", jurisdiction: null, createdAt: 9000 },
            { id: "shipped", name: "Standard Residential Inspection", jurisdiction: null, createdAt: 1000 },
            { id: "radon", name: "Radon Measurement Report", jurisdiction: null, createdAt: 5000 },
        ];
        expect(recommendedTemplateId(rows)).toBe("shipped");
        expect(ids(orderTemplatesForPicker(rows, null))).toEqual(["shipped", "namesake", "radon"]);
    });

    it("never badges a namesake written to one state's rules", () => {
        // The earliest Standard here is a Texas form. Badging it Recommended
        // would offer a state form to every workspace, and the picker would
        // lead with the general namesake while the badge sat on the other
        // row — badge and first slot must name the same template.
        const rows = [
            { id: "tx-namesake", name: "Standard Residential Inspection", jurisdiction: "TX", createdAt: 1000 },
            { id: "general", name: "Standard Residential Inspection", jurisdiction: null, createdAt: 9000 },
            { id: "radon", name: "Radon Measurement Report", jurisdiction: null, createdAt: 5000 },
        ];
        expect(isRecommendedTemplate(rows[0]!)).toBe(false);
        expect(recommendedTemplateId(rows)).toBe("general");
        expect(ids(orderTemplatesForPicker(rows, null))).toEqual(["general", "radon", "tx-namesake"]);
        // In Texas the state form still leads on jurisdiction — but the
        // badge stays on the general template it recommends everywhere.
        expect(ids(orderTemplatesForPicker(rows, "US-TX"))).toEqual(["tx-namesake", "general", "radon"]);
        expect(recommendedTemplateId(rows)).toBe("general");
    });

    it("treats a missing createdAt as unknown age in both orderings, never as epoch 0", () => {
        // Recommendation: an undated namesake must not take the badge from a
        // dated one (epoch 0 would make it the "earliest"), and takes it
        // only when no dated candidate exists, id breaking the tie.
        const namesakes = [
            { id: "undated", name: "Standard Residential Inspection", jurisdiction: null },
            { id: "dated", name: "Standard Residential Inspection", jurisdiction: null, createdAt: 9000 },
        ];
        expect(recommendedTemplateId(namesakes)).toBe("dated");
        expect(recommendedTemplateId([
            { id: "b-undated", name: "Standard Residential Inspection", jurisdiction: null, createdAt: null },
            { id: "a-undated", name: "Standard Residential Inspection", jurisdiction: null },
        ])).toBe("a-undated");
        // Picker: newest first, and the undated row goes last in its group
        // rather than wherever epoch 0 or NaN would have left it.
        const rows = [
            { id: "undated", name: "Aardvark Form", jurisdiction: null },
            { id: "old", name: "Old Form", jurisdiction: null, createdAt: 1000 },
            { id: "new", name: "New Form", jurisdiction: null, createdAt: 9000 },
            { id: "garbage", name: "Garbage Date Form", jurisdiction: null, createdAt: "not a date" },
        ];
        expect(ids(orderTemplatesForPicker(rows, null))).toEqual(["new", "old", "undated", "garbage"]);
        expect(ids(orderTemplatesForPicker([...rows].reverse(), null))).toEqual(["new", "old", "undated", "garbage"]);
    });

    it("reads an ISO-string createdAt the same way in both orderings", () => {
        // The templates page carries ISO strings where the picker carries
        // epoch ms; the earliest Standard must be the same row either way.
        const rows = [
            { id: "namesake", name: "Standard Residential Inspection", jurisdiction: null, createdAt: "2026-06-01T00:00:00.000Z" },
            { id: "shipped", name: "Standard Residential Inspection", jurisdiction: null, createdAt: "2025-06-01T00:00:00.000Z" },
            { id: "radon", name: "Radon Measurement Report", jurisdiction: null, createdAt: "2026-01-01T00:00:00.000Z" },
        ];
        expect(recommendedTemplateId(rows)).toBe("shipped");
        expect(ids(orderTemplatesForPicker(rows, null))).toEqual(["shipped", "namesake", "radon"]);
    });

    it("does not mutate the array it was given", () => {
        const rows = [...AS_THE_API_ORDERS_THEM];
        orderTemplatesForPicker(rows, "US-TX");
        expect(ids(rows)).toEqual(["trec", "radon", "4point", "standard"]);
    });

    it("treats a template with no jurisdiction field at all as general", () => {
        const rows = [{ id: "tx", name: "TX", jurisdiction: "TX" }, { id: "plain", name: "Plain" }];
        expect(ids(orderTemplatesForPicker(rows, null))).toEqual(["plain", "tx"]);
    });
});
