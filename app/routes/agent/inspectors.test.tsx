// @vitest-environment happy-dom
/**
 * The copy-booking-link button must hand out this deployment's own address.
 * A self-hosted deployment copying a hosted-service link sends its agents'
 * clients to somebody else's workspace, so the URL is built on the page
 * origin, like every other booking link in the app.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, fireEvent, cleanup } from "@testing-library/react";
import { createRoutesStub } from "react-router";

vi.mock("~/lib/session.server", () => ({
  requireToken: vi.fn(async () => "tok-test"),
}));
vi.mock("~/lib/api-client.server", () => ({
  createApi: vi.fn(() => ({
    agent: { inspectors: { $get: vi.fn(async () => ({ ok: true, json: async () => ({ data: [] }) })) } },
  })),
}));

import AgentInspectorsPage from "~/routes/agent/inspectors";

afterEach(cleanup);

describe("agent inspectors booking link", () => {
  it("copies a booking link on this deployment's own origin", async () => {
    const writeText = vi.fn(async (_url: string) => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const Stub = createRoutesStub([
      {
        path: "/agent/inspectors",
        Component: AgentInspectorsPage,
        loader: () => ({
          inspectors: [{
            inspectorName: "Pat Inspector",
            inspectorSlug: "pat",
            inspectorPhotoUrl: null,
            tenantName: "Acme Inspections",
            tenantSlug: "acme",
          }],
          loadFailed: false,
        }),
      },
    ]);
    const { findByRole } = render(<Stub initialEntries={["/agent/inspectors"]} />);
    fireEvent.click(await findByRole("button"));
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/book/acme/pat`);
    expect(writeText.mock.calls[0]?.[0]).not.toContain("inspectorhub.io");
  });
});
