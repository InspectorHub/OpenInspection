/**
 * <SummaryOnlyHalf> — #558, the standalone summary PDF render: ONLY the
 * summary page, the same variant the report's first page shows.
 *
 * <ReportView> renders this instead of the full <ReportHalf> when the
 * headless PDF renderer asks for `?summary=1&print=1` — `renderAndStore`
 * appends `&summary=1` for a `type=summary` render and
 * `generatePdfFromUrl` appends `&print=1` — and the template opts in to a
 * summary page. On screen `?summary=1` keeps its existing meaning (the
 * Summary filter chip selected); printMode is what makes it a render
 * instruction, so the web report never takes this path.
 *
 * The two mounts below are the SAME two lines as the report's first-page
 * mount in <ReportView> — same conditions, same variant precedence (NC
 * wins when both opt-ins are on) — so the standalone summary can never
 * disagree with the first page. Keep them identical.
 *
 * The translated half renders nothing: the NC variant is English-only by
 * statute, and a translated duplicate of the generic page would make the
 * one-page summary two pages. The summary PDF is the report's first page
 * as a standalone document — one page, English.
 *
 * When neither template opt-in is on this component is never mounted:
 * <ReportHalf> falls back to the full report then, exactly as the summary
 * render did before this change — the publish pipeline pre-renders a
 * summary row for every report, and a blank page would be worse than the
 * full report.
 */
import { SummaryPage } from "./SummaryPage";
import { ReportHalfScope } from "./report-half-scope";
import { brandTokens } from "~/lib/brand";
import { presetTokens } from "~/lib/report-style/preset-tokens";
import type { ReportViewProps } from "./report-view-props";

/** Whether the template opts in to a summary page at all — the same flags
 *  the first-page mount in <ReportView> and the Summary PDF button gate on,
 *  so the page, the button and the standalone render can never disagree
 *  about whether a summary exists. */
export function hasSummaryPage(data: Pick<ReportViewProps, "ncSummary" | "summaryPage">): boolean {
  return Boolean(data.ncSummary?.enabled || data.summaryPage?.enabled);
}

/**
 * Whether this render is the standalone summary PDF: the headless renderer
 * asks for `?summary=1&print=1` — `renderAndStore` appends `&summary=1`
 * for a `type=summary` render and `generatePdfFromUrl` appends `&print=1`
 * — and the loader turns `?summary=1` into initialFilter "summary". In
 * print mode that pair means "the summary page alone". On screen
 * `?summary=1` keeps its existing meaning (the Summary filter chip
 * selected); printMode is what makes it a render instruction. Without
 * either opt-in there is no summary page to render alone, so the render
 * falls back to the full report.
 */
export function isSummaryOnlyRender(
  data: Pick<ReportViewProps, "printMode" | "initialFilter" | "ncSummary" | "summaryPage">,
): boolean {
  return data.printMode && data.initialFilter === "summary" && hasSummaryPage(data);
}

export function SummaryOnlyHalf({
  data,
  showingTranslation,
  forcedHalf,
}: {
  data: ReportViewProps;
  showingTranslation: boolean;
  forcedHalf?: "en" | "translated";
}) {
  // The translated half has no summary-only render: see the header comment.
  if (forcedHalf === "translated") return null;
  return (
    <ReportHalfScope anchorPrefix="" showingTranslation={showingTranslation}>
      <div
        className={`${data.showStandaloneChrome ? "min-h-screen bg-ih-bg-card" : ""}`.trim() || undefined}
        /* Which half this is, named on the element rather than inferred from
           position — the same convention as <ReportHalf>. */
        data-report-half={forcedHalf ? "en" : undefined}
        data-report-profile={data.styleProfile?.id || undefined}
        style={{ ...brandTokens(data.brand.primaryColor), ...presetTokens(data.styleProfile?.tokens) }}
      >
        {data.ncSummary?.enabled && !showingTranslation && (
          <SummaryPage sections={data.sections} variant="nc" statement={data.ncSummary.statement} />
        )}
        {!data.ncSummary?.enabled && data.summaryPage?.enabled && (
          <SummaryPage sections={data.sections} variant="generic" />
        )}
      </div>
    </ReportHalfScope>
  );
}
