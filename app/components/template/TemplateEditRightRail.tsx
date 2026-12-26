// Template editor right rail: the properties / comments / preview tabs for the
// selected item, plus the template-level "Custom items" list (rating-model
// scheme v11.6, §9). Split out of ./template-edit.tsx (app/routes) at the
// 400-line ceiling. Behavior-preserving move: no logic changed, only the
// module boundary.
import type { Dispatch, SetStateAction } from "react";
import { TabStrip } from "@core/shared-ui";
import { ItemPropertiesPanel } from "~/components/template/ItemPropertiesPanel";
import { ItemCommentsPanel } from "~/components/template/ItemCommentsPanel";
import { ItemPreviewPanel } from "~/components/template/ItemPreviewPanel";
import { CustomItemsList } from "~/components/template/CustomItemsList";
import { m } from "~/paraglide/messages";
import type { RatingLevel, TemplateItem, TemplateSection } from "~/components/template/types";
import type { CannedTab } from "~/lib/editor/canned-from-library";

type TemplateEditRightRailTab = "properties" | "comments" | "preview" | "custom";

export interface TemplateEditRightRailProps {
  selectedItem: TemplateItem | null;
  previewMode: boolean;
  rightRail: TemplateEditRightRailTab;
  onRightRailChange: (tab: TemplateEditRightRailTab) => void;
  sectionItems: TemplateItem[];
  activeSection: number;
  editingItem: string | null;
  updateItem: (itemId: string, patch: Partial<TemplateItem>) => void;
  choicesText: string;
  setChoicesText: Dispatch<SetStateAction<string>>;
  updateSections: (fn: (s: TemplateSection[]) => TemplateSection[]) => void;
  addCannedToItem: (tab: "information" | "limitations" | "defects") => void;
  removeCannedFromItem: (tab: "information" | "limitations" | "defects", idx: number) => void;
  onOpenLibrary: (tab: CannedTab) => void;
  categoryColor: Map<string, string>;
  /** Rating-model scheme v11.6, §9 — the "Custom items" list spans every
   *  section and the template standard, so it needs the whole template, not
   *  just the active section's items. */
  allSections: TemplateSection[];
  standardLevels: RatingLevel[];
  onJumpToCustomItem: (sectionId: string, itemId: string) => void;
  /** Per-item rating editor (§8) — the list's per-row button opens the
   *  editor for that row's item. */
  onCustomizeItem: (itemId: string) => void;
}

export function TemplateEditRightRail(props: TemplateEditRightRailProps) {
  const {
    selectedItem, previewMode, rightRail, onRightRailChange, sectionItems,
    activeSection, editingItem, updateItem, choicesText, setChoicesText,
    updateSections, addCannedToItem, removeCannedFromItem, onOpenLibrary, categoryColor,
    allSections, standardLevels, onJumpToCustomItem, onCustomizeItem,
  } = props;
  return (
    <>
        {/* Right rail (item properties) — now the main editor area.
            The "Custom items" tab is template-level: it renders with no item
            selected, so the rail stays up while the owner works the list. */}
        {!previewMode && (selectedItem || rightRail === "custom") && (
          <aside className="flex-1 min-w-0 w-full lg:border-l border-ih-border bg-ih-bg-card overflow-y-auto">
            {/* Rail tabs */}
            <TabStrip
              tabs={[
                { id: "properties", label: m.templates_edit_tab_properties() },
                { id: "comments", label: m.templates_edit_tab_comments() },
                { id: "preview", label: m.templates_edit_preview() },
                { id: "custom", label: m.templates_edit_custom_items() },
              ]}
              activeId={rightRail}
              onChange={(id) => onRightRailChange(id as "properties" | "comments" | "preview" | "custom")}
            />

            <div className="p-4 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-3 max-w-xl">
              {rightRail === "custom" && (
                <CustomItemsList
                  sections={allSections}
                  standardLevels={standardLevels}
                  updateSections={updateSections}
                  onJumpToItem={onJumpToCustomItem}
                  onCustomizeItem={onCustomizeItem}
                />
              )}

              {rightRail === "properties" && selectedItem && (
                <ItemPropertiesPanel
                  selectedItem={selectedItem}
                  sectionItems={sectionItems}
                  updateItem={updateItem}
                  choicesText={choicesText}
                  setChoicesText={setChoicesText}
                />
              )}

              {rightRail === "comments" && selectedItem?.type === "rich" && (
                <ItemCommentsPanel
                  selectedItem={selectedItem}
                  activeSection={activeSection}
                  editingItem={editingItem}
                  updateSections={updateSections}
                  addCannedToItem={addCannedToItem}
                  removeCannedFromItem={removeCannedFromItem}
                  onOpenLibrary={onOpenLibrary}
                  categoryColor={categoryColor}
                />
              )}

              {rightRail === "preview" && selectedItem && (
                <ItemPreviewPanel selectedItem={selectedItem} standardLevels={standardLevels} categoryColor={categoryColor} />
              )}
            </div>
          </aside>
        )}
    </>
  );
}
