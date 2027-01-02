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

  it("Which plate numbers photos by their global strip position", () => {
    render(
      <NameplateConfirmSheet
        plates={[plate("f", "Carrier", "Furnace"), plate("w", "Rheem", "Water heater")]}
        itemLabel="Water heater"
        attributes={attributes}
        values={{}}
        photoOrder={["ph-w", "ph-f"]}
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    const buttons = screen.getAllByRole("button");
    // Item-matching plate first, and each plate keeps its strip number:
    // Rheem was photo 1, Carrier photo 2 — never two "Photo 1"s.
    expect(buttons[0].textContent).toContain("Photo 1");
    expect(buttons[1].textContent).toContain("Photo 2");
  });

  it("asks about an uncertain character that changes the recall tier, marked in the value", () => {
    const uncertain: PlateReading = {
      plateId: "w", photoIds: ["ph-w"],
      fields: {
        brand: { value: "Rheem", confidence: "high" },
        model: {
          value: "PROG50-38N", confidence: "high",
          uncertain: [{ index: 4, read: "5", alternatives: ["S"] }],
        },
        serial: { value: "A23151234", confidence: "high" },
        equipmentType: { value: "Water heater", confidence: "high" },
      },
      extra: [],
    };
    render(
      <NameplateConfirmSheet
        plates={[uncertain]}
        itemLabel="Water heater"
        attributes={attributes}
        values={{ brand: "Rheem", model: "PROG50-38N", serial: "A23151234" }}
        recallTier={({ model }) => (model === "PROG50-38N" ? "recall" : "none")}
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(screen.getByText(/decides the recall check/)).toBeTruthy();
    expect(screen.getAllByTestId("nameplate-uncertain-char").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "S" })).toBeTruthy();
    // Same-value fill rows are not pre-checked (the manufacture-date
    // Also row keeps its default-checked exception).
    for (const label of [/Brand:/, /Model:/, /Serial:/]) {
      expect((screen.getByLabelText(label) as HTMLInputElement).checked).toBe(false);
    }
    expect(screen.getAllByText(/Already recorded/).length).toBeGreaterThan(0);
  });

  it("does not ask when the alternatives keep the same recall tier", () => {
    const uncertain: PlateReading = {
      plateId: "w", photoIds: ["ph-w"],
      fields: {
        brand: { value: "Rheem", confidence: "high" },
        model: {
          value: "PROG50-38N", confidence: "high",
          uncertain: [{ index: 4, read: "5", alternatives: ["S"] }],
        },
        serial: { value: "A23151234", confidence: "high" },
      },
      extra: [{ label: "BTU", value: "38000", confidence: "medium" }],
    };
    render(
      <NameplateConfirmSheet
        plates={[uncertain]}
        itemLabel="Water heater"
        attributes={attributes}
        values={{}}
        recallTier={() => "none"}
        addAttributesAvailable={false}
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(screen.queryByText(/decides the/)).toBeNull();
    // The character is still marked, and Also rows say why they cannot land.
    expect(screen.getAllByTestId("nameplate-uncertain-char").length).toBeGreaterThan(0);
    expect(screen.getByText(/cannot be added as new attributes here/)).toBeTruthy();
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
