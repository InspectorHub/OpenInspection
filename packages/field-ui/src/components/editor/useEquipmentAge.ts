/**
 * Age decoding and the lifespan reference for `EquipmentCheckGroup`:
 * the local serial decode, its candidate years, and the Use-year write
 * landing in the manufacture-date/year/age attribute. Split from the
 * panel for the size ratchet.
 */
import { useMemo, useState } from "react";
import type { ItemAttribute } from "../../shared/types";
import { inferEquipmentType } from "../../shared/equipment-attributes";
import { lifespanReference } from "../../shared/equipment-lifespan";
import {
  equipmentFieldId, equipmentFieldType, equipmentManufactureDateValue,
  equipmentNumberValue, type SerialDecodeResult,
} from "./equipment-check-logic";
import {
  decodeAge, type EquipmentCheckPanelProps, type RecognizedGroup,
} from "./equipment-check-types";

export interface EquipmentAgeDeps {
  brand: string;
  model: string;
  serial: string;
  fdNumber: string;
  equipmentType: string | undefined;
  manufactureYear: number | undefined;
  recognized: RecognizedGroup;
  attributes: ItemAttribute[];
  itemId: string;
  onItemAttribute: EquipmentCheckPanelProps["onItemAttribute"];
  readOnly: boolean;
}

export function useEquipmentAge(deps: EquipmentAgeDeps) {
  const {
    brand, model, serial, fdNumber, equipmentType, manufactureYear,
    recognized, attributes, itemId, onItemAttribute, readOnly,
  } = deps;
const [pickedYear, setPickedYear] = useState<number | undefined>(undefined);

// Age decoding is local, so its year is known before any check runs: a
// single candidate (or the inspector's pick among candidates) feeds the
// recall check as the manufacture year, and the panel never asks
// "Made after …?" about a year it already decoded. A low-confidence
// decode is not knowledge and feeds nothing.
const decode = useMemo<SerialDecodeResult | null>(() => {
  if (!brand || (!serial && !fdNumber)) return null;
  return decodeAge({
    brand,
    model,
    serial,
    ...(fdNumber ? { fdNumber } : {}),
    ...(equipmentType ? { equipmentType } : {}),
  });
}, [brand, model, serial, fdNumber, equipmentType]);
const decodedYears = decode
  ? [...new Set(decode.candidates.map((c) => c.year))].sort((a, b) => a - b)
  : [];
// A pick from an earlier decode counts only while it is still a
// candidate of the current one.
const validPickedYear = pickedYear !== undefined && decodedYears.includes(pickedYear)
  ? pickedYear
  : undefined;
const decodedYear = decode && decode.confidence !== "low"
  ? (decodedYears.length === 1 ? decodedYears[0] : validPickedYear)
  : undefined;
const knownManufactureYear = manufactureYear ?? decodedYear;

const candidateYears = decodedYears;
const manufactureDateField = recognized.fields.manufactureDate;
const yearField = recognized.fields.year;
const ageField = recognized.fields.age;
// The manufacture date keeps the month, so it is the first landing
// spot; year and age keep only the year.
const targetField = manufactureDateField ?? yearField ?? ageField;
const currentYear = new Date().getFullYear();
const recordedYear =
  manufactureYear ??
  (equipmentNumberValue(recognized.values.age) !== undefined
    ? currentYear - (equipmentNumberValue(recognized.values.age) as number)
    : undefined);
// Typical-lifespan reference beside the age: a planning range with its
// disclaimer, never a rating input. The recorded type may be free text
// ("Water heater"), so it is inferred/normalized to the category keys.
const lifespan = lifespanReference({
  equipmentType: equipmentType
    ? inferEquipmentType(equipmentType)
      ?? equipmentType.toLowerCase().replace(/[\s-]+/g, "_")
    : undefined,
  manufactureYear: recordedYear,
  asOfYear: currentYear,
});
const useYear = (year: number) => {
  if (candidateYears.length > 1) setPickedYear(year);
  const id = equipmentFieldId(targetField);
  if (!id || !onItemAttribute || readOnly) return;
  if (manufactureDateField) {
    const candidate = decode?.candidates.find((c) => c.year === year) ?? { year };
    onItemAttribute(
      itemId,
      id,
      equipmentManufactureDateValue(
        candidate,
        equipmentFieldType(targetField, attributes),
      ),
    );
    return;
  }
  const value = yearField ? year : currentYear - year;
  onItemAttribute(
    itemId,
    id,
    equipmentFieldType(targetField, attributes) === "number" ? value : String(value),
  );
};
const canUseYear = Boolean(targetField && onItemAttribute && !readOnly);
const monthNotStored = Boolean(
  !manufactureDateField && (yearField || ageField),
);

  return {
    decode, candidateYears, recordedYear, canUseYear, useYear,
    monthNotStored, lifespan, knownManufactureYear, pickedYear: validPickedYear,
  };
}
