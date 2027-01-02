/**
 * The equipment check panel's props and the recognised-equipment shapes
 * it codes against. Split from `EquipmentCheckPanel.tsx` for the size
 * ratchet; the panel re-exports the props type.
 */
import type { ItemAttribute } from "../../shared/types";
import type { CustomDefect } from "../../shared/custom-defects";
import { recognizeEquipmentAttributes, inferEquipmentType } from "../../shared/equipment-attributes";
import { decodeSerialAge } from "../../shared/serial-decode";
import type { ItemAttributeValue } from "./ItemAttributesPanel";
import type {
  EquipmentCategoryLike, SerialDecodeResult,
} from "./equipment-check-logic";

type EquipmentFieldKey =
  | "brand"
  | "model"
  | "serial"
  | "year"
  | "age"
  | "manufactureDate"
  | "fdNumber"
  | "fuel"
  | "equipmentType";

export interface RecognizedGroup {
  unit?: string;
  fields: Partial<Record<EquipmentFieldKey, ItemAttribute | string>>;
  values: Partial<Record<EquipmentFieldKey, string | number | null | undefined>>;
}

export interface RecognizedEquipment {
  fields: Partial<Record<EquipmentFieldKey, ItemAttribute | string>>;
  values: Partial<Record<EquipmentFieldKey, string | number | null | undefined>>;
  groups?: RecognizedGroup[];
}

// The recognition and decode contracts live in shared/; these casts keep the
// panel coded against the agreed shapes without depending on their exact
// declared signatures.
export const recognize = recognizeEquipmentAttributes as unknown as (
  attributes: ItemAttribute[],
  values: Record<string, ItemAttributeValue>,
) => RecognizedEquipment;
export const inferType = inferEquipmentType as unknown as (
  label: string,
  sectionTitle?: string,
) => string | undefined;
export const decodeAge = decodeSerialAge as unknown as (input: {
  brand: string;
  model: string;
  serial: string;
  fdNumber?: string;
  equipmentType?: string;
}) => SerialDecodeResult;

export interface EquipmentCheckPanelProps {
  inspectionId?: string;
  /** The report being edited; separates sibling reports' check state. */
  reportId?: string;
  /** The unit scope findings are keyed by; null/undefined is the common scope. */
  unitId?: string | null;
  sectionId?: string;
  itemId: string;
  itemLabel: string;
  sectionTitle?: string;
  attributes: ItemAttribute[];
  values: Record<string, ItemAttributeValue>;
  /** Custom defects already on the item, so a kept proposal shows checked. */
  customDefects: CustomDefect[];
  defectCategories?: EquipmentCategoryLike[];
  categoryColor?: Map<string, string>;
  onItemAttribute?: (itemId: string, attributeId: string, value: ItemAttributeValue) => void;
  onAddCustomDefect?: (input: { title: string; comment: string; category: string }) => void;
  /** Rewrite a kept proposal comment when a notice leaves its tier. */
  onUpdateCustomDefect?: (input: {
    id: string; title: string; comment: string; category: string; included: boolean;
  }) => void;
  onToggleCustomDefect?: (customId: string, included: boolean) => void;
}

