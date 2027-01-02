import { describe, expect, it, vi } from "vitest";
import {
  EQUIPMENT_CHECK_ROUTE,
  EQUIPMENT_CHECK_UNAVAILABLE,
  EQUIPMENT_FEEDBACK_ROUTE,
  createWebEquipmentCheck,
} from "./web-equipment-check";

function json(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
    ...init,
  });
}

const INPUT = { brand: "Acme", model: "WH-50", serial: "S123" };
const NOTICE = {
  id: "n1",
  number: "26-101",
  title: "Acme Water Heaters Recalled",
  date: "2026-01-15",
  hazard: "Fire hazard",
  url: "https://www.cpsc.gov/Recalls/2026/acme",
  match: "model",
};

const run = (respond: () => Promise<Response>) =>
  createWebEquipmentCheck(respond as unknown as typeof fetch).run(INPUT);

describe("createWebEquipmentCheck", () => {
  it("posts the nameplate as JSON to the recall-check route with the session cookie", async () => {
    const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) =>
      json({ ok: true, tier: "none", dataAsOf: "2026-12-28", stale: false, notices: [] }),
    );
    await createWebEquipmentCheck(fetchImpl as unknown as typeof fetch).run(INPUT);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/equipment/recall-check");
    expect(url).toBe(EQUIPMENT_CHECK_ROUTE);
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    expect(JSON.parse(init.body as string)).toEqual(INPUT);
  });

  it("maps a full result, notices included", async () => {
    const result = await run(async () =>
      json({
        ok: true,
        tier: "recall",
        dataAsOf: "2026-12-28",
        stale: true,
        notices: [NOTICE],
      }),
    );
    expect(result).toEqual({
      ok: true,
      tier: "recall",
      dataAsOf: "2026-12-28",
      stale: true,
      notices: [NOTICE],
    });
  });

  it("accepts the house success envelope the route actually answers", async () => {
    const result = await run(async () =>
      json({ success: true, data: { tier: "recall", dataAsOf: "2026-12-29", stale: false, notices: [NOTICE] } }),
    );
    expect(result).toEqual({
      ok: true, tier: "recall", dataAsOf: "2026-12-29", stale: false, notices: [NOTICE],
    });
  });

  it("accepts a data envelope around the result", async () => {
    const result = await run(async () =>
      json({ data: { ok: true, tier: "quiet", dataAsOf: null, stale: false, notices: [] } }),
    );
    expect(result).toEqual({ ok: true, tier: "quiet", dataAsOf: null, stale: false, notices: [] });
  });

  it("fails closed on a malformed conclusion instead of quoting half of it", async () => {
    for (const body of [
      { ok: true, tier: "safe", dataAsOf: "2026-12-28", stale: false, notices: [] },
      { ok: true, tier: "recall", dataAsOf: "2026-12-28", stale: false, notices: [{ id: "n1" }] },
      { ok: true, tier: "none", dataAsOf: 42, stale: false, notices: [] },
      { ok: true, tier: "none", stale: false, notices: [] },
    ]) {
      expect(await run(async () => json(body))).toEqual({
        ok: false,
        error: EQUIPMENT_CHECK_UNAVAILABLE,
      });
    }
  });

  it("relays the route's own sentence when it refuses", async () => {
    expect(await run(async () => json({ ok: false, error: "Recall data is not ready." }))).toEqual({
      ok: false,
      error: "Recall data is not ready.",
    });
    expect(
      await run(async () => json({ error: "Forbidden" }, { status: 403 })),
    ).toEqual({ ok: false, error: "Forbidden" });
  });

  it("never rejects: a network failure and a sign-in page both answer ok false", async () => {
    expect(
      await run(async () => {
        throw new Error("offline");
      }),
    ).toEqual({ ok: false, error: "offline" });
    expect(
      await run(
        async () =>
          new Response("<html>sign in</html>", {
            status: 200,
            headers: { "content-type": "text/html" },
          }),
      ),
    ).toEqual({ ok: false, error: "Session expired" });
  });

  it("accepts a notice whose number, date and url are null, as the API schema allows", async () => {
    const notice = { ...NOTICE, number: null, date: null, url: null, hazard: null, remedy: null };
    const result = await run(async () =>
      json({ success: true, data: { tier: "recall", dataAsOf: "2026-12-29", stale: false, notices: [notice] } }),
    );
    expect(result).toEqual({
      ok: true,
      tier: "recall",
      dataAsOf: "2026-12-29",
      stale: false,
      notices: [{ id: "n1", number: null, title: NOTICE.title, date: null, url: null, match: "model" }],
    });
  });

  it("still fails closed when a nullable notice field carries the wrong type", async () => {
    for (const notice of [
      { ...NOTICE, number: 26101 },
      { ...NOTICE, date: { day: 15 } },
      { ...NOTICE, url: ["https://example.invalid"] },
    ]) {
      expect(await run(async () =>
        json({ ok: true, tier: "recall", dataAsOf: "2026-12-28", stale: false, notices: [notice] }),
      )).toEqual({ ok: false, error: EQUIPMENT_CHECK_UNAVAILABLE });
    }
  });

  it("carries notice level, reason and scope end year, and fails closed on bad ones", async () => {
    const notice = {
      ...NOTICE, level: "possible", reason: "manufacture_year_unknown", scopeEndYear: 2005,
    };
    const result = await run(async () =>
      json({ ok: true, tier: "possible", dataAsOf: "2026-12-28", stale: false, notices: [notice] }),
    );
    expect(result).toEqual({
      ok: true, tier: "possible", dataAsOf: "2026-12-28", stale: false, notices: [notice],
    });
    for (const bad of [
      { ...NOTICE, level: "maybe" },
      { ...NOTICE, reason: "because" },
      { ...NOTICE, scopeEndYear: "2005" },
    ]) {
      expect(await run(async () =>
        json({ ok: true, tier: "possible", dataAsOf: "2026-12-28", stale: false, notices: [bad] }),
      )).toEqual({ ok: false, error: EQUIPMENT_CHECK_UNAVAILABLE });
    }
  });

  it("posts a not-a-match report and answers whether it was recorded", async () => {
    const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) =>
      json({ success: true, data: { recorded: true } }),
    );
    const check = createWebEquipmentCheck(fetchImpl as unknown as typeof fetch);
    await expect(check.reportNotMatch?.({
      noticeId: "n1", brand: "Acme", model: "WH-50", serial: "S123",
    })).resolves.toBe(true);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(EQUIPMENT_FEEDBACK_ROUTE);
    expect(JSON.parse(init.body as string)).toEqual({
      noticeId: "n1", brand: "Acme", model: "WH-50", serial: "S123",
    });
    const failing = createWebEquipmentCheck((async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch);
    await expect(failing.reportNotMatch?.({
      noticeId: "n1", brand: "Acme", model: "WH-50",
    })).resolves.toBe(false);
  });
});
