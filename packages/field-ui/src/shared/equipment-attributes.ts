import type { ItemAttribute } from "./types";

/**
 * Canonical equipment semantics over free-named template attributes.
 *
 * Templates name their fields freely ("Brand", "Brand/Manufacturer", "S/N"),
 * so anything that needs to know which attribute holds the brand, model or
 * serial number goes through this alias layer instead of matching one exact
 * spelling. Matching is on the attribute id AND name, insensitive to case,
 * spacing and punctuation. The first attribute that maps to a field wins.
 */

export type EquipmentField =
  | "brand"
  | "model"
  | "serial"
  | "year"
  | "age"
  | "fdNumber"
  | "fuel"
  | "equipmentType";

export interface EquipmentAttributes {
  fields: Partial<Record<EquipmentField, ItemAttribute>>;
  values: Partial<Record<EquipmentField, string>>;
}

const ALIASES: Record<EquipmentField, string[]> = {
  brand: ["brand", "make", "manufacturer", "brandmanufacturer"],
  model: ["model", "modelno", "modelnumber"],
  serial: ["serial", "serialno", "serialnumber", "sn"],
  year: ["year", "yearmade", "manufactureyear", "yearmanufactured", "yearofmanufacture"],
  age: ["age"],
  fdNumber: ["fd", "fdnumber"],
  fuel: ["fuel", "fueltype"],
  equipmentType: ["equipmenttype"],
};

const ALIAS_TO_FIELD = new Map<string, EquipmentField>(
  (Object.entries(ALIASES) as [EquipmentField, string[]][]).flatMap(([field, aliases]) =>
    aliases.map((alias) => [alias, field] as const),
  ),
);

/** Lowercase and drop everything that is not a letter or digit. */
function normalizeKey(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function recognizeEquipmentAttributes(
  attributes: ItemAttribute[] | undefined,
  values: Record<string, unknown> | undefined,
): EquipmentAttributes {
  const fields: Partial<Record<EquipmentField, ItemAttribute>> = {};
  const recognized: Partial<Record<EquipmentField, string>> = {};
  for (const attribute of attributes ?? []) {
    const field = ALIAS_TO_FIELD.get(normalizeKey(attribute.id)) ?? ALIAS_TO_FIELD.get(normalizeKey(attribute.name));
    if (!field || fields[field]) continue;
    fields[field] = attribute;
    const raw = values?.[attribute.id];
    if (typeof raw === "string" || typeof raw === "number") {
      const value = String(raw).trim();
      if (value) recognized[field] = value;
    }
  }
  return { fields, values: recognized };
}

export type EquipmentType =
  | "water_heater"
  | "furnace"
  | "air_conditioner"
  | "heat_pump"
  | "boiler"
  | "refrigerator"
  | "freezer"
  | "oven"
  | "dishwasher"
  | "range"
  | "washer"
  | "dryer"
  | "microwave"
  | "appliance"
  | "hvac";

/**
 * Guess the equipment type from an item label (and optionally its section
 * title). Specific appliances win over generic HVAC/appliance wording, and
 * the label wins over the section. Returns undefined when nothing matches —
 * callers must not treat a guess as fact; it only routes serial decoding and
 * recall matching, both of which say when the type was assumed.
 */
export function inferEquipmentType(label: string, sectionTitle?: string): string | undefined {
  return matchEquipmentType(label) ?? (sectionTitle ? matchEquipmentType(sectionTitle) : undefined);
}

// Explicit appliance names win over generic aliases: a hot-water boiler is
// a boiler (not a water heater), a laundry dryer is a dryer (not a washer),
// and freezer/oven stay distinct because the recall library files notices
// under those exact categories.
const TYPE_PATTERNS: [EquipmentType, RegExp][] = [
  ["boiler", /\bboiler\b/],
  ["water_heater", /\b(water\s*heater|tankless|hot\s*water)\b/],
  ["heat_pump", /\bheat\s*pump\b/],
  ["furnace", /\bfurnace\b/],
  ["air_conditioner", /\b(air\s*condition\w*|condenser|a\/?c\s*unit|cooling\s*unit)\b/],
  ["refrigerator", /\b(refrigerator|fridge)\b/],
  ["freezer", /\bfreezer\b/],
  ["dishwasher", /\bdishwasher\b/],
  ["microwave", /\bmicrowave\b/],
  ["range", /\b(range|stove|cooktop)\b/],
  ["oven", /\boven\b/],
  ["washer", /\b(washer|washing\s*machine)\b/],
  ["dryer", /\bdryer\b/],
  ["washer", /\blaundry\b/],
  ["hvac", /\b(hvac|heating|cooling|air\s*handler|ductwork)\b/],
  ["appliance", /\bappliances?\b/],
];

function matchEquipmentType(text: string): EquipmentType | undefined {
  const normalized = text.toLowerCase();
  for (const [type, pattern] of TYPE_PATTERNS) {
    if (pattern.test(normalized)) return type;
  }
  return undefined;
}
