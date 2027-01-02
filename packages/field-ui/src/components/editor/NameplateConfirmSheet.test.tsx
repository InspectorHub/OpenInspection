// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { NameplateConfirmSheet } from "./NameplateConfirmSheet";
import type { PlateReading } from "../../shared/nameplate";

const plate = (id: string, brand: string, type: string): PlateReading => ({
  plateId: id,
  photoIds: [`ph-${id}`],
  fields: {
    brand: { value: brand, confidence: "high" },
    model: { value: "M1", confidence: "high" },
    serial: { value: `S-${id}`, confidence: "high" },
    equipmentType: { value: type, confidence: "high" },
  },
  extra: [],
});

const attributes = [
  { id: "brand", name: "Brand", type: "text" as const },
  { id: "model", name: "Model", type: "text" as const },
  { id: "serial", name: "Serial", type: "text" as const },
];

describe("NameplateConfirmSheet", () => {
  it("asks Which plate with the item-matching plate first, writes nothing until Fill in", () => {
    const onConfirm = vi.fn();
    render(
      <NameplateConfirmSheet
        plates={[plate("f", "Carrier", "Furnace"), plate("w", "Rheem", "Water heater")]}
        itemLabel="Water heater"
        attributes={attributes}
        values={{}}
        onConfirm={onConfirm}
        onCancel={() => {}}
      />,
    );
    expect(screen.getByText("Which plate?")).toBeTruthy();
    const buttons = screen.getAllByRole("button");
    expect(buttons[0].textContent).toContain("Rheem");
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.click(buttons[0]);
    expect(screen.getByText(/Plate: Rheem/)).toBeTruthy();
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("Fill in"));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    const plan = onConfirm.mock.calls[0][0];
    expect(plan.attributeWrites).toContainEqual(
      expect.objectContaining({ attributeId: "brand", value: "Rheem" }),
    );
    expect(plan.addToTemplate).toBe(false);
  });

  it("single plate goes straight to the sheet; Copy all is offered", () => {
    render(
      <NameplateConfirmSheet
        plates={[plate("w", "Rheem", "Water heater")]}
        itemLabel="Water heater"
        attributes={attributes}
        values={{}}
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(screen.queryByText("Which plate?")).toBeNull();
    expect(screen.getByText("Copy all")).toBeTruthy();
  });
});
