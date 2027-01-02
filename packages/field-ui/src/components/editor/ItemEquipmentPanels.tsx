/**
 * The equipment panels under an item's attributes: age decoding + the
 * recall check, and the nameplate reading entry. Mounted by
 * `ItemEditor` (which is at its size cap); each panel renders itself
 * off when its fields or host resource are absent.
 */
import { EquipmentCheckPanel } from "./EquipmentCheckPanel";
import { NameplateIdentifyPanel } from "./NameplateIdentifyPanel";
import type { ItemAttributeValue } from "./ItemAttributesPanel";
import type { StripPhoto } from "../media-studio/ItemPhotoStrip";
import type { ItemEditorProps } from "./item-editor-props";
import type { CustomDefect } from "../../shared/custom-defects";

export function ItemEquipmentPanels(props: Pick<
  ItemEditorProps,
  | "item" | "sectionTitle" | "sectionId" | "unitId" | "result"
  | "defectCategories" | "categoryColor"
  | "onItemAttribute" | "onAddCustomDefect" | "onUpdateCustomDefect"
  | "onToggleCustomDefect" | "onAddAttributes"
  | "nameplateTemplateEligibility" | "inspectionId" | "reportId"
> & { customDefects: CustomDefect[] }) {
  const { item, result } = props;
  if (!item?.attributes || item.attributes.length === 0) return null;
  const values = (result.attributes as Record<string, ItemAttributeValue>) ?? {};
  return (
    <>
      {/* Equipment age decoding + recall check, under the attributes it
          reads and above the rating; renders itself off without
          recognised brand/model/serial fields. */}
      <EquipmentCheckPanel
        inspectionId={props.inspectionId}
        reportId={props.reportId ?? undefined}
        unitId={props.unitId ?? undefined}
        sectionId={props.sectionId}
        itemId={item.id}
        itemLabel={item.label}
        sectionTitle={props.sectionTitle}
        attributes={item.attributes}
        values={values}
        customDefects={props.customDefects}
        defectCategories={props.defectCategories}
        categoryColor={props.categoryColor}
        onItemAttribute={props.onItemAttribute}
        onAddCustomDefect={props.onAddCustomDefect}
        onUpdateCustomDefect={props.onUpdateCustomDefect
          ? (input) => props.onUpdateCustomDefect?.({ ...input, category: input.category as never })
          : undefined}
        onToggleCustomDefect={props.onToggleCustomDefect}
      />
      {/* Nameplate reading entry: renders only when the host provides
          resources.nameplateIdentify (BYO key) and the item has
          equipment fields and photos. */}
      <NameplateIdentifyPanel
        inspectionId={props.inspectionId ?? ""}
        reportId={props.reportId ?? undefined}
        unitId={props.unitId ?? undefined}
        itemId={item.id}
        itemLabel={item.label}
        attributes={item.attributes}
        values={values}
        photos={((result.photos as StripPhoto[]) ?? [])
          // Pending uploads have no stored key yet; sending an empty
          // photo id would fail the whole read.
          .filter((photo) => photo.mediaType !== "video"
            && !photo.pendingUpload && Boolean(photo.key))
          .map((photo) => ({ photoId: photo.key }))}
        onItemAttribute={props.onItemAttribute
          ? (id, attributeId, value) => props.onItemAttribute?.(id, attributeId, value)
          : undefined}
        onAddAttributes={props.onAddAttributes}
        templateEligibility={props.nameplateTemplateEligibility}
      />
    </>
  );
}
