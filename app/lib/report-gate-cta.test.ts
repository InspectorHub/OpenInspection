/**
 * #507 — the held report's way forward: the server's gate payload supplies
 * the CTA, and the portal overview is the fallback when it cannot be
 * resolved.
 */
import { describe, it, expect, vi } from "vitest";
import { loadReportGateCta, portalOverviewHref } from "./report-gate-cta";

function stubApi(gate: unknown, ok = true) {
    return {
        publicReport: {
            "report-gate": {
                ":tenant": {
                    ":id": {
                        $get: vi.fn(async () => ({
                            ok,
                            json: async () => ({ data: gate }),
                        })),
                    },
                },
            },
        },
    } as never;
}

describe("loadReportGateCta", () => {
    it("returns the server's action URL and label", async () => {
        const api = stubApi({ actionUrl: "/invoice/insp-1", actionLabel: "Pay invoice" });
        await expect(loadReportGateCta(api, "acme", "insp-1", "tok")).resolves.toEqual({
            actionUrl: "/invoice/insp-1",
            actionLabel: "Pay invoice",
        });
    });

    it("returns null when the report is not gated", async () => {
        await expect(loadReportGateCta(stubApi(null), "acme", "insp-1", "tok")).resolves.toBeNull();
    });

    it("returns null when the gate carries no action", async () => {
        await expect(loadReportGateCta(stubApi({ reason: "payment" }), "acme", "insp-1", "tok")).resolves.toBeNull();
    });

    it("returns null when the endpoint errors", async () => {
        await expect(loadReportGateCta(stubApi(null, false), "acme", "insp-1", "tok")).resolves.toBeNull();
    });

    it("returns null when the fetch throws", async () => {
        const api = {
            publicReport: { "report-gate": { ":tenant": { ":id": { $get: vi.fn(async () => { throw new Error("down"); }) } } } },
        } as never;
        await expect(loadReportGateCta(api, "acme", "insp-1", "tok")).resolves.toBeNull();
    });
});

describe("portalOverviewHref", () => {
    it("links the overview section", () => {
        expect(portalOverviewHref("acme", "insp-1")).toBe("/portal/acme/i/insp-1?section=overview");
    });

    it("carries the reader's token so an emailed-link arrival lands authenticated", () => {
        expect(portalOverviewHref("acme", "insp-1", "tok-123")).toBe(
            "/portal/acme/i/insp-1?section=overview&token=tok-123",
        );
    });
});
