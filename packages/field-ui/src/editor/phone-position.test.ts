import { describe, it, expect } from "vitest";
import {
  parsePhonePosition,
  buildPhonePositionSearch,
  samePhonePosition,
  isForwardPhoneStep,
  type PhonePosition,
} from "./phone-position";

describe("parsePhonePosition", () => {
  it("reads section and item", () => {
    expect(parsePhonePosition("?section=s1&item=i2")).toEqual({ sectionId: "s1", itemId: "i2" });
  });

  it("reads a section without an item", () => {
    expect(parsePhonePosition("?section=s1")).toEqual({ sectionId: "s1", itemId: null });
  });

  it("an item without a section names no position", () => {
    expect(parsePhonePosition("?item=i2")).toEqual({ sectionId: null, itemId: null });
  });

  it("empty and blank values read as the inspection level", () => {
    expect(parsePhonePosition("")).toEqual({ sectionId: null, itemId: null });
    expect(parsePhonePosition("?section=&item=")).toEqual({ sectionId: null, itemId: null });
  });
});

describe("buildPhonePositionSearch", () => {
  it("sets section and item, and clears them again", () => {
    expect(buildPhonePositionSearch("", { sectionId: "s1", itemId: "i2" })).toBe("?section=s1&item=i2");
    expect(buildPhonePositionSearch("?section=s1&item=i2", { sectionId: null, itemId: null })).toBe("");
    expect(buildPhonePositionSearch("?section=s1&item=i2", { sectionId: "s1", itemId: null })).toBe("?section=s1");
  });

  it("preserves unrelated params", () => {
    expect(buildPhonePositionSearch("?tab=defects", { sectionId: "s1", itemId: null })).toBe("?tab=defects&section=s1");
    expect(buildPhonePositionSearch("?tab=defects&section=s9", { sectionId: null, itemId: null })).toBe("?tab=defects");
  });
});

describe("samePhonePosition / isForwardPhoneStep", () => {
  const none: PhonePosition = { sectionId: null, itemId: null };
  const section: PhonePosition = { sectionId: "s1", itemId: null };
  const item: PhonePosition = { sectionId: "s1", itemId: "i2" };

  it("compares positions by value", () => {
    expect(samePhonePosition(none, { sectionId: null, itemId: null })).toBe(true);
    expect(samePhonePosition(section, item)).toBe(false);
  });

  it("inspection → section and section → item are forward steps", () => {
    expect(isForwardPhoneStep(none, section)).toBe(true);
    expect(isForwardPhoneStep(section, item)).toBe(true);
  });

  it("back up, sideways and staying put are not forward steps", () => {
    expect(isForwardPhoneStep(item, section)).toBe(false);
    expect(isForwardPhoneStep(item, none)).toBe(false);
    expect(isForwardPhoneStep(section, { sectionId: "s2", itemId: null })).toBe(false);
    expect(isForwardPhoneStep(item, item)).toBe(false);
  });
});
