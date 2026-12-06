/**
 * <NcSummaryPage> — #479, the NC summary page (G.S. 143-151.58(a1)).
 *
 * Thin wrapper over <SummaryPage variant="nc"> (#556): the NC variant is
 * unchanged — heading + statute citation + verbatim/company statement, then
 * the driving-defect list. Kept so the existing import, the
 * `NC_SUMMARY_DEFAULT_STATEMENT` constant and the `nc-summary-page` testid
 * keep working; new code mounts <SummaryPage> directly.
 *
 * The verbatim NC statement lives in ./SummaryPage and is re-exported here.
 * It is a legal constant, not an i18n key, and must not be altered a word.
 */
import { SummaryPage, NC_SUMMARY_DEFAULT_STATEMENT } from "./SummaryPage";
import type { ReportSection } from "./types";

export { NC_SUMMARY_DEFAULT_STATEMENT };

export function NcSummaryPage({
  sections,
  statement,
}: {
  sections: ReportSection[];
  /** Company-configured statement, or null when not configured. */
  statement: string | null;
}) {
  return <SummaryPage sections={sections} variant="nc" statement={statement} />;
}
