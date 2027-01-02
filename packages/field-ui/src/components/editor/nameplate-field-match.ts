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
  year: ["year", "yearmade", "manufactureyear", "yearmanufactured", "yearofmanufacture"],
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
  for (const raw of [attribute.id, attribute.name]) {
    const key = normalizeKey(raw);
    const exact = ALIAS_TO_FIELD.get(key);
    if (exact) return { field: exact };
  }
  const key = normalizeKey(attribute.name);
  let best: MatchedAttributeField | undefined;
  for (const [alias, field] of ALIAS_TO_FIELD) {
    if (key.length > alias.length && key.endsWith(alias)) {
      const unit = key.slice(0, key.length - alias.length);
      if (!best || alias.length > normalizeKey(best.field).length) best = { field, unit };
    }
  }
  return best;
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
  const type = normalizeKey(plate.fields.equipmentType?.value ?? "");
  if (!type) return true;
  const accepted = UNIT_SYNONYMS[unit] ?? [unit];
  return accepted.some((word) => type.includes(word) || word.includes(type));
}

