import type { EquipmentRecallInput } from "../../data-source-types";

/**
 * Assemble one unit's recall-check input, including the check-metadata
 * context publish readiness reads. Split from `EquipmentCheckGroup.tsx`
 * for the size ratchet.
 */
export function buildEquipmentRecallInput(args: {
  brand: string;
  model: string;
  serial?: string;
  equipmentType?: string;
  manufactureYear?: number;
  fuel?: string;
  inspectionId?: string | null;
  reportId?: string | null;
  unitId?: string | null;
  sectionId?: string | null;
  itemId: string;
  groupUnit?: string;
}): EquipmentRecallInput {
  const {
    brand, model, serial, equipmentType, manufactureYear, fuel,
    inspectionId, reportId, unitId, sectionId, itemId, groupUnit,
  } = args;
  return {
    brand,
    model,
    ...(serial ? { serial } : {}),
    ...(equipmentType ? { equipmentType } : {}),
    ...(manufactureYear !== undefined ? { manufactureYear } : {}),
    ...(fuel ? { fuel } : {}),
    // Check-metadata context for publish readiness; the session key and
    // input hash deliberately ignore it (identity is brand/model/serial).
    ...(inspectionId && sectionId
      ? {
          context: {
            inspectionId,
            ...(reportId ? { reportId } : {}),
            ...(unitId ? { unitId } : {}),
            sectionId,
            itemId,
            ...(groupUnit ? { group: groupUnit } : {}),
          },
        }
      : {}),
  };
}
