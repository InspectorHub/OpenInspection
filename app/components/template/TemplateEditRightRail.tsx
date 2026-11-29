// Template editor right rail: the properties / comments / preview tabs for the
// selected item. Split out of ./template-edit.tsx (app/routes) at the 400-line
// ceiling. Behavior-preserving move: no logic changed, only the module boundary.
import type { Dispatch, SetStateAction } from "react";
import { TabStrip } from "@core/shared-ui";
import { ItemPropertiesPanel } from "~/components/template/ItemPropertiesPanel";
import { ItemCommentsPanel } from "~/components/template/ItemCommentsPanel";
import { ItemPreviewPanel } from "~/components/template/ItemPreviewPanel";
import { m } from "~/paraglide/messages";
import type { TemplateItem, TemplateSection } from "~/components/template/types";
import type { CannedTab } from "~/lib/editor/canned-from-library";

type TemplateEditRightRailTab = "properties" | "comments" | "preview";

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
}

export function TemplateEditRightRail(props: TemplateEditRightRailProps) {
  const {
    selectedItem, previewMode, rightRail, onRightRailChange, sectionItems,
    activeSection, editingItem, updateItem, choicesText, setChoicesText,
    updateSections, addCannedToItem, removeCannedFromItem, onOpenLibrary, categoryColor,
  } = props;
  return (
    <>
        {/* Right rail (item properties) — now the main editor area */}
        {selectedItem && !previewMode && (
          <aside className="flex-1 border-l border-ih-border bg-ih-bg-card overflow-y-auto">
            {/* Rail tabs */}
            <TabStrip
              tabs={[
                { id: "properties", label: m.templates_edit_tab_properties() },
                { id: "comments", label: m.templates_edit_tab_comments() },
                { id: "preview", label: m.templates_edit_preview() },
              ]}
              activeId={rightRail}
              onChange={(id) => onRightRailChange(id as "properties" | "comments" | "preview")}
            />

            <div className="p-4 space-y-3 max-w-xl">
              {rightRail === "properties" && (
                <ItemPropertiesPanel
                  selectedItem={selectedItem}
                  sectionItems={sectionItems}
                  updateItem={updateItem}
                  choicesText={choicesText}
                  setChoicesText={setChoicesText}
                />
              )}

              {rightRail === "comments" && selectedItem.type === "rich" && (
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

              {rightRail === "preview" && (
                <ItemPreviewPanel selectedItem={selectedItem} categoryColor={categoryColor} />
              )}
            </div>
          </aside>
        )}
    </>
  );
}
