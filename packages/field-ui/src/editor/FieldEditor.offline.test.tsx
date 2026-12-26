// @vitest-environment happy-dom
/**
 * The offline-download banner's manners: a downloaded inspection gets no
 * standing banner (success is a toast), and the not-downloaded warning can
 * be dismissed for the state it was dismissed in — remembered per
 * inspection — while the download entry itself stays.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, cleanup, screen, fireEvent, act } from "@testing-library/react";
import { useEditorOffline } from "./FieldEditor.offline";
import { createEmptyEditorData, createFakeDataSource } from "../testing/fake-data-source";

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    localStorage.clear();
});
beforeEach(() => localStorage.clear());

function stubCaches(stored: string[]) {
    vi.stubGlobal("caches", {
        keys: async () => ["openinspection-user-test"],
        open: async () => ({
            match: async (url: string) => (stored.includes(url) ? new Response("x") : undefined),
        }),
    });
}

function Harness({ online = true }: { online?: boolean }) {
    const fake = createFakeDataSource({ data: createEmptyEditorData() });
    const { offlineBannerEl } = useEditorOffline({
        dataSource: {
            ...fake,
            isOnline: () => online,
            onOnlineChange: () => () => {},
        } as never,
        state: { inspection: { id: "insp-1" }, results: {} } as never,
        notify: vi.fn(),
    });
    return <div>{offlineBannerEl}</div>;
}

describe("useEditorOffline banner", () => {
    it("shows a dismissible warning when not downloaded; dismissing keeps the download entry", async () => {
        stubCaches([]);
        render(<Harness />);
        expect(await screen.findByText(/isn't downloaded for offline use yet/)).toBeTruthy();
        fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
        expect(screen.queryByText(/isn't downloaded for offline use yet/)).toBeNull();
        // The entry stays, and the dismissal is remembered for this inspection.
        expect(screen.getByRole("button", { name: "Download for offline use" })).toBeTruthy();
        expect(localStorage.getItem("oi:offline-banner-dismissed:insp-1")).toBeTruthy();
    });

    it("stays dismissed on reopen in the same state, and returns when the state changes", async () => {
        stubCaches([]);
        const first = render(<Harness />);
        fireEvent.click(await screen.findByRole("button", { name: "Dismiss" }));
        first.unmount();
        const second = render(<Harness />);
        expect(await screen.findByRole("button", { name: "Download for offline use" })).toBeTruthy();
        expect(screen.queryByText(/isn't downloaded for offline use yet/)).toBeNull();
        second.unmount();
        // Offline is a different state from the one dismissed online.
        render(<Harness online={false} />);
        expect(await screen.findByText(/isn't downloaded for offline use\./)).toBeTruthy();
    });

    it("shows no standing banner once downloaded", async () => {
        stubCaches([
            "/inspections/insp-1/edit",
            "/api/inspections/insp-1",
            "/api/inspections/insp-1/results",
        ]);
        const { container } = render(<Harness />);
        // Let the cache check land, then assert nothing is standing there.
        await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
        expect(container.querySelector('[data-testid="offline-download-state"]')).toBeNull();
        expect(screen.queryByText(/Downloaded for offline use/)).toBeNull();
    });
});
