import type { ItemAttribute } from "../../shared/types";
import { choiceLabel, choiceValue } from "../../shared/template-choices";

/**
 * Validate a plate reading against its destination attribute's type and
 * declared unit. Split from `nameplate-sheet-logic.ts` for the size
 * ratchet; the sheet builder is the only caller.
 */

const UNIT_SYNONYMS: Record<string, string> = {
  l: "l", litre: "l", litres: "l", liter: "l", liters: "l",
  gal: "gal", gallon: "gal", gallons: "gal",
  kg: "kg", lb: "lb", lbs: "lb", pound: "lb", pounds: "lb",
  kw: "kw", btu: "btu", btuh: "btu", ton: "ton", tons: "ton",
  v: "v", volt: "v", volts: "v", a: "a", amp: "a", amps: "a",
  hz: "hz", psi: "psi", in: "in", inch: "in", inches: "in",
  cm: "cm", mm: "mm", m: "m", ft: "ft", feet: "ft",
};

const UNIT_CONVERSIONS: Record<string, number> = {
  "l->gal": 0.264172, "gal->l": 3.78541,
  "kg->lb": 2.20462, "lb->kg": 0.453592,
  "ton->btu": 12000, "btu->ton": 1 / 12000,
  "kw->btu": 3412.14, "btu->kw": 1 / 3412.14,
  "in->cm": 2.54, "cm->in": 1 / 2.54,
  "mm->in": 1 / 25.4, "in->mm": 25.4,
  "ft->m": 0.3048, "m->ft": 1 / 0.3048,
};

function normalizeUnit(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const key = raw.toLowerCase().replace(/[^a-z]/g, "");
  return Object.hasOwn(UNIT_SYNONYMS, key)
    ? UNIT_SYNONYMS[key] : (key || undefined);
}

/** Validate a reading against the attribute's type. Returns the value to
 *  store, or the reason it cannot land there. */
export function coerceForAttribute(
  attribute: ItemAttribute,
  value: string,
): { value: string } | { reason: string } {
  if (attribute.type === "select" || attribute.type === "multi_select") {
    const choices = attribute.choices ?? [];
    const match = choices.find(
      (c) => choiceValue(c).toLowerCase() === value.toLowerCase()
        || choiceLabel(c).toLowerCase() === value.toLowerCase(),
    );
    if (!match) {
      return { reason: `"${value}" is not one of the ${attribute.name} options` };
    }
    return { value: choiceValue(match) };
  }
  if (attribute.type === "number") {
    const numeric = /^\s*(-?(?:\d+(?:\.\d+)?|\.\d+))\s*([A-Za-z][A-Za-z/]*)?\s*$/.exec(value.replace(/,/g, ""));
    if (!numeric) return { reason: `"${value}" is not a number for ${attribute.name}` };
    // A reading in a different unit than the attribute declares must
    // convert or go to Also — storing "151" from "151 L" into a gallons
    // field silently changes the equipment's recorded size.
    const declaredUnit = normalizeUnit(attribute.unit);
    const readingUnit = normalizeUnit(numeric[2]);
    if (declaredUnit && readingUnit && declaredUnit !== readingUnit) {
      const conversionKey = `${readingUnit}->${declaredUnit}`;
      const factor = Object.hasOwn(UNIT_CONVERSIONS, conversionKey)
        ? UNIT_CONVERSIONS[conversionKey] : undefined;
      if (factor === undefined) {
        return {
          reason: `"${value}" is in ${numeric[2]}, but ${attribute.name} is in ${attribute.unit}`,
        };
      }
      const converted = Math.round(Number(numeric[1]) * factor * 100) / 100;
      return { value: String(converted) };
    }
    return { value: numeric[1] };
  }
  if (attribute.type === "date") {
    const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? new Date(`${value}T00:00:00Z`) : null;
    if (!parsedDate || Number.isNaN(parsedDate.getTime())
      || parsedDate.toISOString().slice(0, 10) !== value) {
      return { reason: `"${value}" is not a date for ${attribute.name}` };
    }
    return { value };
  }
  if (attribute.type === "boolean") {
    return { reason: `"${value}" cannot fill the yes/no field ${attribute.name}` };
  }
  return { value };
}

