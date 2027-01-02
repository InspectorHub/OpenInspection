import type { ItemAttribute } from "./types";

/**
 * Canonical equipment semantics over free-named template attributes.
 *
 * Templates name their fields freely ("Brand", "Brand/Manufacturer", "S/N"),
 * so anything that needs to know which attribute holds the brand, model or
 * serial number goes through this alias layer instead of matching one exact
 * spelling. Matching is on the attribute id AND name, insensitive to case,
 * spacing and punctuation. The first attribute that maps to a field wins.
 *
 * A field name may carry a unit prefix ("Condenser serial", "Air handler
 * model"): the alias is matched as the trailing words and the words before
 * it name the unit, so a two-unit item (condenser + air handler sharing one
 * item) recognizes one group per unit instead of no equipment fields at
 * all. Unprefixed fields form their own group.
 */

export type EquipmentField =
  | "brand"
  | "model"
  | "serial"
  | "year"
  | "age"
  | "manufactureDate"
  | "fdNumber"
  | "fuel"
  | "equipmentType";

export interface EquipmentAttributeGroup {
  /** Unit prefix as written ("Condenser", "Air handler"); undefined for unprefixed fields. */
  unit?: string;
  fields: Partial<Record<EquipmentField, ItemAttribute>>;
  values: Partial<Record<EquipmentField, string>>;
}

export interface EquipmentAttributes {
  /** The unprefixed group when present, else the first group: the single-unit reading. */
  fields: Partial<Record<EquipmentField, ItemAttribute>>;
  values: Partial<Record<EquipmentField, string>>;
  /** Every recognized unit group, in first-appearance order. */
  groups: EquipmentAttributeGroup[];
}

/** Alias spellings as word sequences, so a unit prefix can precede them. */
const ALIASES: Record<EquipmentField, string[][]> = {
  brand: [["brand"], ["make"], ["manufacturer"], ["brand", "manufacturer"]],
  model: [["model"], ["model", "no"], ["model", "number"]],
  serial: [["serial"], ["serial", "no"], ["serial", "number"], ["s", "n"], ["sn"]],
  year: [
    ["year"],
    ["year", "made"],
    ["manufacture", "year"],
    ["manufactured", "year"],
    ["year", "manufactured"],
    ["year", "of", "manufacture"],
  ],
  age: [["age"]],
  manufactureDate: [
    ["manufacture", "date"],
    ["manufactured", "date"],
    ["mfg", "date"],
    ["date", "manufactured"],
    ["date", "of", "manufacture"],
  ],
  fdNumber: [["fd"], ["fd", "number"]],
  fuel: [["fuel"], ["fuel", "type"]],
  equipmentType: [["equipment", "type"]],
};

const ALIAS_SEQUENCES: Array<{ field: EquipmentField; words: string[] }> = (
  Object.entries(ALIASES) as [EquipmentField, string[][]][]
).flatMap(([field, aliases]) => aliases.map((words) => ({ field, words })));

/** Joined spellings ("yearmade", "brandmanufacturer") matched whole, with no prefix. */
const JOINED_ALIASES = new Map<string, EquipmentField>(
  ALIAS_SEQUENCES.map(({ field, words }) => [words.join(""), field] as const),
);

function wordsOf(raw: string): string[] {
  return raw
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 0);
}

interface RecognizedName {
  field: EquipmentField;
  /** Unit prefix words before the alias; empty for an unprefixed field. */
  unitWords: string[];
}

function recognizeName(raw: string): RecognizedName | undefined {
  const words = wordsOf(raw);
  if (words.length === 0) return undefined;
  const joined = JOINED_ALIASES.get(words.join(""));
  if (joined) return { field: joined, unitWords: [] };
  // The longest alias that ends the name wins, so "Condenser serial number"
  // is a serial (not a unit called "Condenser serial"), and the words
  // before it are the unit.
  let best: RecognizedName | undefined;
  for (const { field, words: alias } of ALIAS_SEQUENCES) {
    if (alias.length > words.length) continue;
    const offset = words.length - alias.length;
    if (alias.every((word, i) => words[offset + i] === word)) {
      if (!best || alias.length > words.length - best.unitWords.length) {
        best = { field, unitWords: words.slice(0, offset) };
      }
    }
  }
  return best;
}

function unitLabel(words: string[]): string {
  const label = words.join(" ");
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/**
 * Brand values that mean "no brand recorded", not a manufacturer named
 * Unknown: templates ship them as defaults and inspectors type them when
 * the plate is unreadable. Feeding one to decoding or recall matching
 * produces a confident-looking answer about nothing, so the value reads
 * as missing (the field itself is still recognized).
 */
const PLACEHOLDER_BRANDS = new Set([
  "unknown", "unknownbrand", "na", "none", "notavailable", "notrecorded", "tbd",
]);

function isPlaceholderBrand(value: string): boolean {
  const key = value.toLowerCase().replace(/[^a-z0-9]/g, "");
  return key === "" || PLACEHOLDER_BRANDS.has(key);
}

export function recognizeEquipmentAttributes(
  attributes: ItemAttribute[] | undefined,
  values: Record<string, unknown> | undefined,
): EquipmentAttributes {
  const groups: EquipmentAttributeGroup[] = [];
  const byUnit = new Map<string, EquipmentAttributeGroup>();
  for (const attribute of attributes ?? []) {
    // The name carries the unit prefix in words; the id is the fallback
    // spelling ("condenser_serial" tokenizes the same way).
    const recognized = recognizeName(attribute.name) ?? recognizeName(attribute.id);
    if (!recognized) continue;
    const unitKey = recognized.unitWords.join(" ");
    let group = byUnit.get(unitKey);
    if (!group) {
      group = {
        ...(recognized.unitWords.length > 0 ? { unit: unitLabel(recognized.unitWords) } : {}),
        fields: {},
        values: {},
      };
      byUnit.set(unitKey, group);
      groups.push(group);
    }
    if (group.fields[recognized.field]) continue;
    group.fields[recognized.field] = attribute;
    const stored = values?.[attribute.id];
    // A select stores its choice VALUE; recognition reads the label
    // the inspector saw ("year_2025" is the year 2025, not a token).
    const resolveChoice = (raw: string): string => {
      // Equipment-type storage values are canonical tokens the
      // matcher reads; their labels are display wording.
      if (recognized.field === "equipmentType") return raw;
      const choice = (attribute.choices ?? []).find((c) =>
        (typeof c === "string" ? c : c.value) === raw);
      return choice === undefined || typeof choice === "string"
        ? raw : choice.label;
    };
    const scalars = (Array.isArray(stored) ? stored : [stored])
      .filter((entry) => typeof entry === "string" || typeof entry === "number")
      .map((entry) => resolveChoice(String(entry).trim()))
      .filter((entry) => entry !== "");
    const distinct = [...new Set(scalars)];
    // Several distinct selections are alternatives only for fuel
    // (a convertible unit); for every other field they conflict, and
    // picking the first would invent a known value.
    const value = distinct.length === 1 ? distinct[0]
      : distinct.length > 1 && recognized.field === "fuel"
        ? distinct.join(" / ") : undefined;
    if (value && !(recognized.field === "brand" && isPlaceholderBrand(value))) {
      group.values[recognized.field] = value;
    }
  }
  const primary = (groups.find((group) => group.unit === undefined) ?? groups[0]) as
    | EquipmentAttributeGroup
    | undefined;
  return {
    fields: primary?.fields ?? {},
    values: primary?.values ?? {},
    groups,
  };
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
