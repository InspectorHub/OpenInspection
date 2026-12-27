import { describe, expect, it } from "vitest";
import { formatDate } from "./format";

describe("formatDate", () => {
  it("keeps a bare calendar date on its own day in every zone", () => {
    // A civil date has no zone: rendering it in a zone west of UTC must not
    // move it to the previous day (the editor header showed May 28 for a
    // May 29 inspection in New York).
    expect(formatDate("2026-05-29", { locale: "en-US", timeZone: "America/New_York" })).toBe("May 29, 2026");
    expect(formatDate("2026-05-29", { locale: "en-US", timeZone: "Pacific/Auckland" })).toBe("May 29, 2026");
    expect(formatDate("2026-05-29", { locale: "en-US" })).toBe("May 29, 2026");
  });

  it("CONTROL - an instant still renders in the caller's zone", () => {
    expect(formatDate("2026-05-29T02:00:00.000Z", { locale: "en-US", timeZone: "America/New_York" })).toBe("May 28, 2026");
    expect(formatDate("2026-05-29T02:00:00.000Z", { locale: "en-US", timeZone: "UTC" })).toBe("May 29, 2026");
  });
});
