// @vitest-environment node
import { describe, expect, it } from "vitest";
import { inferEquipmentType, recognizeEquipmentAttributes } from "./equipment-attributes";
import type { ItemAttribute } from "./types";

const attr = (id: string, name: string): ItemAttribute => ({ id, name, type: "text" });

describe("recognizeEquipmentAttributes", () => {
  it("matches aliases on id and name, ignoring case, spacing and punctuation", () => {
    const attributes = [
      attr("brand_manufacturer", "Brand/Manufacturer"),
      attr("model_no", "Model No."),
      attr("sn", "S/N"),
      attr("year_made", "Year Made"),
      attr("fd", "FD Number"),
      attr("fuel_type", "Fuel Type"),
      attr("equipment_type", "Equipment Type"),
      attr("age_years", "Age"),
      attr("tonnage", "Tonnage"),
    ];
    const { fields, values } = recognizeEquipmentAttributes(attributes, {
      brand_manufacturer: "  Rheem ",
      model_no: "XE50",
      sn: "A23151234",
      year_made: 2015,
      fd: "",
      fuel_type: "Gas",
      equipment_type: "water_heater",
      age_years: "  ",
      tonnage: "3",
    });
    expect(fields.brand?.id).toBe("brand_manufacturer");
    expect(fields.model?.id).toBe("model_no");
    expect(fields.serial?.id).toBe("sn");
    expect(fields.fdNumber?.id).toBe("fd");
    expect(fields.equipmentType?.id).toBe("equipment_type");
    expect(values).toEqual({
      brand: "Rheem",
      model: "XE50",
      serial: "A23151234",
      year: "2015",
      fuel: "Gas",
      equipmentType: "water_heater",
    });
  });

  it("recognizes make/manufacturer and serial number spellings by name alone", () => {
    const { fields } = recognizeEquipmentAttributes(
      [attr("a1", "Make"), attr("a2", "Serial Number"), attr("a3", "Manufacture Year")],
      {},
    );
    expect(fields.brand?.id).toBe("a1");
    expect(fields.serial?.id).toBe("a2");
    expect(fields.year?.id).toBe("a3");
  });

  it("keeps the first attribute per field and tolerates missing inputs", () => {
    const { fields } = recognizeEquipmentAttributes([attr("brand", "Brand"), attr("make", "Make")], {
      brand: "GE",
      make: "LG",
    });
    expect(fields.brand?.id).toBe("brand");
    expect(recognizeEquipmentAttributes(undefined, undefined)).toEqual({ fields: {}, values: {}, groups: [] });
  });

  it("groups unit-prefixed fields per unit", () => {
    const { groups, fields, values } = recognizeEquipmentAttributes(
      [
        attr("condenser_brand", "Condenser brand"),
        attr("condenser_serial", "Condenser serial"),
        attr("air_handler_model", "Air handler model"),
        attr("air_handler_serial_number", "Air handler serial number"),
        attr("furnace_btu", "Furnace BTU"),
        attr("brand", "Brand"),
      ],
      {
        condenser_brand: "Carrier",
        condenser_serial: "C123",
        air_handler_model: "AH-9",
        air_handler_serial_number: "A456",
        furnace_btu: "80000",
        brand: "Generic",
      },
    );
    expect(groups.map((g) => g.unit)).toEqual(["Condenser", "Air handler", undefined]);
    expect(groups[0].values).toEqual({ brand: "Carrier", serial: "C123" });
    expect(groups[1].values).toEqual({ model: "AH-9", serial: "A456" });
    // The single-unit reading stays the unprefixed group.
    expect(fields.brand?.id).toBe("brand");
    expect(values.brand).toBe("Generic");
  });

  it("recognizes a multi-select array value", () => {
    const { values } = recognizeEquipmentAttributes(
      [{ id: "year", name: "Year made", type: "multi_select" }],
      { year: ["2015"] },
    );
    expect(values.year).toBe("2015");
  });

  it("resolves paired choice values to labels and rejects conflicting years", () => {
    const yearAttr: ItemAttribute = {
      id: "year", name: "Year made", type: "multi_select",
      choices: [
        { value: "year_2025", label: "2025" },
        { value: "year_2010", label: "2010" },
      ],
    };
    expect(recognizeEquipmentAttributes([yearAttr], { year: ["year_2025"] })
      .values.year).toBe("2025");
    expect(recognizeEquipmentAttributes(
      [yearAttr], { year: ["year_2025", "year_2010"] },
    ).values.year).toBeUndefined();
    expect(recognizeEquipmentAttributes(
      [{
        id: "equipment_type", name: "Equipment type", type: "select",
        choices: [{ value: "heat_pump", label: "Heat pump (electric)" }],
      }],
      { equipment_type: "heat_pump" },
    ).values.equipmentType).toBe("heat_pump");
  });

  it("recognizes manufacture date spellings", () => {
    const { fields, values } = recognizeEquipmentAttributes(
      [attr("mfg", "Manufacture date"), attr("mfg2", "Mfg date")],
      { mfg: "Mar 2015", mfg2: "Apr 2016" },
    );
    expect(fields.manufactureDate?.id).toBe("mfg");
    expect(values.manufactureDate).toBe("Mar 2015");
  });

  it("reads a placeholder brand as missing", () => {
    for (const placeholder of ["Unknown", "N/A", "none", "-", "Not available"]) {
      const { fields, values } = recognizeEquipmentAttributes(
        [attr("brand", "Brand"), attr("model", "Model")],
        { brand: placeholder, model: "WH-50" },
      );
      expect(fields.brand?.id).toBe("brand");
      expect(values.brand).toBeUndefined();
      expect(values.model).toBe("WH-50");
    }
  });
});

describe("inferEquipmentType", () => {
  it("maps common item labels to equipment types", () => {
    expect(inferEquipmentType("Water Heater")).toBe("water_heater");
    expect(inferEquipmentType("Tankless water heater")).toBe("water_heater");
    expect(inferEquipmentType("Furnace")).toBe("furnace");
    expect(inferEquipmentType("Air Conditioner Condenser")).toBe("air_conditioner");
    expect(inferEquipmentType("Heat Pump")).toBe("heat_pump");
    expect(inferEquipmentType("Boiler")).toBe("boiler");
    expect(inferEquipmentType("Refrigerator")).toBe("refrigerator");
    expect(inferEquipmentType("Dishwasher")).toBe("dishwasher");
    expect(inferEquipmentType("Range / Oven")).toBe("range");
    expect(inferEquipmentType("Washing Machine")).toBe("washer");
    expect(inferEquipmentType("Clothes Dryer")).toBe("dryer");
    expect(inferEquipmentType("Microwave")).toBe("microwave");
    expect(inferEquipmentType("Kitchen Appliances")).toBe("appliance");
    // Explicit names beat generic aliases, and freezer/oven keep the
    // recall library's distinct categories.
    expect(inferEquipmentType("Hot Water Boiler")).toBe("boiler");
    expect(inferEquipmentType("Hot Water")).toBe("water_heater");
    expect(inferEquipmentType("Freezer")).toBe("freezer");
    expect(inferEquipmentType("Chest Freezer")).toBe("freezer");
    expect(inferEquipmentType("Wall Oven")).toBe("oven");
    expect(inferEquipmentType("Oven")).toBe("oven");
    expect(inferEquipmentType("Laundry Dryer")).toBe("dryer");
    expect(inferEquipmentType("Laundry")).toBe("washer");
    expect(inferEquipmentType("HVAC System")).toBe("hvac");
  });

  it("falls back to the section title and returns undefined when unclear", () => {
    expect(inferEquipmentType("Unit 1", "Water Heater")).toBe("water_heater");
    expect(inferEquipmentType("Furnace", "Water Heater")).toBe("furnace");
    expect(inferEquipmentType("Roof Covering")).toBeUndefined();
    expect(inferEquipmentType("")).toBeUndefined();
  });
});
