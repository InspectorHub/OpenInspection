/**
 * Interface-level tests for the published surface: everything here imports
 * from the package index, not the module that defines it, so a dropped or
 * renamed export fails here even when no app adapter exercises it.
 */
import { describe, it, expect } from "vitest";
import {
  addDays,
  calendarItemHref,
  civilDateOf,
  civilToInstantISO,
  defaultCalendarScope,
  formatPriceCents,
  isSameDay,
  remainingCents,
  startOfWeek,
  todayInZone,
} from "./index";

describe("hub-ui published interface (pure helpers)", () => {
  it("calendar helpers agree on civil dates", () => {
    expect(civilDateOf(2027, 0, 2)).toBe("2027-01-02");
    const saturday = new Date(2027, 0, 2, 12);
    expect(startOfWeek(saturday).getDay()).toBe(0);
    expect(isSameDay(addDays(saturday, 1), new Date(2027, 0, 3, 1))).toBe(true);
    expect(defaultCalendarScope(true)).toBe("team");
    expect(defaultCalendarScope(false)).toBe("my");
  });

  it("calendarItemHref returns null for an item with nowhere to go", () => {
    const base = { id: "holiday:2027-01-01", title: "Holiday", start: "", end: "", civilDate: "2027-01-01" };
    expect(calendarItemHref({ ...base, source: "company_holiday", extendedProps: { kind: "company_holiday" } })).toBeNull();
    expect(calendarItemHref({ ...base, id: "insp1", source: "inspection", extendedProps: { kind: "inspection" } }))
      .toBe("/inspections/insp1");
  });

  it("civil time conversion round-trips a zone offset", () => {
    expect(civilToInstantISO("2027-01-02", "12:00", "UTC")).toBe("2027-01-02T12:00:00.000Z");
    expect(civilToInstantISO("", "12:00", "UTC")).toBe("");
    expect(todayInZone("UTC", new Date("2027-01-02T23:30:00Z"))).toBe("2027-01-02");
  });

  it("money helpers format cents, never raw integers", () => {
    expect(formatPriceCents(12345)).toBe("$123.45");
    expect(formatPriceCents(null)).toBe("$0.00");
    expect(remainingCents({ amountCents: 1000, amountPaidCents: 250 })).toBe(750);
  });
});
