// @vitest-environment happy-dom
/**
 * #515 — a held-back row shows the inspection's name (property address +
 * client) when the caller resolved it, with the opaque id underneath; a row
 * with no name reads exactly as before, as the id alone.
 */
import { describe, it, expect } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { HeldBackList } from "~/components/offline-package/HeldBackList";

const rows = [
    { id: "insp-1", reason: "not_found" as const, status: 404, code: "NOT_FOUND" },
    { id: "insp-2", reason: "gave_up" as const },
];

describe("HeldBackList — names instead of UUIDs (#515)", () => {
    it("shows the resolved name as the row title and keeps the id underneath", () => {
        render(<HeldBackList rows={rows} names={new Map([["insp-1", "123 Main St — Jane Doe"]])} getOriginal={() => null} />);
        const row = screen.getAllByTestId("held-back-row")[0]!;
        expect(within(row).getByText("123 Main St — Jane Doe")).toBeTruthy();
        // The id stays, as the secondary line support needs.
        expect(within(row).getByText("Inspection insp-1")).toBeTruthy();
    });

    it("POSITIVE CONTROL — a row with no name reads as its id alone", () => {
        render(<HeldBackList rows={rows} names={new Map([["insp-1", "123 Main St — Jane Doe"]])} getOriginal={() => null} />);
        const row = screen.getAllByTestId("held-back-row")[1]!;
        expect(within(row).getByText("Inspection insp-2")).toBeTruthy();
        expect(within(row).queryByText(/Main St/)).toBeNull();
    });

    it("shows ids alone when no names were resolved at all", () => {
        render(<HeldBackList rows={rows} getOriginal={() => null} />);
        expect(screen.getByText("Inspection insp-1")).toBeTruthy();
        expect(screen.getByText("Inspection insp-2")).toBeTruthy();
    });
});
