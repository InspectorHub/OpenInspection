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
// A pick belongs to the decoder inputs it was made for: the same year
// appearing among a different unit's candidates is not the same pick.
const decodeKey = JSON.stringify([brand, model, serial, fdNumber, equipmentType ?? ""]);
const [picked, setPicked] = useState<{ key: string; year: number } | undefined>(undefined);
const pickedYear = picked?.key === decodeKey ? picked.year : undefined;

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
const attributeOf = (field: typeof manufactureDateField) => {
  const id = equipmentFieldId(field);
  return id ? attributes.find((a) => a.id === id) : undefined;
};
// The destination must be able to hold the value: a numeric
// manufacture-date field takes the year number (never "Mar 2015"), a
// select takes only a year it offers, a boolean takes nothing. An
// incompatible first choice falls back to year, then age.
const writeYearTo = (
  field: typeof manufactureDateField, kind: "manufacture" | "year" | "age", year: number,
): boolean => {
  const id = equipmentFieldId(field);
  if (!id || !onItemAttribute) return false;
  const attribute = attributeOf(field);
  const type = equipmentFieldType(field, attributes);
  if (type === "boolean") return false;
  if (kind !== "manufacture" && type === "date") return false;
  const candidate = decode?.candidates.find((c) => c.year === year) ?? { year };
  const numericValue = kind === "age" ? currentYear - year : year;
  const textValue = kind === "manufacture"
    ? equipmentManufactureDateValue(candidate, type)
    : String(numericValue);
  if (type === "select" || type === "multi_select") {
    const choices = (attribute?.choices ?? []).map((choice) =>
      typeof choice === "string" ? choice : choice.value);
    const offered = choices.find(
      (choice) => choice.toLowerCase() === textValue.toLowerCase()
        || choice === String(year),
    );
    if (!offered) return false;
    onItemAttribute(itemId, id, type === "multi_select" ? [offered] : offered);
    return true;
  }
  if (type === "number") {
    onItemAttribute(itemId, id, numericValue);
    return true;
  }
  onItemAttribute(itemId, id, textValue);
  return true;
};
const useYear = (year: number) => {
  if (!onItemAttribute || readOnly) return;
  const written = (manufactureDateField
      && writeYearTo(manufactureDateField, "manufacture", year))
    || (yearField && writeYearTo(yearField, "year", year))
    || (ageField && writeYearTo(ageField, "age", year));
  // The pick drives the recall input; record it only when a write
  // actually landed, never for a destination that refused the value.
  if (written && candidateYears.length > 1) setPicked({ key: decodeKey, year });
};
const canWriteYear = (
  field: typeof manufactureDateField, kind: "manufacture" | "year" | "age",
): boolean => {
  if (!field) return false;
  const type = equipmentFieldType(field, attributes);
  if (type === "boolean") return false;
  if (kind !== "manufacture" && type === "date") return false;
  if (type === "select" || type === "multi_select") {
    const choices = (attributeOf(field)?.choices ?? []).map((choice) =>
      typeof choice === "string" ? choice : choice.value);
    const years = candidateYears.length > 0 ? candidateYears
      : decodedYear !== undefined ? [decodedYear] : [];
    return years.some((year) => choices.some(
      (choice) => choice === String(year)
        || choice.toLowerCase() === equipmentManufactureDateValue(
          { year }, type).toLowerCase(),
    ));
  }
  return true;
};
const canUseYear = Boolean(
  (canWriteYear(manufactureDateField, "manufacture")
    || canWriteYear(yearField, "year")
    || canWriteYear(ageField, "age"))
  && onItemAttribute && !readOnly,
);
const monthNotStored = Boolean(
  !manufactureDateField && (yearField || ageField),
);

  return {
    decode, candidateYears, recordedYear, canUseYear, useYear,
    monthNotStored, lifespan, knownManufactureYear, pickedYear: validPickedYear,
  };
}
