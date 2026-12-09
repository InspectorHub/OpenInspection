// Template editor overlays: the shared comment-library drawer (auto/all via
// the shared hook, severity pinned by tab) and the rating-system editor modal. Split out of
// ./template-edit.tsx (app/routes) at the 400-line ceiling. The rating-level
// save-back handler stays in the route file and arrives here as a prop.
// Behavior-preserving move: no logic changed, only the module boundary.
import type { ComponentProps } from "react";
import { CommentLibraryDrawer } from "@core/field-ui/components/editor/CommentLibraryDrawer";
import { RatingSystemEditor } from "~/components/RatingSystemEditor";
import { PerItemRatingEditor } from "~/components/template/PerItemRatingEditor";
import type { useCannedComments } from "@core/field-ui/hooks/useCannedComments";
import { TAB_SEVERITY, type CannedTab } from "~/lib/editor/canned-from-library";
import type { RatingLevel, TemplateItem, TemplateSection } from "~/components/template/types";

export interface TemplateEditOverlaysProps {
  libraryTab: CannedTab | null;
  selectedItem: TemplateItem | null;
  section: TemplateSection | null;
  comments: ReturnType<typeof useCannedComments>;
  serverComments: Array<{ id: string; text: string; useCount?: number; lastUsedAt?: string | null }>;
  commentLibrarySearch: string;
  setCommentLibrarySearch: (search: string) => void;
  commentLibrarySelectedIdx: number;
  setCommentLibrarySelectedIdx: (idx: number) => void;
  onCloseLibrary: () => void;
  onInsertFromLibrary: (tab: CannedTab, text: string) => void;
  ratingModalOpen: boolean;
  onCloseRatingModal: () => void;
  editorSystem: ComponentProps<typeof RatingSystemEditor>["system"];
  onSaveRatingLevels: ComponentProps<typeof RatingSystemEditor>["onSaveLevels"];
  /** Rating-model scheme v11.6, §8 — the template's rich items' word lists,
   *  for the editor's live follow/custom counts. */
  itemWords?: ComponentProps<typeof RatingSystemEditor>["itemWords"];
  /** Per-item rating editor (§8) — the item being customized (null when the
   *  modal is closed) and the template standard it pre-fills from. The
   *  save-back handler stays in the route file and arrives here as a prop,
   *  like the rating-system one. */
  customizingItem?: TemplateItem | null;
  standardLevels?: RatingLevel[];
  onSaveCustomRating?: ComponentProps<typeof PerItemRatingEditor>["onSave"];
  onCloseCustomRating?: () => void;
}

export function TemplateEditOverlays(props: TemplateEditOverlaysProps) {
  const {
    libraryTab, selectedItem, section, comments, serverComments,
    commentLibrarySearch, setCommentLibrarySearch,
    commentLibrarySelectedIdx, setCommentLibrarySelectedIdx,
    onCloseLibrary, onInsertFromLibrary,
    ratingModalOpen, onCloseRatingModal, editorSystem, onSaveRatingLevels, itemWords,
    customizingItem, standardLevels, onSaveCustomRating, onCloseCustomRating,
  } = props;
  return (
    <>
      {/* Comment library drawer (shared with inspection editor; auto/all) */}
      {libraryTab && selectedItem && section && (
        <CommentLibraryDrawer
          open              // required prop (CommentLibraryDrawer.tsx: `open: boolean`); host mounts only while open
          comments={{
            // #521 — the drawer's own auto/all control stays live; the
            // inspection editor uses the same hook and the same primitive.
            filterMode: comments.filterMode,
            setFilterMode: comments.setFilterMode,
            sort: comments.sort,
            setSort: comments.setSort,
            touchSnippet: comments.touchSnippet,
          }}
          state={{
            activeItem: { label: selectedItem.label },
            currentSection: { id: section.id, title: section.title },
            activeItemId: selectedItem.id,
            getResult: () => ({}),          // template authoring has no per-item rating result
            commentLibraryFilter: TAB_SEVERITY[libraryTab], // severity chip pinned to the tab's severity
            setCommentLibraryFilter: () => {},            // locked
            setCommentLibrarySelectedIdx,
            commentLibrarySearch,
            setCommentLibrarySearch,
            commentLibrarySelectedIdx,
            setShowCommentLibrary: (open: boolean) => { if (!open) onCloseLibrary(); },
          }}
          serverComments={serverComments}
          onInsert={(_sectionId, _itemId, text) => onInsertFromLibrary(libraryTab, text)}
          onClose={onCloseLibrary}
        />
      )}

      {/* Rating system editor — canonical editor shared with /library/rating-systems (module F).
          `onSaveLevels` writes back onto the template's own schema instead of POSTing to the
          library table. */}
      <RatingSystemEditor
        open={ratingModalOpen}
        onClose={onCloseRatingModal}
        system={editorSystem}
        onSaveLevels={onSaveRatingLevels}
        itemWords={itemWords}
      />

      {/* Per-item rating editor (§8) — opened from an item card's ⋯ menu or
          from a row of the "Custom items" list. `onSave` only patches the
          editor state; the route's save persists it. */}
      {customizingItem && standardLevels && onSaveCustomRating && onCloseCustomRating && (
        <PerItemRatingEditor
          open
          item={customizingItem}
          standardLevels={standardLevels}
          onClose={onCloseCustomRating}
          onSave={onSaveCustomRating}
        />
      )}
    </>
  );
}
