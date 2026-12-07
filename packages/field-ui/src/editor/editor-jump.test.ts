// @vitest-environment happy-dom
/**
 * #496 — the hub's publish-gate Jump carries the defect's coordinates
 * through the editor route's search params; the editor opens at that
 * section/item. These pin the parse/build contract both sides share.
 */
import { describe, it, expect } from "vitest";
import { parseEditorJump, focusJumpDefect } from "./editor-jump";

describe("parseEditorJump", () => {
    it("reads section, item, defect and field", () => {
        const jump = parseEditorJump(new URLSearchParams("section=sec-1&item=item-9&defect=canned-3&field=trade"));
        expect(jump).toEqual({ sectionId: "sec-1", itemId: "item-9", defectId: "canned-3", field: "trade" });
    });

    it("reads a bare section/item jump with no defect", () => {
        expect(parseEditorJump(new URLSearchParams("section=sec-1&item=item-9"))).toEqual({
            sectionId: "sec-1",
            itemId: "item-9",
        });
    });

    it("drops an unknown field value instead of trusting it", () => {
        expect(parseEditorJump(new URLSearchParams("section=s&item=i&field=banana"))).toEqual({
            sectionId: "s",
            itemId: "i",
        });
    });

    // NEGATIVE CONTROLS: a jump naming nothing navigable must not select
    // anything — otherwise a stray ?section= link would yank the editor
    // to its first section on arrival.
    it("returns null without a section", () => {
        expect(parseEditorJump(new URLSearchParams("item=i"))).toBeNull();
    });

    it("returns null without an item", () => {
        expect(parseEditorJump(new URLSearchParams("section=s"))).toBeNull();
    });

    it("returns null for an empty query", () => {
        expect(parseEditorJump(new URLSearchParams(""))).toBeNull();
    });
});

describe("focusJumpDefect", () => {
    it("focuses the location text input of the named defect row", () => {
        document.body.innerHTML =
            '<div data-defect-id="canned-1"><input type="text" id="loc" /><select id="tr"></select></div>';
        focusJumpDefect("canned-1", "location");
        expect(document.activeElement?.id).toBe("loc");
    });

    it("focuses the trade select of the named defect row", () => {
        document.body.innerHTML =
            '<div data-defect-id="canned-1"><input type="text" id="loc" /><select id="tr"></select></div>';
        focusJumpDefect("canned-1", "trade");
        expect(document.activeElement?.id).toBe("tr");
    });

    it("no-ops when the row is not on screen", () => {
        document.body.innerHTML = "";
        expect(() => focusJumpDefect("missing", "location")).not.toThrow();
        expect(document.activeElement).toBe(document.body);
    });
});
