/*
 * Item tags: the saved-tag read/write, the preset fallback list, the
 * toggle, the tag chip row for the item editor, and the clone-last handler.
 */
import { useCallback, useMemo } from "react";
import { useInspectionState } from "../hooks/useInspection";
import { useFindings } from "../hooks/useFindings";
import { useItemTags } from "../hooks/useItemTags";
import { TagChipRow, type TagPin } from "../components/editor/TagChipRow";

export function useEditorTags(ctx: {
  state: ReturnType<typeof useInspectionState>;
  findings: ReturnType<typeof useFindings>;
  tagLibrary: TagPin[];
  pinnedTags: TagPin[];
  activeTagIds: Set<string>;
  readOnly: boolean;
  setTagPickerOpen: (v: boolean) => void;
}) {
  const { state, findings, tagLibrary, pinnedTags, activeTagIds, readOnly, setTagPickerOpen } = ctx;
  // Reads the saved tags when the editor opens and saves each toggle; see the hook.
  const { toggle: toggleItemTag, canSave: canSaveTags } = useItemTags(String(state.inspection.id), state.setTagsByItem);
  // The picker lists the company's own tags: only those have ids the host can store. The five names below are what
  // it offered before the library reached the editor; they serve only a host that saves nothing, because a host that
  // does would refuse them (no tag has those ids) and take every choice back.
  const PRESET_TAGS = useMemo(() => tagLibrary.length > 0 || canSaveTags ? tagLibrary : [
   { id: "follow-up", name: "Follow Up", color: "#ef4444" },
   { id: "urgent", name: "Urgent", color: "#f97316" },
   { id: "photo-needed", name: "Photo Needed", color: "#eab308" },
   { id: "re-inspect", name: "Re-inspect", color: "#3b82f6" },
   { id: "client-question", name: "Client Question", color: "#a855f7" },
  ], [tagLibrary, canSaveTags]);
  const toggleTag = useCallback((tag: { id: string; name: string; color: string }) => {
   if (!state.activeItemId) return;
   toggleItemTag(state.activeItemId, tag, state.tagsByItem[state.activeItemId] || []);
  }, [state.activeItemId, state.tagsByItem, toggleItemTag]);

  /* ---------------------------------------------------------------- */
  /* Tag chip row + clone-last handler for ItemEditor */
  /* ---------------------------------------------------------------- */

  // The row is the only tag control a phone has, so it also opens the full list (elsewhere that is the T key alone).
  const tagChipRow = state.activeItemId && !readOnly ? (
   <TagChipRow
    pinnedTags={pinnedTags}
    chosenTags={state.tagsByItem?.[state.activeItemId]}
    activeTagIds={activeTagIds}
    onToggle={(tag) => toggleTag(tag)}
    onOpenLibrary={() => setTagPickerOpen(true)}
   />
  ) : null;

  const handleCloneLast = useCallback((scope: 'rating' | 'rating_notes' | 'all') => {
   if (!state.activeItemId || !state.currentSection) return;
   findings.cloneLast(
    state.currentSection.id,
    state.activeItemId,
    state.currentSectionItems as Array<{ id: string }>,
    scope,
   );
  }, [findings, state.activeItemId, state.currentSection, state.currentSectionItems]);
  return { tagChipRow, toggleTag, handleCloneLast, PRESET_TAGS };
}
