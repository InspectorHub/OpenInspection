// @vitest-environment happy-dom
// #558 — the standalone summary PDF render: in print mode with
// `?summary=1` (initialFilter "summary") the report renders ONLY the
// summary page — the same variant its first page shows — and nothing else.
//
// These assert what the headless renderer SEES, by rendering <ReportView>
// with the loader payload a `?summary=1&print=1` render produces. The
// negative controls matter as much as the positives: the full report must
// still render when either half of the pair is missing (no printMode, no
// summary filter, no opt-in), and the translated half must not duplicate
// the page.
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { createRoutesStub } from "react-router";
import { ReportView, reportViewProps } from "./ReportView";
import { hasSummaryPage, isSummaryOnlyRender } from "./report/SummaryOnlyHalf";
import { EMPTY_BRAND } from "~/lib/brand";
import type { ReportSection } from "./report/types";

afterEach(cleanup);

type ReportLoaderData = Parameters<typeof reportViewProps>[0];

function sectionsWithDefect(): ReportSection[] {
  return [
    {
      id: "s1",
      title: "Roof",
      defectCount: 1,
      items: [
        {
          id: "roof-covering",
          label: "Roof covering",
          rating: "Defect",
          ratingColor: "#ef4444",
          ratingLabel: "Defect",
          severityBucket: "defect",
          notes: null,
          photos: [],
          resolvedTabs: {
            defects: [
              {
                id: "d1",
                title: "Damaged shingles",
                included: true,
                effectiveComment: "Flashing torn",
                effectiveCategory: "Safety",
              },
            ],
          },
        },
      ],
    },
  ] as ReportSection[];
}

// <ReportView>'s tail (disclosure control) calls useFetcher, so the full
// report only renders inside a data router. The summary-only cases never
// reach the tail, but every case goes through the same stub so a refactor
// that moves a fetcher into the summary path still fails here.
function renderReport(loader: Partial<ReportLoaderData>) {
  const props = reportViewProps({
    inspectionId: "insp-1",
    address: "1 Main St",
    date: "2026-06-01",
    inspectorName: "Jane Doe",
    brand: EMPTY_BRAND,
    sections: sectionsWithDefect(),
    stats: { total: 1, satisfactory: 0, monitor: 0, defect: 1 },
    ...loader,
  } as ReportLoaderData);
  const Stub = createRoutesStub([{ path: "/", Component: () => <ReportView {...props} /> }]);
  return render(<Stub initialEntries={["/"]} />);
}

const COURTESY = {
  locale: "es-419",
  segments: [],
  paths: [],
  notice: { locale: "es-419", title: "T", text: "X", authoritative: false, version: 1 },
  generatedAt: 0,
};

describe("standalone summary render (#558)", () => {
  it("print + summary filter + generic opt-in renders ONLY the generic summary page", () => {
    const { container } = renderReport({
      printMode: true,
      initialFilter: "summary",
      summaryPage: { enabled: true },
    });
    expect(screen.getByTestId("summary-page")).toBeTruthy();
    expect(screen.getByText("Flashing torn")).toBeTruthy();
    // Nothing else of the report: no body, no filter chips, no export bar.
    expect(container.querySelector("[data-report-body]")).toBeNull();
    expect(screen.queryByText("All", { exact: true })).toBeNull();
    expect(screen.queryByText("Download PDF")).toBeNull();
    expect(screen.queryByText("Summary PDF")).toBeNull();
  });

  it("print + summary filter + NC opt-in renders ONLY the NC variant, with citation", () => {
    renderReport({
      printMode: true,
      initialFilter: "summary",
      ncSummary: { enabled: true, statement: null },
    });
    expect(screen.getByTestId("nc-summary-page")).toBeTruthy();
    expect(screen.queryByTestId("summary-page")).toBeNull();
    expect(screen.getByText("North Carolina — G.S. 143-151.58(a1)")).toBeTruthy();
  });

  it("both opt-ins on: NC wins in the standalone render too", () => {
    renderReport({
      printMode: true,
      initialFilter: "summary",
      ncSummary: { enabled: true, statement: null },
      summaryPage: { enabled: true },
    });
    expect(screen.getByTestId("nc-summary-page")).toBeTruthy();
    expect(screen.queryByTestId("summary-page")).toBeNull();
  });

  it("a courtesy translation does not duplicate the page: exactly one summary page", () => {
    renderReport({
      printMode: true,
      initialFilter: "summary",
      summaryPage: { enabled: true },
      courtesyTranslation: COURTESY,
    });
    // Without the single-half rule the generic page renders in BOTH halves.
    expect(screen.getAllByTestId("summary-page")).toHaveLength(1);
  });

  it("no opt-in: the summary render falls back to the full report, as before", () => {
    const { container } = renderReport({ printMode: true, initialFilter: "summary" });
    expect(screen.queryByTestId("summary-page")).toBeNull();
    expect(screen.queryByTestId("nc-summary-page")).toBeNull();
    expect(container.querySelector("[data-report-body]")).not.toBeNull();
    // The full report carries the export bar; the summary-only render does not.
    expect(screen.getByText("Download PDF")).toBeTruthy();
  });

  it("on screen (?summary=1 without print) the full report still renders", () => {
    const { container } = renderReport({
      printMode: false,
      initialFilter: "summary",
      summaryPage: { enabled: true },
    });
    expect(screen.getByTestId("summary-page")).toBeTruthy();
    expect(container.querySelector("[data-report-body]")).not.toBeNull();
  });

  it("print mode without the summary filter still renders the full report", () => {
    const { container } = renderReport({
      printMode: true,
      initialFilter: "all",
      summaryPage: { enabled: true },
    });
    expect(screen.getByTestId("summary-page")).toBeTruthy();
    expect(container.querySelector("[data-report-body]")).not.toBeNull();
  });
});

describe("summary predicates (#558)", () => {
  it("hasSummaryPage is true when either opt-in is on, false otherwise", () => {
    expect(hasSummaryPage({ ncSummary: { enabled: true, statement: null } })).toBe(true);
    expect(hasSummaryPage({ summaryPage: { enabled: true } })).toBe(true);
    expect(
      hasSummaryPage({ ncSummary: { enabled: true, statement: null }, summaryPage: { enabled: true } }),
    ).toBe(true);
    expect(hasSummaryPage({ ncSummary: { enabled: false, statement: null } })).toBe(false);
    expect(hasSummaryPage({ summaryPage: { enabled: false } })).toBe(false);
    expect(hasSummaryPage({})).toBe(false);
  });

  it("isSummaryOnlyRender needs printMode AND the summary filter AND a summary page", () => {
    const base = { printMode: true, initialFilter: "summary" as const, summaryPage: { enabled: true } };
    expect(isSummaryOnlyRender(base)).toBe(true);
    expect(isSummaryOnlyRender({ ...base, printMode: false })).toBe(false);
    expect(isSummaryOnlyRender({ ...base, initialFilter: "all" })).toBe(false);
    expect(isSummaryOnlyRender({ ...base, summaryPage: { enabled: false } })).toBe(false);
  });
});
