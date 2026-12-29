// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import {
  SerialBackfillBanner,
  addSerialAttributes,
  countEquipmentItemsMissingSerial,
} from "./SerialBackfillBanner";
import type { TemplateSection } from "./types";

// Recognition is another slice's contract; mock it at that boundary with the
// alias behaviour the banner relies on (brand/model/serial by id or name).
vi.mock("@core/field-ui/shared/equipment-attributes", () => ({
  recognizeEquipmentAttributes: (
    attributes: Array<{ id: string; name: string }>,
  ) => {
    const fields: Record<string, { id: string }> = {};
    for (const attr of attributes) {
      const name = attr.name.toLowerCase();
      const key =
        attr.id === "brand" || name.includes("brand") || name.includes("manufacturer")
          ? "brand"
          : attr.id === "model" || name.includes("model")
            ? "model"
            : attr.id === "serial" || name.includes("serial")
              ? "serial"
              : undefined;
      if (key && !fields[key]) fields[key] = attr;
    }
    return { fields, values: {} };
  },
}));

afterEach(cleanup);

const SECTIONS: TemplateSection[] = [
  {
    id: "hvac",
    title: "HVAC",
    items: [
      {
        id: "furnace",
        label: "Heating System",
        type: "rich",
        attributes: [
          { id: "brand", name: "Brand", type: "text" },
          { id: "model", name: "Model", type: "text" },
          { id: "year", name: "Year", type: "number" },
        ],
      },
      {
        id: "wh",
        label: "Water Heater",
        type: "rich",
        attributes: [
          { id: "manufacturer", name: "Brand/Manufacturer", type: "text" },
          { id: "model_no", name: "Model No.", type: "text" },
          { id: "serial_no", name: "Serial No.", type: "text" },
        ],
      },
      {
        id: "roof",
        label: "Roof Covering",
        type: "rich",
        attributes: [{ id: "material", name: "Material", type: "text" }],
      },
    ],
  },
];

describe("serial backfill", () => {
  it("counts only equipment items with brand and model but no serial", () => {
    expect(countEquipmentItemsMissingSerial(SECTIONS)).toBe(1);
  });

  it("adds a Serial attribute after the model field and is idempotent", () => {
    const next = addSerialAttributes(SECTIONS);
    expect(next[0].items[0].attributes?.map((a) => a.id)).toEqual([
      "brand",
      "model",
      "serial",
      "year",
    ]);
    // The item that already records a serial under an alias is untouched.
    expect(next[0].items[1].attributes?.map((a) => a.id)).toEqual([
      "manufacturer",
      "model_no",
      "serial_no",
    ]);
    expect(countEquipmentItemsMissingSerial(next)).toBe(0);
    expect(addSerialAttributes(next)).toEqual(next);
  });

  it("offers the one tap and changes nothing until it is taken", () => {
    const onAdd = vi.fn();
    render(<SerialBackfillBanner sections={SECTIONS} onAdd={onAdd} />);
    expect(screen.getByText(/1 equipment item records brand and model/)).toBeTruthy();
    expect(onAdd).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Add Serial fields" }));
    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it("stays away when every equipment item already has a serial", () => {
    render(<SerialBackfillBanner sections={addSerialAttributes(SECTIONS)} onAdd={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Add Serial fields" })).toBeNull();
  });
});
