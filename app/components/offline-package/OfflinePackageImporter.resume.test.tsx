// @vitest-environment happy-dom
/**
 * Resuming an interrupted import (#516): the run's state is saved as parts
 * settle, and the page offers to send only what had not settled.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { readPackageSummary } from "@core/offline-package";
import { memoryInProgressStore, type InProgressImport } from "~/lib/offline-package-in-progress";
import { memoryLeftoverStore } from "~/lib/offline-package-leftovers";
import { makeCase } from "../../../tests/unit/helpers/offline-package-cases";
import {
    fileOf, choose, confirmImport, ok, refused, renderPage, stubNetwork, three,
} from "./importer-test-kit";

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

const package5 = makeCase({ inspections: 5, creates: [2], photos: { 0: 1, 3: 2 }, updates: { 1: 1, 2: 1 } });

function savedImport(overrides: Partial<InProgressImport> = {}): InProgressImport {
    return {
        bytes: three.zip, fileName: "export.zip", total: 3,
        imported: ["insp-0"], heldBack: [], needsAttention: [],
        skipped: 0, applied: 1, requests: 1,
        tenantId: "tenant-1", savedAt: Date.now(),
        ...overrides,
    };
}

describe("resuming an interrupted import (#516)", () => {
    it("a run saves its settled half as parts land, and clears the slot when it finishes", async () => {
        const inProgressStore = memoryInProgressStore();
        let releaseSecond: (() => void) | null = null;
        const second = new Promise<void>((resolve) => { releaseSecond = resolve; });
        const net = stubNetwork(async (call, bytes) => {
            if (call === 1) return refused(404, "NOT_FOUND", { inspectionId: "insp-1" });
            if (call === 2) {
                await second;
                return ok(bytes);
            }
            return ok(bytes);
        });
        renderPage("tenant-1", memoryLeftoverStore(), inProgressStore);
        await choose(fileOf(package5.zip));
        await confirmImport();
        // The first part settled with insp-1 held back: the snapshot holds it.
        await waitFor(() => expect(inProgressStore.slot).not.toBeNull());
        expect(inProgressStore.slot!.heldBack.map((h) => h.id)).toEqual(["insp-1"]);
        expect(inProgressStore.slot!.imported).toEqual([]);
        expect(inProgressStore.slot!.total).toBe(5);
        expect(inProgressStore.slot!.tenantId).toBe("tenant-1");
        expect(inProgressStore.slot!.fileName).toBe("export.zip");
        // The run is still going: the progress panel shows the elapsed time and the request count.
        await screen.findByTestId("offline-package-progress");
        expect(screen.getByText(/requests sent/)).toBeTruthy();
        expect(screen.getByText(/Elapsed: /)).toBeTruthy();
        // Let the rest finish: the slot is cleared and the result covers all five.
        await act(async () => { releaseSecond!(); });
        await screen.findByTestId("offline-package-result");
        expect(inProgressStore.slot).toBeNull();
        expect(net.requests).toHaveLength(2);
    });

    it("resume sends only the inspections that had not settled, and the result merges both halves", async () => {
        const inProgressStore = memoryInProgressStore();
        await inProgressStore.save(savedImport());
        const net = stubNetwork((_call, bytes) => ok(bytes));
        renderPage("tenant-1", memoryLeftoverStore(), inProgressStore);
        await screen.findByTestId("offline-package-in-progress");
        expect(screen.getByText(/1 of 3 inspections were already processed/)).toBeTruthy();
        await act(async () => {
            fireEvent.click(screen.getByRole("button", { name: "Resume import" }));
        });
        await screen.findByTestId("offline-package-result");
        // One request, carrying only the two inspections that had not settled.
        expect(net.requests).toHaveLength(1);
        expect(readPackageSummary(net.requests[0]!).manifest.inspections.map((row) => row.id)).toEqual(["insp-1", "insp-2"]);
        // The merged report counts all three as imported.
        const result = screen.getByTestId("offline-package-result");
        expect(within(result).getByText("Imported").nextSibling?.textContent).toBe("3");
        expect(inProgressStore.slot).toBeNull();
    });

    it("a first half that held an inspection back keeps it held back in the merged result", async () => {
        const inProgressStore = memoryInProgressStore();
        await inProgressStore.save(savedImport({
            heldBack: [{ id: "insp-1", reason: "not_found", status: 404, code: "NOT_FOUND" }],
        }));
        stubNetwork((_call, bytes) => ok(bytes));
        renderPage("tenant-1", memoryLeftoverStore(), inProgressStore);
        await screen.findByTestId("offline-package-in-progress");
        await act(async () => {
            fireEvent.click(screen.getByRole("button", { name: "Resume import" }));
        });
        await screen.findByTestId("offline-package-result");
        const result = screen.getByTestId("offline-package-result");
        expect(within(result).getByText("Imported").nextSibling?.textContent).toBe("2");
        expect(within(result).getByText("Not imported").nextSibling?.textContent).toBe("1");
    });

    it("discarding the interrupted import removes the card and the slot", async () => {
        const inProgressStore = memoryInProgressStore();
        await inProgressStore.save(savedImport());
        renderPage("tenant-1", memoryLeftoverStore(), inProgressStore);
        await screen.findByTestId("offline-package-in-progress");
        await act(async () => {
            fireEvent.click(screen.getByRole("button", { name: "Discard" }));
        });
        expect(screen.queryByTestId("offline-package-in-progress")).toBeNull();
        expect(inProgressStore.slot).toBeNull();
    });

    it("an interrupted import from another company is not offered (positive control: same company is)", async () => {
        const inProgressStore = memoryInProgressStore();
        await inProgressStore.save(savedImport({ tenantId: "tenant-2" }));
        renderPage("tenant-1", memoryLeftoverStore(), inProgressStore);
        // The file picker is there, but no resume card.
        await screen.findByText(/Choose a package/);
        expect(screen.queryByTestId("offline-package-in-progress")).toBeNull();
    });

    it("the progress panel shows a retry while a part waits to be sent again", async () => {
        let calls = 0;
        let releaseSecond: (() => void) | null = null;
        const second = new Promise<void>((resolve) => { releaseSecond = resolve; });
        const net = stubNetwork(async (_call, bytes) => {
            calls++;
            if (calls === 1) throw new TypeError("network down");
            // The retried part hangs in flight, so the retry line stays up to be read.
            if (calls === 2) await second;
            return ok(bytes);
        });
        renderPage("tenant-1", memoryLeftoverStore(), memoryInProgressStore());
        await choose(fileOf(three.zip));
        await confirmImport();
        await screen.findByTestId("offline-package-progress");
        await waitFor(() => expect(screen.getByText(/Retrying this part/)).toBeTruthy());
        expect(screen.getByText(/attempt 1 of 5/)).toBeTruthy();
        await act(async () => { releaseSecond!(); });
        await screen.findByTestId("offline-package-result");
        expect(net.requests.length).toBeGreaterThanOrEqual(2);
    });
});

describe("the estimate in the preview (#516)", () => {
    it("shows the unpacked size and the expected server work", async () => {
        renderPage();
        await choose(fileOf(three.zip));
        const preview = await screen.findByTestId("offline-package-preview");
        expect(preview.textContent).toMatch(/Unpacked size/);
        expect(preview.textContent).toMatch(/What to expect/);
        expect(preview.textContent).toMatch(/Estimated server work/);
    });
});
