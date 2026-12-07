// @vitest-environment happy-dom
/**
 * #507 — a client whose report is held for payment/agreement gets a way
 * forward on the direct report link, not a dead end.
 *
 * The CTA comes from the server's own gate payload (`reportGate`); the
 * component computes nothing. When the gate cannot be resolved the link
 * falls back to the portal overview, which names the gate and its next
 * step inline. The other branches keep their previous behavior — the held
 * branch is the only one that gains an action.
 */
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ReportUnavailable } from "./ReportUnavailable";
import { EMPTY_BRAND } from "~/lib/brand";

const BRAND = { ...EMPTY_BRAND, companyName: "Acme Inspections" };

describe("ReportUnavailable held state (#507)", () => {
    it("renders the server gate's CTA (pay invoice)", () => {
        render(
            <ReportUnavailable
                error="x"
                notPublished={false}
                reportHeld
                reportGate={{ actionUrl: "/invoice/insp-1", actionLabel: "Pay invoice" }}
                tenant="acme"
                inspectionId="insp-1"
                brand={BRAND}
            />,
        );
        const link = screen.getByRole("link", { name: "Pay invoice" });
        expect(link.getAttribute("href")).toBe("/invoice/insp-1");
    });

    it("renders the server gate's CTA (sign agreement)", () => {
        render(
            <ReportUnavailable
                error="x"
                notPublished={false}
                reportHeld
                reportGate={{ actionUrl: "/agreements/sign/acme/tok", actionLabel: "Sign agreement" }}
                tenant="acme"
                inspectionId="insp-1"
                brand={BRAND}
            />,
        );
        expect(screen.getByRole("link", { name: "Sign agreement" }).getAttribute("href")).toBe(
            "/agreements/sign/acme/tok",
        );
    });

    it("falls back to the portal overview when the gate cannot be resolved", () => {
        render(
            <ReportUnavailable
                error="x"
                notPublished={false}
                reportHeld
                reportGate={null}
                tenant="acme"
                inspectionId="insp-1"
                token="tok-123"
                brand={BRAND}
            />,
        );
        const link = screen.getByRole("link", { name: /outstanding/i });
        expect(link.getAttribute("href")).toBe("/portal/acme/i/insp-1?section=overview&token=tok-123");
    });

    it("falls back to the overview without a token when the reader has none", () => {
        render(
            <ReportUnavailable
                error="x"
                notPublished={false}
                reportHeld
                reportGate={null}
                tenant="acme"
                inspectionId="insp-1"
                brand={BRAND}
            />,
        );
        expect(screen.getByRole("link", { name: /outstanding/i }).getAttribute("href")).toBe(
            "/portal/acme/i/insp-1?section=overview",
        );
    });

    // NEGATIVE CONTROL: a held report with no way to build any link renders
    // the message with no action — a component that linked to a bare "#"
    // would pass the tests above and strand the reader.
    it("renders no action when neither gate nor location is known", () => {
        render(
            <ReportUnavailable error="x" notPublished={false} reportHeld brand={BRAND} />,
        );
        expect(screen.queryByRole("link")).toBeNull();
        expect(screen.getByText(/on hold/i)).toBeTruthy();
    });

    it("the not-published branch still has no action", () => {
        render(
            <ReportUnavailable error="x" notPublished reportHeld={false} brand={BRAND} />,
        );
        expect(screen.queryByRole("link")).toBeNull();
    });
});
