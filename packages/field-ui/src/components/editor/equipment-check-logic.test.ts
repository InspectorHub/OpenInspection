import { describe, expect, it } from "vitest";
import type { EquipmentRecallResult } from "../../data-source-types";
import {
  buildEquipmentComment,
  chooseEquipmentCategory,
  equipmentCommentPrechecked,
  equipmentDataAgeDays,
  equipmentInputHash,
  equipmentManufactureDateValue,
  equipmentManufactureYearOf,
  equipmentSessionKey,
  recheckedEquipmentSessionEntry,
} from "./equipment-check-logic";

const NOTICE = {
  id: "n1",
  number: "26-101",
  title: "Acme Water Heaters Recalled",
  date: "2026-01-15",
  hazard: "Fire hazard",
  remedy: "Contact Acme for a repair kit",
  url: "https://www.cpsc.gov/Recalls/2026/acme",
  match: "model" as const,
};

describe("chooseEquipmentCategory", () => {
  it("takes the tenant's driving safety-like category by its own id", () => {
    const chosen = chooseEquipmentCategory(
      [
        { id: "cat-rec", name: "recommendation", drivesSummary: false },
        { id: "cat-safe-9", name: "Safety", drivesSummary: true },
      ],
      "recall",
    );
    expect(chosen).toEqual({ id: "cat-safe-9", name: "Safety", drivesSummary: true });
  });

  it("does not take Safety when the tenant switched its summary flag off", () => {
    const chosen = chooseEquipmentCategory(
      [
        { id: "cat-safe-9", name: "safety", drivesSummary: false },
        { id: "cat-rec", name: "recommendation", drivesSummary: false },
      ],
      "recall",
    );
    expect(chosen?.id).toBe("cat-rec");
    expect(chosen?.drivesSummary).toBe(false);
  });

  it("never files a no-recalls comment under Safety", () => {
    const chosen = chooseEquipmentCategory(
      [
        { id: "cat-safe-9", name: "safety", drivesSummary: true },
        { id: "cat-rec", name: "recommendation", drivesSummary: false },
      ],
      "none",
    );
    expect(chosen?.id).toBe("cat-rec");
  });

  it("falls back to the first non-driving tenant category, then to the built-in default", () => {
    expect(
      chooseEquipmentCategory(
        [
          { id: "cat-urgent", name: "Urgent", drivesSummary: true },
          { id: "cat-cosmetic", name: "Cosmetic", drivesSummary: false },
        ],
        "possible",
      )?.id,
    ).toBe("cat-cosmetic");
    expect(chooseEquipmentCategory(undefined, "recall")).toEqual({
      id: "recommendation",
      name: "Recommendation",
      drivesSummary: false,
    });
  });
  it("offers no category for a no-recalls comment when every tenant category drives the summary", () => {
    expect(
      chooseEquipmentCategory(
        [
          { id: "cat-safe-9", name: "safety", drivesSummary: true },
          { id: "cat-urgent", name: "Urgent", drivesSummary: true },
        ],
        "none",
      ),
    ).toBeNull();
    // A Recommendation row that drives the summary is not a refuge either.
    expect(
      chooseEquipmentCategory(
        [{ id: "cat-rec", name: "recommendation", drivesSummary: true }],
        "none",
      ),
    ).toBeNull();
    // A category with no flag drives, mirroring the report side.
    expect(chooseEquipmentCategory([{ id: "cat-x", name: "General" }], "none")).toBeNull();
    // No tenant categories at all keeps the built-in non-driving default.
    expect(chooseEquipmentCategory([], "none")).toEqual({
      id: "recommendation",
      name: "Recommendation",
      drivesSummary: false,
    });
    // A recall still files under a driving category in the same tenant.
    expect(
      chooseEquipmentCategory(
        [{ id: "cat-urgent", name: "Urgent", drivesSummary: true }],
        "recall",
      )?.id,
    ).toBe("cat-urgent");
  });
});

describe("buildEquipmentComment", () => {
  it("quotes the notice, hazard, remedy, link and both dates for a recall", () => {
    const { title, comment } = buildEquipmentComment({
      tier: "recall",
      brand: "Acme",
      model: "WH-50",
      serial: "S123",
      notices: [NOTICE],
      dataAsOf: "2026-12-28",
      checkedDate: "2026-12-29",
      sources: { cpsc: true, healthCanada: true },
    });
    expect(title).toBe("Recall: Acme WH-50");
    expect(comment).toContain("subject to a recall");
    expect(comment).toContain("serial S123");
    expect(comment).toContain("Recall 26-101");
    expect(comment).toContain("Hazard: Fire hazard");
    expect(comment).toContain("Remedy: Contact Acme for a repair kit. https://");
    expect(comment).toContain(NOTICE.url);
    expect(comment).toContain("Checked 2026-12-29; CPSC and Health Canada recall data as of 2026-12-28.");
  });

  it("scopes a no-recalls comment to the search and its date, never to safety", () => {
    const { comment } = buildEquipmentComment({
      tier: "none",
      brand: "Acme",
      model: "WH-50",
      notices: [],
      dataAsOf: "2026-12-28",
      checkedDate: "2026-12-29",
      sources: { cpsc: true, healthCanada: true },
    });
    expect(comment).toContain("No matching recall was found as of 2026-12-28 in the CPSC and Health Canada notices held");
    expect(comment).not.toMatch(/\bsafe\b/i);
  });

  it("asks for manufacturer verification on a possible recall", () => {
    const { title, comment } = buildEquipmentComment({
      tier: "possible",
      brand: "Acme",
      model: "WH-50",
      notices: [{ ...NOTICE, match: "model_family" }],
      dataAsOf: "2026-12-28",
      checkedDate: "2026-12-29",
    });
    expect(title).toBe("Possible recall: Acme WH-50");
    expect(comment).toContain("may apply");
    expect(comment).toContain("Verify applicability with the manufacturer");
  });

  it("quotes a notice with null number, date and url without printing null", () => {
    const { comment } = buildEquipmentComment({
      tier: "recall",
      brand: "Acme",
      model: "WH-50",
      notices: [{ ...NOTICE, number: null, date: null, url: null, hazard: undefined, remedy: undefined }],
      dataAsOf: "2026-12-28",
      checkedDate: "2026-12-29",
    });
    expect(comment).toContain("Acme Water Heaters Recalled");
    expect(comment).not.toContain("null");
    expect(comment).not.toContain("Recall ,");
    expect(comment).not.toContain("..");
  });
});

describe("proposal defaults and input identity", () => {
  it("pre-checks only a confirmed recall", () => {
    expect(equipmentCommentPrechecked("recall")).toBe(true);
    expect(equipmentCommentPrechecked("possible")).toBe(false);
    expect(equipmentCommentPrechecked("none")).toBe(false);
  });

  it("changes identity when the nameplate changes, not when its casing does", () => {
    const base = { brand: "Acme", model: "WH-50", serial: "S123" };
    expect(equipmentInputHash(base)).toBe(
      equipmentInputHash({ brand: " acme ", model: "wh-50", serial: "s123" }),
    );
    expect(equipmentInputHash(base)).not.toBe(
      equipmentInputHash({ ...base, model: "WH-40" }),
    );
    // Filling in the year (the Use-year tap) keeps the same identity.
    expect(equipmentInputHash(base)).toBe(
      equipmentInputHash({ ...base, manufactureYear: 2015, equipmentType: "water_heater" }),
    );
  });
});

describe("session identity and rechecks", () => {
  const input = { brand: "Acme", model: "WH-50", serial: "S123" };

  it("keys conclusions by unit and section as well as inspection and item", () => {
    const base = equipmentSessionKey("insp-1", "unit-1", "section-1", "wh", input);
    expect(base).toBe(equipmentSessionKey("insp-1", "unit-1", "section-1", "wh", input));
    expect(base).not.toBe(equipmentSessionKey("insp-1", "unit-2", "section-1", "wh", input));
    expect(base).not.toBe(equipmentSessionKey("insp-1", "unit-1", "section-2", "wh", input));
    expect(base).not.toBe(equipmentSessionKey("insp-1", null, "section-1", "wh", input));
    expect(base).not.toBe(equipmentSessionKey("insp-2", "unit-1", "section-1", "wh", input));
  });

  it("keeps proposal state on a same-tier recheck and drops it when the tier changes", () => {
    const recall: Extract<EquipmentRecallResult, { ok: true }> = {
      ok: true, tier: "recall", dataAsOf: "2026-12-28", stale: false, notices: [NOTICE],
    };
    const possible: Extract<EquipmentRecallResult, { ok: true }> = { ...recall, tier: "possible" };
    const previous = {
      result: recall,
      checkedDate: "2026-12-28",
      commentId: "cd-1",
      commentAdded: true,
      commentDismissed: false,
    };
    expect(recheckedEquipmentSessionEntry(previous, recall, "2026-12-29")).toEqual({
      ...previous,
      checkedDate: "2026-12-29",
    });
    expect(recheckedEquipmentSessionEntry(previous, possible, "2026-12-29")).toEqual({
      result: possible,
      checkedDate: "2026-12-29",
      proposalByTier: {
        recall: { commentId: "cd-1", commentAdded: true, commentDismissed: false },
      },
    });
    expect(recheckedEquipmentSessionEntry(undefined, possible, "2026-12-29")).toEqual({
      result: possible,
      checkedDate: "2026-12-29",
    });
  });

  it("restores a tier's proposal state when a recheck round-trips back to it", () => {
    const recall: Extract<EquipmentRecallResult, { ok: true }> = {
      ok: true, tier: "recall", dataAsOf: "2026-12-28", stale: false, notices: [NOTICE],
    };
    const possible: Extract<EquipmentRecallResult, { ok: true }> = { ...recall, tier: "possible" };
    const dismissed = {
      result: recall,
      checkedDate: "2026-12-28",
      commentId: "cd-1",
      commentAdded: true,
      commentDismissed: true,
    };
    const away = recheckedEquipmentSessionEntry(dismissed, possible, "2026-12-29");
    expect(away.commentId).toBeUndefined();
    expect(away.commentDismissed).toBeUndefined();
    const back = recheckedEquipmentSessionEntry(away, recall, "2026-12-29");
    expect(back.commentId).toBe("cd-1");
    expect(back.commentAdded).toBe(true);
    expect(back.commentDismissed).toBe(true);
  });
});

describe("freshness and manufacture-date values", () => {
  it("counts whole days between the data date and today", () => {
    expect(equipmentDataAgeDays("2027-01-02", "2027-01-02")).toBe(0);
    expect(equipmentDataAgeDays("2026-12-28T00:00:00.000Z", "2027-01-02")).toBe(5);
    expect(equipmentDataAgeDays(null, "2027-01-02")).toBeNull();
    expect(equipmentDataAgeDays("not a date", "2027-01-02")).toBeNull();
  });

  it("writes the month into a manufacture date, by field type", () => {
    expect(equipmentManufactureDateValue({ year: 2015, month: 3 }, "text")).toBe("Mar 2015");
    expect(equipmentManufactureDateValue({ year: 2015, month: 3 }, "date")).toBe("2015-03-01");
    expect(equipmentManufactureDateValue({ year: 2015 }, "text")).toBe("2015");
    expect(equipmentManufactureDateValue({ year: 2015 }, "date")).toBe("2015-01-01");
    expect(equipmentManufactureYearOf("Mar 2015")).toBe(2015);
    expect(equipmentManufactureYearOf("2015-03-01")).toBe(2015);
    expect(equipmentManufactureYearOf("unknown")).toBeUndefined();
  });

  it("records a confirmed-on-site manufacture bound in the possible comment", () => {
    const { comment } = buildEquipmentComment({
      tier: "possible",
      brand: "Acme",
      model: "WH-50",
      notices: [NOTICE],
      dataAsOf: "2026-12-28",
      checkedDate: "2026-12-29",
      confirmedMadeByYear: 2005,
    });
    expect(comment).toContain("Confirmed on site: made in 2005 or earlier.");
  });
});
