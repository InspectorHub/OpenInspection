// @vitest-environment happy-dom
/* eslint-disable no-restricted-syntax -- role names are the session values the panel reads; the package cannot import server/lib/auth/roles.ts */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FieldDataSourceProvider } from "../../context";
import {
  createEmptyEditorData,
  createFakeDataSource,
} from "../../testing/fake-data-source";
import {
  NameplateIdentifyPanel,
  clearNameplateSessionCache,
} from "./NameplateIdentifyPanel";

afterEach(() => {
  cleanup();
  clearNameplateSessionCache();
});

describe("NameplateIdentifyPanel", () => {
  it("degrades explicitly to manual entry when the model cannot accept photos", async () => {
    const run = vi.fn(() => Promise.resolve({
      ok: false as const,
      error: "That model does not accept photos.",
      reason: "vision_unsupported" as const,
    }));
    const ds = createFakeDataSource({
      data: createEmptyEditorData(),
      online: true,
      resources: { nameplateIdentify: { run } },
    });
    render(
      <FieldDataSourceProvider dataSource={ds}>
        <NameplateIdentifyPanel
          inspectionId="insp-1"
          itemId="water-heater"
          itemLabel="Water heater"
          attributes={[
            { id: "brand", name: "Brand", type: "text" },
            { id: "model", name: "Model", type: "text" },
            { id: "serial", name: "Serial", type: "text" },
          ]}
          values={{}}
          photos={[{ photoId: "photo-1" }]}
        />
      </FieldDataSourceProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: /identify from photo/i }));

    await waitFor(() => {
      expect(screen.getByTestId("nameplate-manual-fallback")).toBeTruthy();
    });
    // One sentence, not the server sentence plus the manual fallback.
    expect(screen.queryByText(/does not accept photos/)).toBeNull();
    expect(screen.getByText(/Enter the brand, model and serial manually/)).toBeTruthy();
    expect(run).toHaveBeenCalledWith(expect.objectContaining({
      inspectionId: "insp-1",
      itemId: "water-heater",
      photoIds: ["photo-1"],
      mode: "batch",
    }));
  });
});

describe("NameplateIdentifyPanel — Also-on-the-plate landing", () => {
  const plateAnswer = {
    ok: true as const,
    readAt: "2027-01-02T00:00:00.000Z",
    plates: [{
      plateId: "p1", photoIds: ["photo-1"],
      fields: {
        brand: { value: "Rheem", confidence: "high" as const },
        model: { value: "PROG50-38N", confidence: "high" as const },
        serial: { value: "A23151234", confidence: "high" as const },
        capacity: { value: "50 gal", confidence: "medium" as const },
      },
      extra: [{ label: "BTU", value: "38000", confidence: "medium" as const }],
    }],
  };
  const attrs = [
    { id: "brand", name: "Brand", type: "text" as const },
    { id: "model", name: "Model", type: "text" as const },
    { id: "serial", name: "Serial", type: "text" as const },
    { id: "year", name: "Year", type: "number" as const },
  ];

  function renderPanel(onAddAttributes?: (...args: never[]) => Promise<boolean>) {
    const run = vi.fn(() => Promise.resolve(plateAnswer));
    const onItemAttribute = vi.fn();
    const ds = createFakeDataSource({
      data: createEmptyEditorData(), online: true,
      resources: { nameplateIdentify: { run } },
    });
    render(
      <FieldDataSourceProvider dataSource={ds}>
        <NameplateIdentifyPanel
          inspectionId="insp-1" itemId="water-heater" itemLabel="Water heater"
          attributes={attrs} values={{}} photos={[{ photoId: "photo-1" }]}
          onItemAttribute={onItemAttribute}
          onAddAttributes={onAddAttributes as never}
          templateEligibility={{
            role: "owner", online: true, editable: true,
            isReinspection: false, itemFromTemplate: true,
          }}
        />
      </FieldDataSourceProvider>,
    );
    return { onItemAttribute };
  }

  it("checked Also rows go through onAddAttributes with the template toggle", async () => {
    const onAddAttributes = vi.fn(async () => true);
    renderPanel(onAddAttributes);
    fireEvent.click(screen.getByRole("button", { name: /identify from photo/i }));
    expect(await screen.findByText("Also on the plate")).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/Capacity:/));
    fireEvent.click(screen.getByLabelText(/Also add to my template/));
    fireEvent.click(screen.getByRole("button", { name: "Fill in" }));
    await waitFor(() => expect(onAddAttributes).toHaveBeenCalledWith(
      "water-heater", [{ name: "Capacity", value: "50 gal" }], true,
    ));
    await waitFor(() => expect(screen.queryByText("Also on the plate")).toBeNull());
  });

  it("a failed add keeps the sheet open and states the failure", async () => {
    const onAddAttributes = vi.fn(async () => false);
    renderPanel(onAddAttributes);
    fireEvent.click(screen.getByRole("button", { name: /identify from photo/i }));
    expect(await screen.findByText("Also on the plate")).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/BTU:/));
    fireEvent.click(screen.getByRole("button", { name: "Fill in" }));
    expect(await screen.findByText(/Could not add the checked fields/)).toBeTruthy();
    expect(screen.getByText("Also on the plate")).toBeTruthy();
  });

  it("without a host add path, Also rows are disabled with the reason", async () => {
    renderPanel(undefined);
    fireEvent.click(screen.getByRole("button", { name: /identify from photo/i }));
    expect(await screen.findByText(/cannot be added as new attributes here/)).toBeTruthy();
    expect((screen.getByLabelText(/Capacity:/) as HTMLInputElement).disabled).toBe(true);
  });
});
