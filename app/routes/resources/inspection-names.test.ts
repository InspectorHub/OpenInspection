// @vitest-environment node
/**
 * #515 — the inspection-names resource route resolves held-back ids to
 * property addresses (+ client) for the import result. An id the caller may
 * not see, or one with no address, resolves to no name — the row keeps
 * showing its id — and one bad id never fails the whole lookup.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const getInspection = vi.fn();

vi.mock("~/lib/session.server", () => ({ getToken: vi.fn(async () => "tok-123") }));
vi.mock("~/lib/api-client.server", () => ({
  createApi: vi.fn(() => ({ inspections: { ":id": { $get: getInspection } } })),
}));

import { loader } from "./inspection-names";

type LoaderArgs = Parameters<typeof loader>[0];

const jsonRes = (body: unknown, ok = true, status = ok ? 200 : 404) =>
  ({ ok, status, json: async () => body }) as unknown as Response;

const loaderArgs = (url: string): LoaderArgs =>
  ({ request: new Request(url), context: {} as never, params: {} }) as unknown as LoaderArgs;

const inspectionBody = (address: string, clientName: string | null) => ({
  success: true,
  data: { inspection: { propertyAddress: address, clientName } },
});

beforeEach(() => {
  getInspection.mockReset();
});

describe("inspection-names resource route (#515)", () => {
  it("resolves each id to address — client, and skips the ones it cannot see", async () => {
    getInspection.mockImplementation(({ param }: { param: { id: string } }) => {
      if (param.id === "insp-1") return Promise.resolve(jsonRes(inspectionBody("123 Main St", "Jane Doe")));
      return Promise.resolve(jsonRes({ success: false }, false, 404));
    });
    const data = await loader(loaderArgs("http://app.example.com/resources/inspection-names?ids=insp-1,insp-2"));
    expect(data.names).toEqual([{ id: "insp-1", label: "123 Main St — Jane Doe" }]);
  });

  it("returns the bare address when no client is recorded", async () => {
    getInspection.mockResolvedValue(jsonRes(inspectionBody("456 Oak Ave", null)));
    const data = await loader(loaderArgs("http://app.example.com/resources/inspection-names?ids=insp-9"));
    expect(data.names).toEqual([{ id: "insp-9", label: "456 Oak Ave" }]);
  });

  it("returns nothing with no ids, and never asks the API", async () => {
    const data = await loader(loaderArgs("http://app.example.com/resources/inspection-names"));
    expect(data.names).toEqual([]);
    expect(getInspection).not.toHaveBeenCalled();
  });

  it("caps the lookup at 50 ids", async () => {
    getInspection.mockResolvedValue(jsonRes(inspectionBody("1 Way", null)));
    const ids = Array.from({ length: 60 }, (_, i) => `insp-${i}`).join(",");
    const data = await loader(loaderArgs(`http://app.example.com/resources/inspection-names?ids=${ids}`));
    expect(getInspection).toHaveBeenCalledTimes(50);
    expect(data.names).toHaveLength(50);
  });
});
