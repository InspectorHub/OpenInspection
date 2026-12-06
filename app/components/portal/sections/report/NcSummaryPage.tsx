/**
 * <NcSummaryPage> — #479, the NC summary page (G.S. 143-151.58(a1)).
 *
 * A separate FIRST page of the report (digital + PDF — the PDF renders this
 * same component), built ONLY from defect categories with `drivesSummary:
 * true` (#488 model): rating only scores, the summary only looks at defect
 * categories. Defect-rated items with no defect comment are not listed —
 * there is nothing to describe — and the §4 publish checklist already flags
 * them pre-publish.
 *
 * Warning style mirrors the §4 summary checklist (`SummaryChecklist.tsx`,
 * `nc` prop): the heading strip in `bg-ih-watch-bg` / `text-ih-watch-fg`
 * with the statute citation. The page never blocks publishing.
 *
 * The statement is tenant free text, rendered verbatim, never translated.
 * NULL (not configured) renders the verbatim statute text below as the
 * default — that text is a legal constant, not an i18n key, and must not be
 * altered a word. The page renders only in the English half: the English
 * record carries the legal page, and the courtesy-translation half omits it.
 */
import { DefectCategoryChip } from "@core/field-ui/components/editor-shared/DefectCategoryChip";
import { m } from "~/paraglide/messages";
import { ncSummaryDefects, type NcSummaryDefect } from "~/lib/report-helpers";
import {
  PRINT_CARD_CLASS,
  PRINT_PAGE_BREAK_AFTER_CLASS,
  type ReportSection,
} from "./types";

/**
 * The verbatim NC statement (G.S. 143-151.58(a1)), verified against ncleg.gov,
 * Chapter 143, Article 9F. Rendered when the company has not configured its
 * own wording. Do NOT alter a word.
 */
export const NC_SUMMARY_DEFAULT_STATEMENT =
  "This summary page is not the entire report. The complete report may include additional information of interest or concern to you. It is strongly recommended that you promptly read the complete report. For information regarding the negotiability of any item in this report under the real estate purchase contract, contact your North Carolina real estate agent or an attorney.";

export function NcSummaryPage({
  sections,
  statement,
}: {
  sections: ReportSection[];
  /** Company-configured statement, or null when not configured. */
  statement: string | null;
}) {
  const defects = ncSummaryDefects(sections);
  const groups: Array<{ sectionId: string; sectionTitle: string; defects: NcSummaryDefect[] }> = [];
  for (const d of defects) {
    const last = groups[groups.length - 1];
    if (last && last.sectionId === d.sectionId) {
      last.defects.push(d);
    } else {
      groups.push({ sectionId: d.sectionId, sectionTitle: d.sectionTitle, defects: [d] });
    }
  }
  const text = statement?.trim() ? statement : NC_SUMMARY_DEFAULT_STATEMENT;

  return (
    <section
      data-testid="nc-summary-page"
      aria-label={m.report_view_nc_heading()}
      className={`max-w-4xl mx-auto px-4 sm:px-6 ${PRINT_PAGE_BREAK_AFTER_CLASS}`}
    >
      <div className="rounded-lg border border-ih-watch overflow-hidden">
        <div className="px-5 py-2 bg-ih-watch-bg text-ih-watch-fg">
          <h2 className="text-[11px] font-bold uppercase tracking-[0.1em]">
            {m.report_view_nc_heading()}
          </h2>
        </div>
        <p className="px-5 pt-3 text-[12px] font-bold text-ih-watch-fg">
          {m.report_view_nc_citation()}
        </p>
        <blockquote className="px-5 pt-2 text-[13px] leading-relaxed text-ih-fg-1">
          {text}
        </blockquote>
        {groups.length === 0 ? (
          <p data-testid="nc-summary-page-all-clear" className="px-5 py-4 text-[13px] text-ih-fg-2">
            {m.report_view_nc_all_clear()}
          </p>
        ) : (
          <div className="px-5 py-4 space-y-4">
            {groups.map((group) => (
              <div key={group.sectionId} className={PRINT_CARD_CLASS}>
                <h3 className="text-[11px] font-bold uppercase tracking-[0.1em] text-ih-fg-2">
                  {group.sectionTitle}
                </h3>
                <ul className="mt-2 space-y-3">
                  {group.defects.map((d) => (
                    <li key={`${d.itemId}:${d.comment}`} className="rounded-md border border-ih-border bg-ih-bg-app/60 px-3 py-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[13px] font-bold text-ih-fg-1">{d.itemLabel}</span>
                        {d.category && (
                          <DefectCategoryChip category={d.category} color={d.categoryColor} />
                        )}
                      </div>
                      <p className="text-[13px] text-ih-fg-3 mt-1 leading-relaxed">{d.comment}</p>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
