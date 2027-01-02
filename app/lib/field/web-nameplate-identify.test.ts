import { describe, expect, it, vi } from "vitest";
import type { NameplateIdentifyInput } from "@core/field-ui/data-source-types";
import {
    NAMEPLATE_IDENTIFY_ROUTE, NAMEPLATE_IDENTIFY_UNAVAILABLE, createWebNameplateIdentify,
} from "./web-nameplate-identify";

function json(body: unknown, init: ResponseInit = {}): Response {
    return new Response(JSON.stringify(body), {
        status: 200, headers: { "content-type": "application/json" }, ...init,
    });
}

const INPUT: NameplateIdentifyInput = {
    inspectionId: "insp-1",
    itemId: "water-heater",
    photoIds: ["tenant-1/inspections/insp-1/photos/p1.jpg"],
    mode: "batch",
};

const PLATE = {
    plateId: "plate-1",
    photoIds: ["tenant-1/inspections/insp-1/photos/p1.jpg"],
    fields: {
        brand: { value: "Rheem", confidence: "high" },
        serial: {
            value: "Q231500123", confidence: "medium",
            uncertain: [{ index: 1, read: "2", alternatives: ["Z"] }],
        },
    },
    extra: [{ label: "BTU", value: "40000", confidence: "medium" }],
    printedDate: { year: 2015, month: 3, raw: "MFG 03/2015", confidence: "high" },
};

const run = (respond: () => Promise<Response>) =>
    createWebNameplateIdentify(respond as unknown as typeof fetch).run(INPUT);

describe("createWebNameplateIdentify", () => {
    it("posts photo keys (never bytes) to the resource route with the session cookie", async () => {
        const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) =>
            json({ ok: true, plates: [PLATE], readAt: "2027-01-02T00:00:00.000Z" }));
        await createWebNameplateIdentify(fetchImpl as unknown as typeof fetch).run(INPUT);
        const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe(NAMEPLATE_IDENTIFY_ROUTE);
        expect(init.method).toBe("POST");
        expect(init.credentials).toBe("include");
        expect(JSON.parse(init.body as string)).toEqual({
            inspectionId: "insp-1",
            itemId: "water-heater",
            photoKeys: ["tenant-1/inspections/insp-1/photos/p1.jpg"],
            mode: "batch",
        });
    });

    it("answers the decoded plates and read time", async () => {
        const result = await run(async () =>
            json({ ok: true, plates: [PLATE], readAt: "2027-01-02T00:00:00.000Z" }));
        expect(result).toEqual({
            ok: true, plates: [PLATE], readAt: "2027-01-02T00:00:00.000Z",
        });
    });

    it("relays the route sentence when no plate could be read", async () => {
        const result = await run(async () =>
            json({ ok: false, error: "Couldn't read a data plate." }));
        expect(result).toEqual({ ok: false, error: "Couldn't read a data plate." });
    });

    it("preserves the typed vision-unsupported reason for manual degradation", async () => {
        const result = await run(async () =>
            json({ ok: false, error: "That model does not accept photos.", reason: "vision_unsupported" }));
        expect(result).toEqual({
            ok: false, error: "That model does not accept photos.", reason: "vision_unsupported",
        });
    });

    it("fails closed on a half-decodable plate", async () => {
        const broken = {
            ...PLATE,
            fields: { brand: { value: "Rheem", confidence: "certain" } },
        };
        const result = await run(async () =>
            json({ ok: true, plates: [broken], readAt: "2027-01-02T00:00:00.000Z" }));
        expect(result).toEqual({ ok: false, error: NAMEPLATE_IDENTIFY_UNAVAILABLE });
    });

    it("fails closed on an empty plate list claiming success", async () => {
        const result = await run(async () =>
            json({ ok: true, plates: [], readAt: "2027-01-02T00:00:00.000Z" }));
        expect(result).toEqual({ ok: false, error: NAMEPLATE_IDENTIFY_UNAVAILABLE });
    });
});
