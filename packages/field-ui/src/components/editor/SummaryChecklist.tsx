import { useState } from "react";
import { Icon, Button } from "@core/shared-ui";
import type { SummaryCheckResult, SummaryCheckRow } from "../../shared/summary-check";
import { m } from "../../i18n";

/**
 * Rating-model scheme v11.6, §4 — the publish checklist, rendered once and
 * shared by the editor's PublishGateModal and the Hub's PublishReportModal,
 * so the two lists cannot drift. Pending rows first: a defect-rated item
 * with no included driving defect comment. Then the expandable ignored
 * row ("Plus M ignored") — ignored items are visible, never hidden. A row's
 * button jumps to the item ([Add a defect note] for a no-comment row,
 * [Check category] for a category row); re-entering publish recomputes
 * readiness, so a fixed item drops out of the list. NC inspections render
 * the section in warning style with the statute citation
 * (G.S. 143-151.58(a1)); the list still never blocks publishing.
 */
export function SummaryChecklist({
    summary,
    nc,
    onJump,
    sectionTitle,
    testIdPrefix = "summary-check",
}: {
    summary: SummaryCheckResult;
    nc?: boolean;
    onJump: (row: SummaryCheckRow) => void;
    /** Editor only — resolves a section id to its title. The Hub has no
     *  section list at hand, so its rows show the item label alone. */
    sectionTitle?: (sectionId: string) => string;
    testIdPrefix?: string;
}) {
    const [ignoredOpen, setIgnoredOpen] = useState(false);
    const pending = summary.pending;
    const ignored = summary.ignored;
    if (pending.length === 0 && ignored.length === 0) return null;

    const kindLine = (row: SummaryCheckRow) => {
        if (row.kind === "category") {
            return row.categoryName
                ? m.editor_summary_row_category_named({ category: row.categoryName })
                : m.editor_summary_row_category();
        }
        if (row.kind === "monitor") return m.editor_summary_row_monitor();
        return m.editor_summary_row_no_comment();
    };
    const jumpLabel = (row: SummaryCheckRow) => {
        if (row.kind === "category") return m.editor_summary_row_category();
        if (row.kind === "monitor") return m.editor_gate_jump();
        return m.editor_summary_row_no_comment();
    };
    const renderRow = (row: SummaryCheckRow) => {
        const section = sectionTitle?.(row.sectionId) ?? "";
        return (
            <li
                key={`${row.sectionId}:${row.itemId}`}
                data-testid={`${testIdPrefix}-row`}
                className="px-5 py-3 flex items-start gap-3 hover:bg-ih-bg-muted"
            >
                <span
                    aria-hidden="true"
                    className="mt-1 inline-block w-2 h-2 rounded-full shrink-0 bg-ih-watch-fg"
                />
                <div className="flex-1 min-w-0">
                    <div className="text-[11px] uppercase tracking-[0.1em] text-ih-fg-3">
                        {section ? `${section} › ${row.label}` : row.label}
                    </div>
                    <div className="text-[13px] font-bold">{kindLine(row)}</div>
                    {row.excluded && (
                        <div className="mt-1 text-[12px] text-ih-fg-3">
                            {m.editor_summary_row_excluded()}
                        </div>
                    )}
                </div>
                <Button
                    variant="primary"
                    size="sm"
                    onClick={() => onJump(row)}
                >
                    {jumpLabel(row)} <Icon name="arrowR" size={13} />
                </Button>
            </li>
        );
    };

    return (
        <div data-testid={testIdPrefix}>
            <div
                className={`px-5 py-2 text-[11px] font-bold uppercase tracking-[0.1em] border-y border-ih-border ${
                    nc ? "bg-ih-watch-bg text-ih-watch-fg" : "bg-ih-bg-muted text-ih-fg-2"
                }`}
            >
                {m.editor_gate_summary_heading()}
            </div>
            {nc && (
                <p className="px-5 pt-2 text-[12px] text-ih-watch-fg">
                    {m.editor_gate_summary_nc()}
                </p>
            )}
            {pending.length > 0 && (
                <ul className="divide-y divide-ih-border">
                    {pending.map(renderRow)}
                </ul>
            )}
            {ignored.length > 0 && (
                <div className="border-t border-ih-border">
                    <button
                        type="button"
                        data-testid={`${testIdPrefix}-ignored-toggle`}
                        aria-expanded={ignoredOpen}
                        onClick={() => setIgnoredOpen((v) => !v)}
                        className="w-full px-5 py-2 text-left text-[12px] font-bold text-ih-fg-3 hover:bg-ih-bg-muted"
                    >
                        {m.editor_gate_summary_ignored({ count: ignored.length })}
                    </button>
                    {ignoredOpen && (
                        <ul className="divide-y divide-ih-border border-t border-ih-border">
                            {ignored.map(renderRow)}
                        </ul>
                    )}
                </div>
            )}
        </div>
    );
}
