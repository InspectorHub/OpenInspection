// @vitest-environment happy-dom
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
    expect(screen.getByText(/does not accept photos/)).toBeTruthy();
    expect(screen.getByText(/Enter the brand, model and serial manually/)).toBeTruthy();
    expect(run).toHaveBeenCalledWith(expect.objectContaining({
      inspectionId: "insp-1",
      itemId: "water-heater",
      photoIds: ["photo-1"],
      mode: "batch",
    }));
  });
});
