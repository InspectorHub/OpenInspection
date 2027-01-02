/* eslint-disable no-restricted-syntax -- role names are the session values the panel reads; the package cannot import server/lib/auth/roles.ts */
import { describe, expect, it } from "vitest";
import type { ItemAttribute } from "../../shared/types";
import type { PlateReading } from "../../shared/nameplate";
import {
  buildApplyPlan,
  buildNameplateSheet,
  canAlsoAddToTemplate,
  matchAttributeField,
  NAMEPLATE_TEMPLATE_DEFAULT,
  provenanceFromPlan,
  unitMatchesPlate,
} from "./nameplate-sheet-logic";

const attr = (id: string, name: string, type: ItemAttribute["type"] = "text", choices?: ItemAttribute["choices"]): ItemAttribute =>
  ({ id, name, type, ...(choices ? { choices } : {}) });

const plate = (over: Partial<PlateReading> = {}): PlateReading => ({
  plateId: "p-a",
  photoIds: ["ph1"],
  fields: {
    brand: { value: "Rheem", confidence: "high" },
    model: { value: "PROG40", confidence: "high" },
    serial: { value: "Q231500123", confidence: "high" },
    equipmentType: { value: "Water heater", confidence: "high" },
    fuel: { value: "Natural Gas", confidence: "high" },
    capacity: { value: "40 gal", confidence: "medium" },
  },
  extra: [{ label: "BTU", value: "40000", confidence: "medium" }],
  printedDate: { year: 2015, month: 3, raw: "MFG 03/2015", confidence: "high" },
  ...over,
});

const attributes = [
  attr("brand", "Brand"),
  attr("model", "Model"),
  attr("serial", "Serial"),
  attr("year", "Year made", "number"),
  attr("fuel", "Fuel", "select", ["Gas", "Electric"]),
  attr("capacity", "Capacity", "number"),
];

describe("buildNameplateSheet", () => {
  it("a multi-year pick writes the select option storage value", () => {
    const gePlate = plate({
      fields: {
        brand: { value: "GE", confidence: "high" },
        model: { value: "GSS25", confidence: "high" },
        serial: { value: "AA123456", confidence: "high" },
        equipmentType: { value: "Refrigerator", confidence: "high" },
      },
      extra: [],
      printedDate: undefined,
    });
    const sheet = buildNameplateSheet({
      plate: gePlate,
      attributes: [
        attr("brand", "Brand"), attr("model", "Model"),
        attr("serial", "Serial"),
        attr("year", "Year made", "select", [
          { value: "year_2025", label: "2025" },
          { value: "year_2013", label: "2013" },
        ]),
      ],
      values: {},
      inspectionDate: "2026-06-01",
    });
    const row = sheet.fillRows.find((r) => r.yearChoices);
    expect(row?.yearChoices).toEqual([2013, 2025]);
    const plan = buildApplyPlan({
      plate: gePlate, fillRows: sheet.fillRows, alsoRows: [],
      checkedFillIds: new Set(row ? [row.id] : []),
      checkedAlsoIds: new Set(),
      chosenYears: row ? { [row.id]: 2025 } : {},
    });
    expect(plan.attributeWrites).toEqual([
      { attributeId: "year", value: "year_2025", sourcePlateId: "p-a" },
    ]);
  });

  it("fill rows carry new and replaced values; high confidence starts checked", () => {
    const sheet = buildNameplateSheet({
      plate: plate(),
      attributes,
      values: { brand: "GE" },
      inspectionDate: "2026-06-01",
    });
    const brand = sheet.fillRows.find((r) => r.field === "brand");
    expect(brand).toMatchObject({ newValue: "Rheem", oldValue: "GE", checked: true });
    const capacity = sheet.fillRows.find((r) => r.field === "capacity");
    expect(capacity?.newValue).toBe("40");
  });

  it("Select value that is not an option goes to Also with the reason, never written", () => {
    const sheet = buildNameplateSheet({ plate: plate(), attributes, values: {} });
    expect(sheet.fillRows.some((r) => r.field === "fuel")).toBe(false);
    const also = sheet.alsoRows.find((r) => r.label === "Fuel");
    expect(also?.reason).toMatch(/not one of the Fuel options/);
    expect(also?.checked).toBe(false);
  });

  it("low confidence and uncertain characters start unchecked", () => {
    const sheet = buildNameplateSheet({
      plate: plate({
        fields: {
          ...plate().fields,
          model: { value: "PROG40", confidence: "low" },
          serial: {
            value: "Q231500123",
            confidence: "medium",
            uncertain: [{ index: 1, read: "2", alternatives: ["Z"] }],
          },
        },
      }),
      attributes,
      values: {},
    });
    expect(sheet.fillRows.find((r) => r.field === "model")?.checked).toBe(false);
    expect(sheet.fillRows.find((r) => r.field === "serial")?.checked).toBe(false);
  });

  it("printed date settles the year; month is offered in Also when only Year exists", () => {
    const sheet = buildNameplateSheet({
      plate: plate(), attributes, values: {}, inspectionDate: "2026-06-01",
    });
    expect(sheet.fillRows.find((r) => r.field === "year")?.newValue).toBe("2015");
    const also = sheet.alsoRows.find((r) => r.label === "Manufacture date");
    expect(also).toMatchObject({ value: "Mar 2015", checked: false });
  });

  it("no year/age attribute: manufacture date is the default-checked exception", () => {
    const sheet = buildNameplateSheet({
      plate: plate(),
      attributes: attributes.filter((a) => a.id !== "year"),
      values: {},
    });
    const also = sheet.alsoRows.find((r) => r.label === "Manufacture date");
    expect(also).toMatchObject({ value: "Mar 2015", checked: true });
  });

  it("typed brand with no brand attribute starts checked in Also", () => {
    const sheet = buildNameplateSheet({
      plate: plate(),
      attributes: attributes.filter((a) => a.id !== "brand"),
      values: {},
      typedBrand: "Rheem",
    });
    expect(sheet.alsoRows.find((r) => r.label === "Brand")?.checked).toBe(true);
    expect(sheet.brandSource).toBe("typed");
  });

  it("printed date mismatching every serial candidate warns and unchecks the year", () => {
    // Rheem water-heater serial Q2315... decodes week 23 of 2015; a
    // printed 2011 disagrees with the only candidate.
    const sheet = buildNameplateSheet({
      plate: plate({ printedDate: { year: 2011, raw: "MFG 2011", confidence: "high" } }),
      attributes,
      values: {},
    });
    expect(sheet.printedDateMismatch).toMatch(/doesn't match the serial/);
    expect(sheet.fillRows.find((r) => r.field === "year")?.checked).toBe(false);
  });

  it("a reading equal to the recorded value starts unchecked (no-op is not work)", () => {
    const sheet = buildNameplateSheet({
      plate: plate(), attributes,
      values: { brand: "Rheem", model: "PROG40", year: 2015 },
      inspectionDate: "2026-06-01",
    });
    expect(sheet.fillRows.find((r) => r.field === "brand"))
      .toMatchObject({ checked: false, sameValue: true });
    expect(sheet.fillRows.find((r) => r.field === "model")?.checked).toBe(false);
    expect(sheet.fillRows.find((r) => r.field === "year"))
      .toMatchObject({ checked: false, sameValue: true });
    // A genuinely new value still starts checked.
    expect(sheet.fillRows.find((r) => r.field === "serial")?.checked).toBe(true);
  });

  it("uncertain indices ride the fill row for marking", () => {
    const sheet = buildNameplateSheet({
      plate: plate({
        fields: {
          ...plate().fields,
          model: {
            value: "PROG50-38N", confidence: "high",
            uncertain: [{ index: 4, read: "5", alternatives: ["S"] }],
          },
        },
      }),
      attributes, values: {},
    });
    expect(sheet.fillRows.find((r) => r.field === "model")?.uncertainIndices).toEqual([4]);
  });

  it("cross-plate replacement starts unchecked and names the source plate", () => {
    const sheet = buildNameplateSheet({
      plate: plate(),
      attributes,
      values: { capacity: "50" },
      provenance: {
        capacity: { plateId: "p-other", plateLabel: "Carrier · Air conditioner", value: "50" },
      },
    });
    const row = sheet.fillRows.find((r) => r.field === "capacity");
    expect(row?.checked).toBe(false);
    expect(row?.note).toMatch(/Replaces the value from Carrier/);
  });
});

describe("unit-prefixed attributes", () => {
  it("recognises Condenser serial and routes by plate type", () => {
    expect(matchAttributeField(attr("cs", "Condenser serial")))
      .toEqual({ field: "serial", unit: "condenser" });
    expect(matchAttributeField(attr("md", "Manufacture date")))
      .toEqual({ field: "manufactureDate" });
    const condenserPlate = plate({
      fields: { equipmentType: { value: "Air conditioner", confidence: "high" } },
    });
    expect(unitMatchesPlate("condenser", condenserPlate)).toBe(true);
    expect(unitMatchesPlate("condenser", plate())).toBe(false);
    expect(unitMatchesPlate(undefined, plate())).toBe(true);
    const untyped = plate({ fields: {} });
    expect(unitMatchesPlate("condenser", untyped)).toBe(true);
  });
});

describe("apply plan", () => {
  it("writes checked rows only; template addition defaults off", () => {
    const sheet = buildNameplateSheet({ plate: plate(), attributes, values: {} });
    const plan = buildApplyPlan({
      plate: plate(),
      fillRows: sheet.fillRows,
      alsoRows: sheet.alsoRows,
      checkedFillIds: new Set(sheet.fillRows.filter((r) => r.checked).map((r) => r.id)),
      checkedAlsoIds: new Set(),
    });
    expect(plan.attributeWrites.map((w) => w.attributeId)).toContain("brand");
    expect(plan.newAttributes).toEqual([]);
    expect(plan.addToTemplate).toBe(false);
    expect(NAMEPLATE_TEMPLATE_DEFAULT).toBe(false);
    const provenance = provenanceFromPlan(plan, plate());
    expect(provenance.brand.plateId).toBe("p-a");
  });

  it("a number attribute is written as a number, not a numeric string", () => {
    const sheet = buildNameplateSheet({
      plate: plate(), attributes, values: {}, inspectionDate: "2026-06-01",
    });
    const plan = buildApplyPlan({
      plate: plate(),
      fillRows: sheet.fillRows,
      alsoRows: sheet.alsoRows,
      checkedFillIds: new Set(sheet.fillRows.map((r) => r.id)),
      checkedAlsoIds: new Set(),
    });
    expect(plan.attributeWrites.find((w) => w.attributeId === "year")?.value).toBe(2015);
    expect(plan.attributeWrites.find((w) => w.attributeId === "capacity")?.value).toBe(40);
    expect(plan.attributeWrites.find((w) => w.attributeId === "brand")?.value).toBe("Rheem");
  });

  it("template toggle needs owner/admin, online, editable, non-reinspection, from template", () => {
    const base = { role: "owner", online: true, editable: true, isReinspection: false, itemFromTemplate: true };
    expect(canAlsoAddToTemplate(base)).toBe(true);
    expect(canAlsoAddToTemplate({ ...base, role: "inspector" })).toBe(false);
    expect(canAlsoAddToTemplate({ ...base, online: false })).toBe(false);
    expect(canAlsoAddToTemplate({ ...base, isReinspection: true })).toBe(false);
    expect(canAlsoAddToTemplate({ ...base, itemFromTemplate: false })).toBe(false);
  });
});
