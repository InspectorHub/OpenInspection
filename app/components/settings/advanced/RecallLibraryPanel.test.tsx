// @vitest-environment happy-dom
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";

// The panel formats dates in the viewer's zone/shape (chrome resolution),
// which reads the session context through the router — absent here.
vi.mock("~/hooks/useSessionContext", () => ({
    useDisplayTimeZone: () => "UTC",
    useChromeDateTimeFormat: () => ({ locale: "en-US", dateFormat: "us", timeFormat: "12h" }),
}));

import { RecallLibraryPanel, type RecallLibraryData } from "./RecallLibraryPanel";

afterEach(cleanup);

const DATA: RecallLibraryData = {
    cpsc: {
        source: "cpsc", attribution: null, lastSuccessAt: "2027-01-02T00:00:00.000Z",
        recordCount: 332, lastError: null, syncing: false, stale: false, feedbackCount: 2,
    },
    healthCanada: {
        source: "health_canada",
        attribution: "Contains information licensed under the Open Government Licence – Canada.",
        lastSuccessAt: null, recordCount: 0, lastError: null,
        syncing: false, stale: true, feedbackCount: 0,
    },
    feedback: [{
        recallId: "cpsc:42", source: "cpsc", title: "Acme dishwasher recall",
        dismissals: 2, models: ["DW100", "DW200"], lastDismissedAt: "2027-01-01T00:00:00.000Z",
    }],
};

describe("RecallLibraryPanel", () => {
    it("shows both sources, the OGL attribution, and aggregated feedback", () => {
        render(<RecallLibraryPanel data={DATA} />);
        expect(screen.getByText(/CPSC \(United States\)/)).toBeTruthy();
        expect(screen.getByText(/332 notices stored/)).toBeTruthy();
        expect(screen.getAllByText(/Health Canada/).length).toBeGreaterThan(0);
        expect(screen.getByText(/Not synced yet/)).toBeTruthy();
        expect(screen.getByText(/Open Government Licence – Canada/)).toBeTruthy();
        expect(screen.getByText(/Acme dishwasher recall/)).toBeTruthy();
        expect(screen.getByText(/2 reports/)).toBeTruthy();
        expect(screen.getByText(/DW100, DW200/)).toBeTruthy();
    });

    it("answers unavailable instead of inventing state when the read failed", () => {
        render(<RecallLibraryPanel data={null} />);
        expect(screen.getByText(/could not be read/)).toBeTruthy();
    });
});
