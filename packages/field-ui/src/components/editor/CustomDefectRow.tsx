import type { ReactNode } from "react";
import { CannedCommentRow } from "../editor-shared/CannedCommentRow";
import { DEFECT_TRADE_LABELS } from "../../shared/defect-fields";
import type { CustomDefect } from "../../shared/custom-defects";
import { m } from "../../i18n";

export type CustomDefectRowData = CustomDefect & { photos?: Array<{ key: string }> };

/** One field-authored (or copied) defect row in the Defects tab. */
export function CustomDefectRow({ cd, categoryColor, onToggleCustomDefect, onEditCustomDefect, defectPhotoChip, copyButton }: {
  cd: CustomDefectRowData;
  categoryColor?: Map<string, string>;
  onToggleCustomDefect?: (customId: string, included: boolean) => void;
  onEditCustomDefect?: (defect: CustomDefectRowData) => void;
  defectPhotoChip: (target: { kind: "canned" | "custom"; id: string }, count: number) => ReactNode;
  copyButton: ReactNode;
}) {
  return (
    <CannedCommentRow
      key={cd.id}
      as="label"
      selected={cd.included !== false}
      title={cd.title}
      category={cd.category}
      categoryColor={categoryColor?.get(cd.category)}
      extraBadge={
        <span className="ml-1.5 text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-full bg-ih-primary-tint text-ih-primary-text">
          {m.editor_canned_custom_badge()}
        </span>
      }
      leading={
        <span className="min-w-11 min-h-11 flex items-center justify-center">
          <input
            type="checkbox"
            checked={cd.included !== false}
            onChange={() => onToggleCustomDefect?.(cd.id, !(cd.included !== false))}
            className="w-4 h-4 rounded border-ih-border-strong text-ih-primary focus:ring-ih-primary/30"
          />
        </span>
      }
      // #514 — a saved custom defect can be fixed in place instead
      // of deleted and re-typed. The row is a <label>, so the click
      // must not reach the checkbox (same guard as the photo chip).
      // The preventDefault runs on capture: the label's activation
      // fires while the click bubbles through it, before React's
      // bubble-phase handler would run.
      trailing={onEditCustomDefect ? (
        <button
          type="button"
          aria-label={m.editor_customdefect_edit_aria({ title: cd.title })}
          onClickCapture={(e) => { e.preventDefault(); }}
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); onEditCustomDefect(cd); }}
          className="shrink-0 text-[11px] font-bold text-ih-primary-text hover:text-ih-primary-600 px-1 py-0.5"
        >
          {m.editor_customdefect_edit()}
        </button>
      ) : undefined}
      bodySlot={
        // IA-85 — the comment AND the trade. A canned defect shows its
        // trade in a labelled control on the row; a custom one showed
        // nothing, so an inspector who had just picked one could not
        // see what they picked, let alone notice a wrong one.
        // Read-only here: there is no edit surface for a saved custom
        // defect yet, and showing the value is the prerequisite for it.
        (cd.comment || cd.trade) ? (
          <>
            {cd.comment && (
              <p className="text-[12px] mt-0.5 leading-relaxed text-ih-fg-3">{cd.comment}</p>
            )}
            {/* fg-3, not fg-4: fg-4 measured 2.64:1 against the selected
                row's tinted background at 11px, under the 4.5:1 AA floor
                for small text, while the comment line above measures 4.9.
                `gate -- contrast` cannot see this — it reads the stylesheet,
                not a background composited from a row tint at runtime. */}
            {cd.trade && DEFECT_TRADE_LABELS[cd.trade] && (
              <p className="text-[11px] mt-0.5 text-ih-fg-3">
                {m.editor_customdefect_trade_summary({ trade: DEFECT_TRADE_LABELS[cd.trade] })}
              </p>
            )}
          </>
        ) : null
      }
    >
      {/* FE-3 — photo pinned to this custom defect */}
      {cd.included !== false && (
        <div className="flex items-center gap-1.5">
          {defectPhotoChip({ kind: "custom", id: cd.id }, Array.isArray(cd.photos) ? cd.photos.length : 0)}
          {copyButton}
        </div>
      )}
    </CannedCommentRow>
  );
}
