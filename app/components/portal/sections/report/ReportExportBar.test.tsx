// @vitest-environment happy-dom
// #558 — the Summary PDF button in <ReportExportBar>: shown only when the
// template opts in to a summary page, and it downloads the summary type
// (the full button keeps downloading the full type).
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { createRoutesStub } from "react-router";
import { ReportExportBar } from "./ReportExportBar";
import type { PdfExportState } from "~/hooks/usePdfExport";

afterEach(cleanup);

const IDLE_PDF: PdfExportState = {
  generating: false,
  cooldown: 0,
  error: null,
  busy: false,
  exportPdf: async () => {},
};

function renderBar(overrides: Partial<Parameters<typeof ReportExportBar>[0]> = {}) {
  const onDownload = vi.fn();
  const props = {
    inspectionId: "insp-1",
    ownerPreview: false,
    reportTier: null,
    hasCostTables: false,
    hasSummaryPdf: true,
    pdf: IDLE_PDF,
    onDownload,
    ...overrides,
  };
  // A commercial owner mount also renders <WordExportButton>, which calls
  // useFetcher — so every case goes through a data router.
  const Stub = createRoutesStub([{ path: "/", Component: () => <ReportExportBar {...props} /> }]);
  render(<Stub initialEntries={["/"]} />);
  return { onDownload };
}

describe("ReportExportBar summary PDF button (#558)", () => {
  it("shows the Summary PDF button when a summary page exists", () => {
    renderBar({ hasSummaryPdf: true });
    expect(screen.getByText("Summary PDF")).toBeTruthy();
    expect(screen.getByText("Download PDF")).toBeTruthy();
  });

  it("hides the Summary PDF button when no summary page exists, full button stays", () => {
    renderBar({ hasSummaryPdf: false });
    expect(screen.queryByText("Summary PDF")).toBeNull();
    expect(screen.getByText("Download PDF")).toBeTruthy();
  });

  it("clicking Summary PDF downloads type summary; clicking Download PDF downloads type full", () => {
    const { onDownload } = renderBar({ hasSummaryPdf: true });
    fireEvent.click(screen.getByText("Summary PDF"));
    expect(onDownload).toHaveBeenCalledWith("summary");
    fireEvent.click(screen.getByText("Download PDF"));
    expect(onDownload).toHaveBeenCalledWith("full");
  });

  it("both buttons are aria-disabled while the shared export is busy", () => {
    renderBar({ hasSummaryPdf: true, pdf: { ...IDLE_PDF, busy: true, generating: true } });
    // The full button's label flips to "Generating…" while busy, so both
    // buttons are found by role, not by label.
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(2);
    for (const b of buttons) expect(b.getAttribute("aria-disabled")).toBe("true");
  });

  it("a commercial report with a summary page still gets the button (gated on flags, not tier)", () => {
    renderBar({ hasSummaryPdf: true, ownerPreview: true, reportTier: "full_pca", hasCostTables: false });
    expect(screen.getByText("Summary PDF")).toBeTruthy();
  });
});
