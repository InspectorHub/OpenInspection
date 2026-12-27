import type { KeyboardEvent, RefObject } from "react";
import { IconButton, MenuItem, Popover } from "@core/shared-ui";
import { m } from "../../i18n";
import { MAX_ITEM_DEPTH } from "../../shared/template-hierarchy";

// Handle + ⋯ occupy reserved flex slots so they never cover the item number,
// label, or rating dot. Desktop reveals on hover; touch always shows them.
// Opacity, not visibility: a visibility:hidden ⋯ cannot take focus, so closing the confirm
// dialog it opened (no hover, focus not in the row) could not hand focus back to it.
export const REVEAL = "opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100 has-[[aria-expanded=true]]:opacity-100";

// Keys typed in the portaled menu are not the row's, so the row's Alt+Arrow / F2 handler
// must not see them. Escape and Tab stay: stopping them also stops the native event before
// the window-level layer handler (Escape) and the dialog trap (Tab).
function stopMenuKeys(e: KeyboardEvent) {
  if (e.key !== "Escape" && e.key !== "Tab") e.stopPropagation();
}

/** The reserved ⋯ slot on an item row — own column, never overlaps the rating dot. */
export function ItemRowMenu({
  item,
  open,
  anchorRef,
  onOpen,
  onClose,
  grouped,
  depth,
  index,
  itemCount,
  onRename,
  onDuplicate,
  onCustomizeRating,
  onAddSubItem,
  onMove,
  onDelete,
}: {
  item: { id: string; label: string; type: string };
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  onOpen: () => void;
  onClose: () => void;
  grouped: boolean;
  depth: number;
  index: number;
  itemCount: number;
  onRename?: () => void;
  onDuplicate?: () => void;
  onCustomizeRating?: () => void;
  onAddSubItem?: () => void;
  onMove?: (dir: -1 | 1) => void;
  onDelete?: () => void;
}) {
  const act = (fn?: () => void) => (e: { stopPropagation: () => void }) => {
    e.stopPropagation();
    onClose();
    fn?.();
  };
  return (
    <div className={`shrink-0 w-6 pointer-coarse:min-w-11 flex items-center justify-center ${REVEAL}`}>
      <IconButton
        onClick={(e) => { e.stopPropagation(); anchorRef.current = e.currentTarget; onOpen(); }}
        size="sm"
        className="w-6 h-6 pointer-coarse:min-w-11 pointer-coarse:min-h-11 text-ih-fg-4 hover:text-ih-fg-2"
        aria-label={m.editor_shared_edit_label({ label: item.label })}
        aria-haspopup="true"
        aria-expanded={open}
      >
        <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></svg>
      </IconButton>
      <Popover open={open} onClose={onClose} anchorRef={anchorRef} align="right" anchorToggles portal panelRole="presentation">
        {/* stopPropagation: React events bubble through the portal to the row's
            Alt+Arrow / F2 handler; keys typed in the menu are not the row's. */}
        <div role="menu" className="w-36 py-1 text-[12px]" onKeyDown={stopMenuKeys}>
          {onRename && (
            <MenuItem onClick={act(onRename)}>{m.editor_shared_menu_rename()}</MenuItem>
          )}
          {onDuplicate && (
            <MenuItem onClick={act(onDuplicate)}>{m.editor_shared_menu_duplicate()}</MenuItem>
          )}
          {onCustomizeRating && item.type === "rich" && (
            <MenuItem onClick={act(onCustomizeRating)}>{m.editor_shared_menu_customize_rating()}</MenuItem>
          )}
          {/* At the cap: DISABLED and says why. Omitting it —
              the previous behaviour — leaves the author
              comparing one row's menu against another's to infer
              a rule nothing states. Still HIDDEN in a grouped
              template, because there the answer is "not in this
              kind of template at all": a free item reaches no
              binding, so what is typed into it never arrives on
              the authority's form. */}
          {onAddSubItem && !grouped && (
            depth < MAX_ITEM_DEPTH - 1 ? (
              <MenuItem onClick={act(onAddSubItem)}>{m.editor_shared_add_sub_item()}</MenuItem>
            ) : (
              <MenuItem disabled aria-disabled="true">{m.editor_shared_add_sub_item_at_cap()}</MenuItem>
            )
          )}
          {onMove && index > 0 && (
            <MenuItem onClick={act(() => onMove(-1))}>{m.editor_shared_menu_move_up()}</MenuItem>
          )}
          {onMove && index < itemCount - 1 && (
            <MenuItem onClick={act(() => onMove(1))}>{m.editor_shared_menu_move_down()}</MenuItem>
          )}
          {onDelete && (
            <MenuItem tone="danger" onClick={act(onDelete)}>{m.common_delete()}</MenuItem>
          )}
        </div>
      </Popover>
    </div>
  );
}
