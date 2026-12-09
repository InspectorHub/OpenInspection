/**
 * #524 — the save action must hand the client the version the server
 * actually returned. The PUT answer is `{ data: { template } }`; reading a
 * `version` one level up silently left the editor showing the version from
 * page load until a reload.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const { put, requireToken } = vi.hoisted(() => ({
    put: vi.fn(),
    requireToken: vi.fn(async () => "token"),
}));

vi.mock("~/lib/session.server", () => ({ requireToken }));
vi.mock("~/lib/api-client.server", () => ({
    createApi: vi.fn(() => ({
        inspections: { templates: { ":id": { $put: put } } },
    })),
}));

import { action } from "./template-edit.server";
import { routeArgs } from "../../tests/helpers/route-args";

const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function save() {
    const form = new FormData();
    form.append("name", "A Template");
    form.append("schema", JSON.stringify({ schemaVersion: 2, sections: [] }));
    form.append("defaultProfileId", "");
    return action(routeArgs(
        new Request("https://x/templates/t1/edit", { method: "POST", body: form }),
        { params: { id: "t1" }, context: {} as Parameters<typeof action>[0]["context"] },
    ));
}

beforeEach(() => {
    vi.clearAllMocks();
    requireToken.mockResolvedValue("token");
});

describe("template edit action — #524 version", () => {
    it("returns the version from data.data.template.version", async () => {
        put.mockResolvedValue(json({ success: true, data: { template: { version: 7 } } }));

        expect(await save()).toEqual({ ok: true, version: 7 });
    });

    it("does not invent a version when the API omits it", async () => {
        put.mockResolvedValue(json({ success: true, data: { template: {} } }));

        expect(await save()).toEqual({ ok: true, version: undefined });
    });
});
