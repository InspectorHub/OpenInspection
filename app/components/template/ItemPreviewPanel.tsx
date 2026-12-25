import type { RatingLevel, TemplateItem } from "./types";
import { CannedCommentRow } from "@core/field-ui/components/editor-shared/CannedCommentRow";
import { resolveItemLevels } from "@core/field-ui/shared/rating-levels";

export interface ItemPreviewPanelProps {
  selectedItem: TemplateItem;
  /** The template's rating standard. The words shown are resolved through
   *  `resolveItemLevels` — the same resolver the full preview, the editor
   *  and the report use — never read straight off the item's cached
   *  `ratingOptions`, which goes stale the moment the standard's words are
   *  renamed. An item following the standard shows the standard's current
   *  words; a custom item keeps its own. */
  standardLevels: RatingLevel[];
  /** Authoring unification Plan-4 module K — tenant defect_categories color
   *  lookup (keyed by name AND id) so the defects-tab chip renders its
   *  configured color here too, not just muted. */
  categoryColor?: Map<string, string>;
}

export function ItemPreviewPanel({ selectedItem, standardLevels, categoryColor }: ItemPreviewPanelProps) {
  const ratingWords = selectedItem.type === "rich"
    ? resolveItemLevels(standardLevels, selectedItem).flatMap((l) => (l.label ? [l.label] : []))
    : [];
  return (
    <div className="space-y-2">
      <p className="text-[13px] font-bold text-ih-fg-1">{selectedItem.label}</p>
      {selectedItem.description && <p className="text-[11px] text-ih-fg-3">{selectedItem.description}</p>}
      <div className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-ih-bg-muted text-ih-fg-2 inline-block">{selectedItem.type}</div>
      {ratingWords.length > 0 && (
        <div className="flex flex-wrap gap-1 mt-2">
          {ratingWords.map((opt) => (
            <span key={opt} className="text-[10px] px-2 py-1 rounded border border-ih-border text-ih-fg-3">{opt}</span>
          ))}
        </div>
      )}
      {selectedItem.tabs && selectedItem.type === "rich" && (
        <div className="space-y-2 mt-3">
          {(["information", "limitations", "defects"] as const).map((tab) => {
            const entries = selectedItem.tabs?.[tab] || [];
            if (entries.length === 0) return null;
            return (
              <div key={tab}>
                <p className="text-[10px] font-bold uppercase tracking-widest text-ih-fg-3 mb-1 capitalize">{tab}</p>
                {entries.map((c) => (
                  <CannedCommentRow
                    key={c.id}
                    as="div"
                    interactive={false}
                    selected={false}
                    title={c.title}
                    category={tab === "defects" ? c.category : undefined}
                    categoryColor={tab === "defects" ? categoryColor?.get(c.category ?? "") : undefined}
                    bodySlot={c.comment ? <p className="text-[11px] mt-0.5 leading-relaxed text-ih-fg-3">{c.comment}</p> : null}
                  />
                ))}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
