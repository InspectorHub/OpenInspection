/**
 * Which canonical nameplate field an attribute holds, including
 * unit-prefixed names. Split from `nameplate-sheet-logic.ts` for the
 * size ratchet; that module re-exports these.
 */
import type { ItemAttribute } from "../../shared/types";
import type { NameplateFieldKey, PlateReading } from "../../shared/nameplate";

export type SheetFieldKey = NameplateFieldKey | "year" | "age" | "manufactureDate";

const FIELD_ALIASES: Record<SheetFieldKey, string[]> = {
  brand: ["brand", "make", "manufacturer", "brandmanufacturer"],
  model: ["model", "modelno", "modelnumber"],
  serial: ["serial", "serialno", "serialnumber", "sn"],
  equipmentType: ["equipmenttype", "type"],
  fuel: ["fuel", "fueltype"],
  capacity: ["capacity", "gallons", "tonnage", "size"],
  voltage: ["voltage", "volts"],
  refrigerant: ["refrigerant"],
  fdNumber: ["fd", "fdnumber"],
  year: ["year", "yearmade", "manufactureyear", "manufacturedyear", "yearmanufactured", "yearofmanufacture"],
  age: ["age"],
  manufactureDate: ["manufacturedate", "mfgdate", "datemanufactured", "manufactured"],
};

const ALIAS_TO_FIELD = new Map<string, SheetFieldKey>(
  (Object.entries(FIELD_ALIASES) as Array<[SheetFieldKey, string[]]>).flatMap(([field, aliases]) =>
    aliases.map((alias) => [alias, field] as const)),
);

function normalizeKey(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export interface MatchedAttributeField {
  field: SheetFieldKey;
  /** Unit prefix the attribute name carries ("condenser" in "Condenser serial"). */
  unit?: string;
}

/**
 * Which canonical field an attribute holds, including unit-prefixed
 * names: "Condenser serial" is a serial for the condenser unit. The
 * longest alias suffix wins so "manufacturedate" is not read as a
 * unit-prefixed "date".
 */
export function matchAttributeField(attribute: ItemAttribute): MatchedAttributeField | undefined {
  // The name wins over the id, exact before unit-prefixed: an attribute
  // with id "serial" named "Condenser serial" is the condenser's serial,
  // and reading the id first would drop the unit. The longest alias
  // suffix wins, measured by the alias that matched — not by the
  // canonical field name, whose length says nothing about the match.
  for (const raw of [attribute.name, attribute.id]) {
    const key = normalizeKey(raw);
    const exact = ALIAS_TO_FIELD.get(key);
    if (exact) return { field: exact };
    let best: MatchedAttributeField | undefined;
    let bestAliasLength = 0;
    for (const [alias, field] of ALIAS_TO_FIELD) {
      if (key.length > alias.length && key.endsWith(alias)
        && alias.length > bestAliasLength) {
        best = { field, unit: key.slice(0, key.length - alias.length) };
        bestAliasLength = alias.length;
      }
    }
    if (best) return best;
  }
  return undefined;
}

const UNIT_SYNONYMS: Record<string, string[]> = {
  condenser: ["condenser", "airconditioner", "ac", "cooling"],
  airhandler: ["airhandler", "furnace", "hvac", "heating"],
  furnace: ["furnace", "airhandler", "heating"],
  waterheater: ["waterheater", "tankless"],
};

/**
 * Whether a unit-prefixed attribute may be filled from this plate.
 * Unprefixed attributes take any plate; a plate whose type could not be
 * read may fill anything (the inspector chose the plate); a typed plate
 * fills only its own unit's attributes.
 */
export function unitMatchesPlate(unit: string | undefined, plate: PlateReading): boolean {
  if (!unit) return true;
  const rawType = plate.fields.equipmentType?.value ?? "";
  const type = normalizeKey(rawType);
  if (!type) return true;
  const tokens = new Set(
    rawType.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean),
  );
  // "A/C unit" is the condenser abbreviation spelled with a slash.
  if (/\ba\s*\/\s*c\b/i.test(rawType)) tokens.add("ac");
  const accepted = Object.hasOwn(UNIT_SYNONYMS, unit)
    ? UNIT_SYNONYMS[unit] : [unit];
  return accepted.some((word) => {
    if (type === word || tokens.has(word)) return true;
    // Bounded substring: a short synonym ("ac") must never match inside
    // an unrelated word ("furnace"), and a short type must not match
    // inside a longer synonym either. Longer words may still match a
    // compound type ("condenserunit" contains "condenser").
    if (word.length >= 5 && type.includes(word)) return true;
    if (type.length >= 5 && word.includes(type)) return true;
    return false;
  });
}

