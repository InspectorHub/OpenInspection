// @vitest-environment node
/**
 * #499 — the calendar loader reads the viewed month from `?month=` and
 * fetches that month plus one month either side, so paging beyond the
 * initial window refetches instead of rendering a false-empty grid.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

const seam = vi.hoisted(() => ({
    itemsQuery: null as Record<string, string> | null,
}));

const json = (data: unknown) =>
    Promise.resolve({ ok: true, json: async () => ({ data }) });

vi.mock("~/lib/session.server", () => ({ requireToken: vi.fn().mockResolvedValue("tok") }));
vi.mock("~/lib/api-client.server", () => ({
    createApi: () => ({
        auth: {
            me: { $get: () => json({ user: { id: "u1", role: "inspector" } }) },
        },
        admin: { members: { $get: () => json([]) } },
        calendar: {
            items: {
                $get: (args: { query: Record<string, string> }) => {
                    seam.itemsQuery = args.query;
                    return json({ items: [] });
                },
            },
        },
    }),
}));

import { loader } from "~/routes/calendar.loader.server";
import { routeArgs } from "../../tests/helpers/route-args";

const CONTEXT = {} as Parameters<typeof loader>[0]["context"];
const run = (url: string) =>
    loader(routeArgs(new Request(url), { context: CONTEXT, params: {} }) as never) as Promise<{
        month: string;
    }>;

beforeEach(() => {
    seam.itemsQuery = null;
});

describe("calendar loader month window (#499)", () => {
    it("fetches the viewed month plus one month either side", async () => {
        const out = await run("http://localhost/calendar?month=2026-09");
        expect(out.month).toBe("2026-09");
        expect(seam.itemsQuery?.start).toBe(new Date(2026, 7, 1).toISOString());
        expect(seam.itemsQuery?.end).toBe(new Date(2026, 10, 0).toISOString());
    });

    it("defaults to the current month with no param", async () => {
        const now = new Date();
        const out = await run("http://localhost/calendar");
        expect(out.month).toBe(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`);
        expect(seam.itemsQuery?.start).toBe(new Date(now.getFullYear(), now.getMonth() - 1, 1).toISOString());
        expect(seam.itemsQuery?.end).toBe(new Date(now.getFullYear(), now.getMonth() + 2, 0).toISOString());
    });

    it("falls back to the current month for a malformed param", async () => {
        const now = new Date();
        const out = await run("http://localhost/calendar?month=2026-13");
        expect(out.month).toBe(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`);
        expect(seam.itemsQuery?.start).toBe(new Date(now.getFullYear(), now.getMonth() - 1, 1).toISOString());
    });
});
