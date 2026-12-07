// @vitest-environment happy-dom
/**
 * #495 — the library management page had severity tabs + pagination and no
 * text search at all. The loader forwards `?q=` to the admin comments API
 * as `search`, and the page renders a debounced search box over the list.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { createRoutesStub } from "react-router";

const getComments = vi.fn();
const getContractorTypes = vi.fn();

vi.mock("~/lib/session.server", () => ({ requireToken: vi.fn(async () => "tok-123") }));
vi.mock("~/lib/api-client.server", () => ({
  createApi: vi.fn(() => ({
    admin: { comments: { $get: getComments } },
    contractorTypes: { index: { $get: getContractorTypes } },
  })),
}));

import CommentsPage, { loader } from "./comments";

type LoaderArgs = Parameters<typeof loader>[0];

const jsonRes = (body: unknown, ok = true, status = ok ? 200 : 500) =>
  ({ ok, status, json: async () => body }) as unknown as Response;

const loaderArgs = (url: string): LoaderArgs =>
  ({ request: new Request(url), context: {} as never, params: {} }) as unknown as LoaderArgs;

const COMMENTS = [
  { id: "c1", text: "Cracked flue tile observed at the chimney crown.", severity: "significant" as const, section: "Chimney" },
  { id: "c2", text: "Downspout discharges against the foundation.", severity: "marginal" as const, section: "Exterior" },
];

beforeEach(() => {
  getComments.mockReset().mockResolvedValue(jsonRes({ data: COMMENTS, meta: { total: 2, page: 1, pageSize: 50, totalPages: 1 } }));
  getContractorTypes.mockReset().mockResolvedValue(jsonRes({ data: [] }));
});

afterEach(cleanup);

describe("/library/comments — text search (#495)", () => {
  it("forwards ?q= to the API as search", async () => {
    const data = await loader(loaderArgs("http://app.example.com/library/comments?q=flue")) as { q: string };
    expect(getComments).toHaveBeenCalledTimes(1);
    expect(getComments).toHaveBeenCalledWith({ query: expect.objectContaining({ search: "flue" }) });
    expect(data.q).toBe("flue");
  });

  it("sends no search param without ?q=", async () => {
    await loader(loaderArgs("http://app.example.com/library/comments"));
    const query = (getComments.mock.calls[0]?.[0] as { query: Record<string, string> }).query;
    expect(query).not.toHaveProperty("search");
  });

  it("combines the search with the severity filter", async () => {
    await loader(loaderArgs("http://app.example.com/library/comments?severity=significant&q=flue"));
    expect(getComments).toHaveBeenCalledWith({
      query: expect.objectContaining({ search: "flue", severity: "significant" }),
    });
  });

  it("renders the search box pre-filled from ?q=", async () => {
    const Stub = createRoutesStub([
      {
        path: "/library/comments",
        Component: CommentsPage,
        loader: () => ({
          comments: COMMENTS,
          meta: { total: 2, page: 1, pageSize: 50, totalPages: 1 },
          contractorTypes: [],
          loadFailed: false,
          q: "flue",
        }),
      },
    ]);
    render(<Stub initialEntries={["/library/comments?q=flue"]} />);
    const box = await screen.findByRole("searchbox", { name: "Search the comment library" });
    expect((box as HTMLInputElement).value).toBe("flue");
  });
});
