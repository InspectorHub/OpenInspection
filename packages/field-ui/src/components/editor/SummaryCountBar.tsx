import { useMemo, useState } from "react";
import type { useInspectionState } from "../../hooks/useInspection";
import { computeSummaryCheck, type SummaryCheckCategory, type SummaryCheckRow } from "../../shared/summary-check";
import { useReadOnly } from "../../read-only";
import { m } from "../../i18n";

type EditorState = ReturnType<typeof useInspectionState>;

/**
 * Rating-model scheme v11.6, §4 — the running summary count in the
 * header: "N to fix · M ignored". One derivation (`computeSummaryCheck`)
 * shared with the publish checklists, so the numbers cannot disagree.
 * The whole row is one ≥44px tap target that expands a combined list
 * (pending first, ignored after); tapping a row jumps to that item.
 * Read-only mode shows no count row (§4).
 */
export function SummaryCountBar({
 state,
 defectCategories,
 alwaysVisible,
 onJump,
}: {
 state: EditorState;
 defectCategories?: SummaryCheckCategory[];
 /**
  * Rating-model scheme v11.6, §4 — the count is also visible inside
  * Speed Mode, where the header's `min-[900px]` rule would hide it.
  */
 alwaysVisible?: boolean;
 /**
  * Jump override: Speed Mode exits the overlay before selecting the item,
  * so the jump lands in the ordinary editor. Absent, the row selects the
  * item in place (the header's behaviour).
  */
 onJump?: (row: SummaryCheckRow) => void;
}) {
 const readOnly = useReadOnly();
 const [open, setOpen] = useState(false);
 const { sections, getResult, ratingLevels, selectSectionById, setActiveItemId } = state;
 const check = useMemo(() => {
  // The header test renders a partial state (no sections); an empty list
  // is the same check with nothing pending, not a crash.
  const items = (Array.isArray(sections) ? sections : []).flatMap((sec) =>
  sec.items.map((item) => ({
  id: item.id,
  sectionId: sec.id,
  label: item.label,
  ratingOptions: item.ratingOptions,
  ratingCustom: item.ratingCustom,
  ...(item.tabs !== undefined
  ? { tabs: item.tabs as { defects?: Array<{ id: string; category?: string; default?: boolean }> } }
  : {}),
  })),
  );
  return computeSummaryCheck({
  items,
  standardLevels: ratingLevels,
  getResult: (itemId, sectionId) => getResult(itemId, sectionId),
  categories: defectCategories ?? [],
  });
 }, [sections, getResult, ratingLevels, defectCategories]);
 if (readOnly || (check.pendingCount === 0 && check.ignoredCount === 0)) return null;
 const jump = (row: SummaryCheckRow) => {
  if (onJump) {
   onJump(row);
   return;
  }
  selectSectionById(row.sectionId);
  setActiveItemId(row.itemId);
  setOpen(false);
 };
 const sectionTitle = (sectionId: string) =>
  sections.find((s) => s.id === sectionId)?.title ?? "";
 const rowLabel = (row: SummaryCheckRow) => {
  if (row.kind === "category") {
   return row.categoryName
   ? m.editor_summary_row_category_named({ category: row.categoryName })
   : m.editor_summary_row_category();
  }
  if (row.kind === "monitor") return m.editor_summary_row_monitor();
  return m.editor_summary_row_no_comment();
 };
 const renderRow = (row: SummaryCheckRow, ignored: boolean) => (
  <li key={`${row.sectionId}:${row.itemId}`}>
  <button
  type="button"
  data-testid="summary-count-row"
  onClick={() => jump(row)}
  className="w-full min-h-11 px-3 py-2 flex items-center justify-between gap-2 text-left text-[13px] hover:bg-ih-bg-muted"
  >
  <span className="min-w-0">
  <span className={`block truncate font-bold ${ignored ? "text-ih-fg-3" : "text-ih-fg-1"}`}>{row.label}</span>
  <span className="block truncate text-[11px] text-ih-fg-3">{sectionTitle(row.sectionId)}</span>
  </span>
  <span className="shrink-0 text-[11px] text-ih-fg-3">{rowLabel(row)}</span>
  </button>
  </li>
 );
 return (
  <div data-testid="summary-count-bar" className={alwaysVisible ? "relative flex items-center shrink-0" : "relative hidden min-[900px]:flex items-center shrink-0"}>
  <button
  type="button"
  aria-expanded={open}
  onClick={() => setOpen((v) => !v)}
  className="min-h-11 px-3 rounded-md border border-ih-border bg-ih-bg-app text-[13px] font-bold text-ih-fg-1 hover:bg-ih-bg-muted"
  >
  {m.editor_summary_count({ pending: check.pendingCount, ignored: check.ignoredCount })}
  </button>
  {open && (
  <div className="absolute top-full left-0 mt-1 w-80 max-h-96 overflow-y-auto rounded-lg border border-ih-border bg-ih-bg-card shadow-ih-popover z-50">
  <ul>
  {check.pending.map((row) => renderRow(row, false))}
  {check.ignored.length > 0 && (
  <>
  <li className="px-3 pt-2 pb-1 text-[11px] font-bold uppercase tracking-wide text-ih-fg-3">
  {m.editor_summary_ignored_heading()}
  </li>
  {check.ignored.map((row) => renderRow(row, true))}
  </>
  )}
  </ul>
  </div>
  )}
  </div>
 );
}
