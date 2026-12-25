// The template editor's three authoring surfaces (#522), each in the form
// its layout band needs: the sections rail (desktop column or drawer), the
// item list (desktop column, tablet pane, or phone drawer), and the editor
// surface (item properties, full preview, or the pick-an-item placeholder).
// TemplateEditLayout arranges them; the route owns the state behind them.
// Split out of app/routes/template-edit.tsx at the file-size ceiling.
import type { ComponentProps } from "react";
import { SectionRail } from "@core/field-ui/components/editor-shared/SectionRail";
import { ItemList } from "@core/field-ui/components/editor-shared/ItemList";
import type { EditorLayout } from "@core/field-ui/hooks/useBreakpoint";
import { SectionAuthorHeader } from "~/components/template/SectionAuthorHeader";
import { TemplateFullPreview } from "~/components/template/TemplateFullPreview";
import { TemplateEditRightRail } from "~/components/template/TemplateEditRightRail";
import type { TemplateSection } from "~/components/template/types";
import { m } from "~/paraglide/messages";

type SectionRailProps = ComponentProps<typeof SectionRail>;
type ItemListProps = ComponentProps<typeof ItemList>;

export interface TemplateSectionRailProps {
  /** Drawer form: fills the sheet instead of the 200px column. */
  fullWidth: boolean;
  sections: SectionRailProps["sections"];
  activeSectionId: string;
  onSelect: (sectionId: string) => void;
  onAddSection: () => void;
  onDuplicateSection: SectionRailProps["onDuplicateSection"];
  onRenameSection: SectionRailProps["onRenameSection"];
  onMoveSection: SectionRailProps["onMoveSection"];
  onDeleteSection: SectionRailProps["onDeleteSection"];
  onReorderSection: SectionRailProps["onReorderSection"];
}

export function TemplateSectionRail(props: TemplateSectionRailProps) {
  const { fullWidth, activeSectionId, ...rest } = props;
  return <SectionRail mode="author" fullWidth={fullWidth} activeSection={activeSectionId} {...rest} />;
}

export type TemplateItemListVariant = "column" | "pane" | "drawer";

export interface TemplateItemListProps {
  variant: TemplateItemListVariant;
  section: TemplateSection | undefined;
  sections: TemplateSection[];
  activeSection: number;
  previewMode: boolean;
  editingItem: string | null;
  renameSection: ComponentProps<typeof SectionAuthorHeader>["renameSection"];
  updateSections: ComponentProps<typeof SectionAuthorHeader>["updateSections"];
  onSelectItem: (itemId: string) => void;
  onAddItem: ItemListProps["onAddItem"];
  onAddSubItem: ItemListProps["onAddSubItem"];
  onDuplicateItem: ItemListProps["onDuplicateItem"];
  onRenameItem: ItemListProps["onRenameItem"];
  onDeleteItem: ItemListProps["onDeleteItem"];
  onCustomizeRating: ItemListProps["onCustomizeRating"];
  onMoveItem: ItemListProps["onMoveItem"];
  onReorderItem: ItemListProps["onReorderItem"];
}

export function TemplateItemList(props: TemplateItemListProps) {
  const { variant, section, sections, activeSection, previewMode, editingItem } = props;
  return (
    <>
      {section && (
        <SectionAuthorHeader
          section={section}
          activeSection={activeSection}
          renameSection={props.renameSection}
          updateSections={props.updateSections}
        />
      )}
      {previewMode && variant === "column" ? (
        // Desktop preview lives in the item column, as before; on
        // phone/tablet the preview is the editor surface instead.
        <div className="flex-1 overflow-y-auto p-3"><TemplateFullPreview sections={sections} /></div>
      ) : section ? (
        <ItemList
          mode="author"
          pane={variant === "pane"}
          fullWidth={variant === "drawer"}
          items={section.items}
          sectionId={section.id}
          activeItemId={editingItem}
          onSelect={props.onSelectItem}
          onAddItem={props.onAddItem}
          onAddSubItem={props.onAddSubItem}
          onDuplicateItem={props.onDuplicateItem}
          onRenameItem={props.onRenameItem}
          onDeleteItem={props.onDeleteItem}
          onCustomizeRating={props.onCustomizeRating}
          onMoveItem={props.onMoveItem}
          onReorderItem={props.onReorderItem}
        />
      ) : (
        <div className="flex-1 flex items-center justify-center p-4 text-center text-[13px] text-ih-fg-3">
          {m.templates_edit_empty_add_section()}
        </div>
      )}
    </>
  );
}

export interface TemplateEditorSurfaceProps extends ComponentProps<typeof TemplateEditRightRail> {
  layout: EditorLayout;
  sections: TemplateSection[];
}

/**
 * The main editor surface. On phone/tablet the full preview takes this
 * surface (the desktop keeps it in the item column), and with no item
 * picked it says how to pick one instead of sitting blank behind the
 * trigger bar. Desktop renders the right rail exactly as before.
 */
export function TemplateEditorSurface(props: TemplateEditorSurfaceProps) {
  const { layout, sections, ...rail } = props;
  if (rail.previewMode && layout !== "desktop") {
    return (
      <div className="flex-1 overflow-y-auto bg-ih-bg-card p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <TemplateFullPreview sections={sections} />
      </div>
    );
  }
  if (!rail.previewMode && !rail.selectedItem && rail.rightRail !== "custom" && layout !== "desktop") {
    return (
      <div className="flex flex-1 items-center justify-center bg-ih-bg-card p-6 text-center text-[13px] text-ih-fg-3">
        {sections.length === 0 ? m.templates_edit_empty_add_section() : m.templates_edit_pick_item()}
      </div>
    );
  }
  return <TemplateEditRightRail {...rail} />;
}
