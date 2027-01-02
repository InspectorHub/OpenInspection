// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { createRoutesStub } from "react-router";
import { AiFeaturesPanel } from "./AiFeaturesPanel";

afterEach(cleanup);

function renderPanel(vision: { ok: boolean; model: string; reason?: string; message?: string }) {
  const fetcher = {
    state: "idle",
    Form: "form",
    data: {
      intent: "test-ai",
      success: true,
      error: null,
      field: null,
      test: { ok: true, vision },
    },
  } as never;
  function Harness() {
    return (
      <AiFeaturesPanel
        geminiConfigured
        aiEnabled
        courtesyTranslationEnabled={false}
        aiBaseUrl="https://api.example.test/v1"
        aiModel="text-model"
        aiVisionModel=""
        value=""
        fieldError={() => undefined}
        saving={false}
        geminiTestFetcher={fetcher}
      />
    );
  }
  const Stub = createRoutesStub([{ path: "/", Component: Harness }]);
  return render(<Stub initialEntries={["/"]} />);
}

describe("AiFeaturesPanel vision model", () => {
  it("shows the optional vision model field with blank-inherits guidance", () => {
    renderPanel({ ok: true, model: "text-model" });
    expect(screen.getByLabelText(/vision model \(optional\)/i)).toBeTruthy();
    expect(screen.getByText(/Leave blank to use the model above/)).toBeTruthy();
    expect(screen.getByTestId("ai-vision-test-ok").textContent).toContain("text-model");
  });

  it("shows typed vision-unsupported probe state", () => {
    renderPanel({ ok: false, model: "text-model", reason: "vision_unsupported" });
    expect(screen.getByTestId("ai-vision-test-failed").textContent).toMatch(
      /does not accept photos/,
    );
    expect(screen.getByTestId("ai-vision-test-failed").textContent).toMatch(
      /fill in equipment fields manually/,
    );
  });
});
