/**
 * #496 — the hub builds the editor deep link the gate modal's Jump buttons
 * navigate to. Pins the href shape the editor route parses back.
 */
import { describe, it, expect } from "vitest";
import { editorJumpHref } from "./editor-jump-href";

describe("editorJumpHref", () => {
    it("carries section, item, defect and field", () => {
        expect(
            editorJumpHref("insp-1", { sectionId: "sec-1", itemId: "item-9", defectId: "canned-3", field: "trade" }),
        ).toBe("/inspections/insp-1/edit?section=sec-1&item=item-9&defect=canned-3&field=trade");
    });

    it("omits defect and field for a bare section/item jump", () => {
        expect(editorJumpHref("insp-1", { sectionId: "sec-1", itemId: "item-9" })).toBe(
            "/inspections/insp-1/edit?section=sec-1&item=item-9",
        );
    });

    it("round-trips through parseEditorJump", async () => {
        const { parseEditorJump } = await import("@core/field-ui/editor/editor-jump");
        const href = editorJumpHref("insp-1", { sectionId: "sec-1", itemId: "item-9", defectId: "c-1", field: "location" });
        expect(parseEditorJump(new URL(href, "http://x").searchParams)).toEqual({
            sectionId: "sec-1",
            itemId: "item-9",
            defectId: "c-1",
            field: "location",
        });
    });
});
