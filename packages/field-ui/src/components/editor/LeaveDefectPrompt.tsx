import { Button } from "@core/shared-ui";
import { m } from "../../i18n";

/**
 * Rating-model scheme v11.6, §3 — the leave-defect prompt: rated Defect,
 * now rated something else, with an included defect comment that will
 * still reach the report summary. [Keep note] is the default (leaving
 * without choosing keeps the inspector's own words); [Exclude from
 * summary] switches the included defect comments off. One rendering for
 * the item editor, Speed Mode's inline area and the mobile checklist's
 * inline rows, so the choice reads the same wherever the rating changed.
 */
export function LeaveDefectPrompt({
  onKeep,
  onExclude,
  testId,
  className = "",
  touch = false,
}: {
  onKeep?: () => void;
  onExclude?: () => void;
  testId?: string;
  className?: string;
  /** Touch layouts: the exits meet the 44px floor. Desktop keeps its density. */
  touch?: boolean;
}) {
  const floor = touch ? "min-h-11 " : "";
  return (
    <div data-testid={testId} className={`rounded-lg border border-ih-watch/40 bg-ih-watch-bg px-3 py-2 ${className}`.trim()}>
      <p className="text-[12px] font-bold text-ih-watch-fg">{m.editor_leave_defect_text()}</p>
      <div className="mt-1.5 flex gap-2">
        <Button variant="secondary" size="sm" onClick={() => onKeep?.()} className={`h-auto ${floor}px-2 py-1 text-[12px]`}>{m.editor_leave_defect_keep()}</Button>
        <Button variant="link" size="sm" onClick={() => onExclude?.()} className={`h-auto ${floor}px-0 py-1 text-[12px] text-ih-watch-fg underline decoration-ih-watch hover:text-ih-fg-1`}>{m.editor_leave_defect_exclude()}</Button>
      </div>
    </div>
  );
}
