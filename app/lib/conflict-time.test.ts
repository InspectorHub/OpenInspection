import { describe, it, expect } from "vitest";
import { conflictTimeRange } from "./conflict-time";

describe("conflictTimeRange (#511)", () => {
    const opts = { locale: "en-US", timeZone: "UTC" };

    it("formats the stored instant range in the given zone", () => {
        expect(conflictTimeRange(
            { startMs: Date.parse("2026-06-08T14:00:00Z"), endMs: Date.parse("2026-06-08T17:00:00Z"), date: "2026-06-08T14:00:00Z" },
            opts,
        )).toBe("2:00 PM – 5:00 PM");
    });

    it("shows the start alone when the row has no end", () => {
        expect(conflictTimeRange(
            { startMs: Date.parse("2026-06-08T09:00:00Z"), endMs: null, date: "2026-06-08T09:00:00Z" },
            opts,
        )).toBe("9:00 AM");
    });

    it("falls back to the time on the stored date when the row has no instant", () => {
        expect(conflictTimeRange(
            { startMs: null, endMs: null, date: "2026-06-08T09:00:00Z" },
            opts,
        )).toBe("9:00 AM");
    });

    it("returns null when neither the instant nor the date carries a time", () => {
        expect(conflictTimeRange({ startMs: null, endMs: null, date: "not-a-date" }, opts)).toBeNull();
        expect(conflictTimeRange({ startMs: null, endMs: null, date: "2026-06-08" }, opts)).toBeNull();
    });

    it("reads the range in the viewer's zone, not UTC", () => {
        expect(conflictTimeRange(
            { startMs: Date.parse("2026-06-08T14:00:00Z"), endMs: Date.parse("2026-06-08T17:00:00Z"), date: "2026-06-08T14:00:00Z" },
            { locale: "en-US", timeZone: "America/New_York" },
        )).toBe("10:00 AM – 1:00 PM");
    });
});
