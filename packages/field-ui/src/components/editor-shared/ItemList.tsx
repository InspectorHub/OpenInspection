import { useState, useRef } from "react";
import { Button } from "@core/shared-ui";
import type { EditorMode } from "./editor-mode";
import { useSortableReorder } from "./useSortableReorder";
import { InlineRename } from "./InlineRename";
import { findingKey } from "../../hooks/findings/shared";
import type { EditorGroup } from "../../shared/statutory-groups";
import { m } from "../../i18n";
import { itemDepths, outlineNumbers, subtreeOf } from "../../shared/template-hierarchy";
import { useItemRowMenu } from "../../hooks/useItemRowMenu";
import { ItemRowIndent } from "./ItemRowIndent";
import { slotHeadings } from "./slot-headings";
import { ItemRowMenu, REVEAL } from "./ItemRowMenu";
import { ratingDot } from "./rating-dot";
import { ItemSubtreeDeleteModal, type PendingSubtreeDelete } from "./ItemSubtreeDeleteModal";
import type { ItemRatingWords } from "../../shared/rating-levels";
import {
  InlineRatingRow,
  MobileRatingHeader,
  useUpNextItem,
  type MobileRatingListProps,
} from "./MobileRatingList";

export type { MobileRatingListProps } from "./MobileRatingList";

interface SharedItemListProps {
  mode: EditorMode;
  /**
   * The section's items, in the order they are printed.
   *
   * `parentId` is optional and every reader fails open to top level, so a
   * caller that has never heard of nesting keeps working byte-for-byte. The
   * array stays one-dimensional: its order IS the pre-order walk of the tree,
   * which is what lets this list keep rendering one row per entry.
   */
  items: Array<{
    id: string;
    label: string;
    type: string;
    parentId?: string | null;
    /** Per-item rating words + override marker, for the mobile inline rows. Absent = the template levels. */
    ratingOptions?: readonly string[];
    ratingCustom?: ItemRatingWords["ratingCustom"];
  }>;
  sectionId: string;
  activeItemId: string | null;
  onSelect: (id: string) => void;
  /** Live results keyed by `{unitId}:{sectionId}:{itemId}` (fill-only). */
  results?: Record<string, Record<string, unknown>>;
  /**
   * Phase U (Batch C1) — active per-unit scope for result lookups. `null`
   * (default) resolves the `_default` common scope, byte-identical to before.
   */
  activeUnitId?: string | null;
  // batch (fill-only today; reserved for author bulk later):
  batchMode?: boolean;
  batchSelected?: Record<string, boolean>;
  onBatchToggle?: (id: string) => void;
  onBatchRange?: (fromId: string, toId: string) => void;
  /** D8 structural editing — when provided, a per-item ⋯ menu + "+ Add item" render. */
  onAddItem?: () => void;
  /** Add an item nested under `parentItemId`. Absent = the gesture is not offered. */
  onAddSubItem?: (parentItemId: string) => void;
  /**
   * Ask before a delete that would take rows the reader cannot see with it.
   *
   * Opt-in, because a caller may already own a confirmation: the inspection
   * editor routes every structural delete through StructureDeleteModal, which
   * counts ratings, notes and photos too. Two modals for one click is worse
   * than one.
   */
  confirmSubtreeDelete?: boolean;
  onDuplicateItem?: (itemId: string) => void;
  onDeleteItem?: (itemId: string) => void;
  /** Per-item rating editor (§8): when provided, a rich item's ⋯ menu offers "Customize rating options". Only the template editor passes it. */
  onCustomizeRating?: (itemId: string) => void;
  onMoveItem?: (itemId: string, dir: -1 | 1) => void;
  /** Reorder an item via drag-and-drop (drop `fromId` onto `toId`). */
  onReorderItem?: (fromId: string, toId: string) => void;
  /** Rename an item inline (double-click / F2 / ⋯ menu). */
  onRenameItem?: (itemId: string, label: string) => void;
  /**
   * Repeated blocks the authority's form prints, when this template declares one.
   *
   * Absent is the ordinary case and changes nothing -- which is what keeps the
   * template author's list and every narrative template exactly as they were.
   * Present, the run of items stops being flat: each slot is announced by the
   * name the FORM prints over it, and `+ Add item` gives way to an add that
   * knows what it is adding. A free item would reach no binding, so whatever
   * were typed into it would never arrive on the form and nothing would say so.
   */
  groups?: readonly EditorGroup[];
  /** Add another instance of a group. Called with the group's id. */
  onAddGroupInstance?: (groupId: string) => void;
  /** Tablet pane: fluid width, rows at least 56px high, the selected row marked by a tint, a 3px bar and bold text. */
  pane?: boolean;
  fullWidth?: boolean; // phone drawer: fills the sheet, not the desktop's 280px column with its rule
  /** The colour of a rating id (tenant level colour); the row dot uses it, so any rating id has its colour. */
  getRatingColor?: (id: string) => string;
  /** Mobile list rating + mode switch. See {@link MobileRatingListProps}. */
  mobileRating?: MobileRatingListProps;
}

const PANE_SELECTED = "bg-ih-primary-tint border-l-[3px] border-ih-primary font-bold text-ih-primary-text";
export function ItemList({
  mode,
  items,
  sectionId,
  activeItemId,
  onSelect,
  results,
  batchMode,
  batchSelected,
  onBatchToggle,
  onBatchRange,
  onAddItem,
  onAddSubItem,
  confirmSubtreeDelete,
  onDuplicateItem,
  onDeleteItem,
  onCustomizeRating,
  onMoveItem,
  onReorderItem,
  onRenameItem,
  activeUnitId = null,
  groups,
  onAddGroupInstance,
  pane = false, fullWidth = false, getRatingColor, mobileRating,
}: SharedItemListProps) {
  const { heading: slotHeading, closes: groupClosedBy } = slotHeadings(groups, items);
  const grouped = Boolean(groups?.length);
  // Both derived, never stored. `itemDepths` is also where the dangling-parent
  // and cycle defences live, so this list inherits them for free.
  const depths = itemDepths(items);
  const outlines = outlineNumbers(items);
  const [pendingDelete, setPendingDelete] = useState<PendingSubtreeDelete | null>(null);
  const requestDelete = (id: string, label: string) => {
    // Only ASK when something invisible would go too. A confirm on every delete
    // makes the ordinary case worse in order to protect the rare one.
    const count = subtreeOf(items, id).length - 1;
    if (!confirmSubtreeDelete || count === 0) { onDeleteItem?.(id); return; }
    setPendingDelete({ id, label, count });
  };
  const lastClickedRef = useRef<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const { menuItemId, openItemMenu, closeItemMenu } = useItemRowMenu();
  // The open row's ⋯ button. Popover focuses it on close, so a confirm dialog
  // opened by a menu action records a still-mounted anchor, not <body>.
  const menuAnchorRef = useRef<HTMLElement | null>(null);
  const structuralEditing = Boolean(onDuplicateItem || onDeleteItem || onMoveItem || onRenameItem);
  const resultsMap = results ?? {};
  // Phase U (Batch C1) — resolve a result in the active unit scope. The bare
  // `itemId` key holds only ONE unit's entry (last projected wins), so it is a
  // legitimate fallback ONLY in the common scope (`activeUnitId == null`);
  // consulting it under a real unit would shadow one unit's finding with
  // another's. Mirrors `getResult` in useFindings/useInspection.
  const scopedResult = (itemId: string): Record<string, unknown> =>
    resultsMap[findingKey(activeUnitId, sectionId, itemId)] ||
    (activeUnitId == null ? resultsMap[itemId] : undefined) ||
    {};
  // Mobile list rating. Batch selection owns the rows while it runs (its
  // checkboxes are the row gesture), and author mode has no ratings to
  // give, so the switch and the inline rows only exist in fill mode
  // outside a batch — whatever the host passed.
  const ratingSwitch = mode === "fill" && !batchMode ? mobileRating : undefined;
  const inlineRating = ratingSwitch?.mode === "inline" ? ratingSwitch : undefined;
  const { upNextItem, rowRefs, scrollToItem } = useUpNextItem(inlineRating, items, scopedResult);

  // Drag-to-reorder (desktop: grab the handle; touch: 500ms long-press).
  // Available in both fill and author modes; disabled during batch-select and
  // mid-rename so those gestures aren't hijacked.
  const { containerRef } = useSortableReorder<HTMLDivElement>({
    ids: items.map((i) => i.id),
    onReorder: onReorderItem ?? (() => {}),
    disabled: !onReorderItem || Boolean(batchMode) || editingId !== null,
  });

  return (
    <div data-shortcut-scope className={pane ? "w-full min-w-0 flex-1 min-h-0 overflow-y-auto overscroll-contain flex flex-col" : fullWidth ? "w-full min-w-0 overflow-y-auto flex flex-col" : "w-[280px] flex-shrink-0 border-r border-ih-border overflow-y-auto flex flex-col"}>
      {/* Filter chips live in the editor's header row; this list only renders the items it is handed, already filtered. */}

      {/* Mobile rating mode: List rating (levels in each row) beside Speed
          Mode (the plain checklist; choosing it opens Speed Mode). The
          choice is remembered by the host in the inspection prefs. */}
      {ratingSwitch && (
        <MobileRatingHeader
          ratingSwitch={ratingSwitch}
          inlineRating={inlineRating}
          upNextItem={upNextItem}
          onUpNext={scrollToItem}
        />
      )}

      {/* Item list */}
      <div ref={containerRef} className="flex-1 overflow-y-auto p-2 space-y-0.5">
        {items.map((item) => {
          const result = scopedResult(item.id);
          const fullIdx = items.findIndex((i) => i.id === item.id);
          const editing = editingId === item.id;
          const openSlot = slotHeading.get(item.id);
          const closingGroup = groupClosedBy.get(item.id);
          const isUpNext = upNextItem?.id === item.id;
          const inlineLevels = Boolean(inlineRating && item.type === "rich");
          return (
            <div key={`wrap-${item.id}`}>
            {openSlot && (
              <div className="px-2 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-ih-fg-3">
                {openSlot.slotLabel}
              </div>
            )}
            <div
              key={item.id}
              ref={(el) => {
                if (el) rowRefs.current.set(item.id, el);
                else rowRefs.current.delete(item.id);
              }}
              data-sortable-item
              data-sortable-id={item.id}
              data-up-next={isUpNext ? "true" : undefined}
              onKeyDown={(e) => {
                if (onMoveItem && e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
                  e.preventDefault();
                  onMoveItem(item.id, e.key === "ArrowUp" ? -1 : 1);
                } else if (onRenameItem && e.key === "F2") {
                  e.preventDefault();
                  setEditingId(item.id);
                }
              }}
              className={`group relative flex ${inlineLevels ? "flex-col" : "items-stretch"} rounded-md text-[13px] transition-all ${pane ? "min-h-14 " : ""}${isUpNext ? "ring-1 ring-ih-primary " : ""}${
                activeItemId === item.id
                  ? pane ? PANE_SELECTED : "bg-ih-bg-card shadow-ih-card border-l-[3px] border-ih-primary font-medium"
                  : "text-ih-fg-3 hover:bg-ih-bg-muted"
              }`}
            >
              {/* `contents` outside inline rating: the wrapper exists only to
                  stack the rating row under the item row, and every other
                  layout keeps the exact row box it always had. */}
              <div className={inlineLevels ? "flex items-stretch" : "contents"}>
              {/* Reserved drag-handle slot — own column, never covers number/label/dot.
                  Hidden in batch mode (drag is disabled while selecting). */}
              {onReorderItem && !batchMode && (
                <span
                  data-drag-handle
                  aria-label={m.editor_shared_drag_label({ label: item.label })}
                  title={m.editor_shared_drag_to_reorder()}
                  className={`shrink-0 w-5 flex items-center justify-center cursor-grab select-none text-ih-fg-4 touch-none pointer-coarse:min-w-11 pointer-coarse:min-h-11 ${REVEAL}`}
                >☰</span>
              )}

              {editing && onRenameItem ? (
                <div className="min-w-0 flex-1 flex items-center gap-2 px-2 py-2">
                  <ItemRowIndent depth={depths.get(item.id) ?? 0} outline={outlines.get(item.id) ?? ""} />
                  <InlineRename
                    value={item.label}
                    ariaLabel={m.editor_shared_item_name_aria()}
                    onCommit={(next) => { onRenameItem(item.id, next); setEditingId(null); }}
                    onCancel={() => setEditingId(null)}
                    className="min-w-0 flex-1 bg-transparent border-b border-ih-primary outline-none text-[16px] text-ih-fg-1"
                  />
                </div>
              ) : (
                <button
                  onClick={(e) => {
                    if (batchMode && onBatchToggle) {
                      if (e.shiftKey && lastClickedRef.current && onBatchRange) {
                        onBatchRange(lastClickedRef.current, item.id);
                      } else {
                        onBatchToggle(item.id);
                      }
                      lastClickedRef.current = item.id;
                    } else {
                      onSelect(item.id);
                    }
                  }}
                  onDoubleClick={onRenameItem && !batchMode ? () => setEditingId(item.id) : undefined}
                  className={`flex-1 min-w-0 text-left py-2 flex items-center gap-2 ${pane ? "touch-manipulation " : ""}${onReorderItem && !batchMode ? "pr-1" : "px-3"}`}
                >
                  {batchMode && (
                    <span
                      className={`w-4 h-4 rounded border flex-shrink-0 flex items-center justify-center ${
                        batchSelected?.[item.id]
                          ? "bg-ih-primary border-ih-primary"
                          : "border-ih-border-strong"
                      }`}
                    >
                      {batchSelected?.[item.id] && (
                        <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                        </svg>
                      )}
                    </span>
                  )}
                  {/* Indent, outline number, label and rating dot are ALWAYS
                      visible. The number is what survives the 280px column's
                      truncation, which is why it earns its place beside the
                      indent rather than instead of it. */}
                  <ItemRowIndent depth={depths.get(item.id) ?? 0} outline={outlines.get(item.id) ?? ""} />
                  <span className="flex-1 truncate">{item.label}</span>
                  {isUpNext && (
                    <span className="shrink-0 rounded-full bg-ih-primary px-2 py-0.5 text-[11px] font-bold text-ih-fg-inverse">
                      {m.editor_inline_up_next()}
                    </span>
                  )}
                  {mode === "fill" && Boolean(result.rating) && (() => {
                    const dot = ratingDot(result.rating as string, getRatingColor);
                    return <span className={`w-2 h-2 rounded-full flex-shrink-0 ${dot.className}`} style={dot.style} />;
                  })()}
                  {mode === "author" && (
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-ih-bg-muted text-ih-fg-2 flex-shrink-0">
                      {item.type}
                    </span>
                  )}
                </button>
              )}

              {structuralEditing && !batchMode && (
                <ItemRowMenu
                  item={item}
                  open={menuItemId === item.id}
                  anchorRef={menuAnchorRef}
                  onOpen={() => openItemMenu(item.id)}
                  onClose={closeItemMenu}
                  grouped={grouped}
                  depth={depths.get(item.id) ?? 0}
                  index={fullIdx}
                  itemCount={items.length}
                  onRename={onRenameItem ? () => setEditingId(item.id) : undefined}
                  onDuplicate={onDuplicateItem ? () => onDuplicateItem(item.id) : undefined}
                  onCustomizeRating={onCustomizeRating ? () => onCustomizeRating(item.id) : undefined}
                  onAddSubItem={onAddSubItem ? () => onAddSubItem(item.id) : undefined}
                  onMove={onMoveItem ? (dir) => onMoveItem(item.id, dir) : undefined}
                  onDelete={onDeleteItem ? () => requestDelete(item.id, item.label) : undefined}
                />
              )}
              </div>
              {inlineRating && inlineLevels && (
                <InlineRatingRow inlineRating={inlineRating} item={item} rating={result.rating} />
              )}
            </div>
            {closingGroup && onAddGroupInstance && (
              <div className="px-2 pt-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => onAddGroupInstance(closingGroup.id)}
                  className="w-full h-auto py-1.5 border border-dashed border-ih-border-strong text-[12px] text-ih-fg-3 hover:bg-transparent hover:text-ih-primary-text hover:border-ih-primary"
                >
                  {m.editor_shared_add_group_instance({ group: closingGroup.label })}
                </Button>
              </div>
            )}
            </div>
          );
        })}
      </div>
      {onAddItem && !grouped && (
        <div className="p-2 border-t border-ih-border">
          <Button
            variant="ghost"
            size="sm"
            onClick={onAddItem}
            className="w-full h-auto py-2 border border-dashed border-ih-border-strong font-bold text-ih-fg-3 hover:bg-transparent hover:text-ih-primary-text hover:border-ih-primary"
          >
            {m.editor_shared_add_item()}
          </Button>
        </div>
      )}
      <ItemSubtreeDeleteModal
        pending={pendingDelete}
        onCancel={() => setPendingDelete(null)}
        onConfirm={(id) => { onDeleteItem?.(id); setPendingDelete(null); }}
      />
    </div>
  );
}
