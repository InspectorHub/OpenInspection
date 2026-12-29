/**
 * Serial-decode contract types and the rule table: one entry per brand
 * family, with its source tier and the date the rule was verified against
 * that source, so the community can correct or extend a family in one
 * place. `serial-decode.ts` re-exports everything here; the per-family
 * parsers live in `serial-decode-parsers.ts`.
 */
export interface SerialDecodeCandidate {
  year: number;
  month?: number;
  week?: number;
}

export interface SerialDecodeResult {
  status: "decoded" | "multiple" | "undecodable" | "unsupported_brand";
  candidates: SerialDecodeCandidate[];
  confidence: "high" | "medium" | "low";
  ruleId?: string;
  explanation: string;
}

export interface SerialDecodeInput {
  brand?: string;
  model?: string;
  serial?: string;
  fdNumber?: string;
  equipmentType?: string;
  now?: Date;
}

export type SerialRuleSourceTier = "manufacturer" | "notice" | "independent";

export interface SerialDecodeRule {
  id: string;
  brands: string[];
  category: "hvac" | "water_heater" | "appliance";
  sourceTier: SerialRuleSourceTier;
  verified: string;
  summary: string;
}

const VERIFIED = "2026-12-29";

export const SERIAL_DECODE_RULES: SerialDecodeRule[] = [
  { id: "carrier-hvac", brands: ["Carrier", "Bryant", "Payne", "Day & Night"], category: "hvac", sourceTier: "manufacturer", verified: VERIFIED, summary: "First four digits are week then year (WWYY), fifth character is the factory letter." },
  { id: "trane-hvac", brands: ["Trane", "American Standard", "Ameristar"], category: "hvac", sourceTier: "notice", verified: VERIFIED, summary: "Length picks the format: 10 characters YYWW, 9 starting with a digit is year digit plus week, 9 starting with a letter is year letter plus week." },
  { id: "lennox-hvac", brands: ["Lennox", "Armstrong", "AirEase", "Ducane"], category: "hvac", sourceTier: "manufacturer", verified: VERIFIED, summary: "Characters 3-4 are the year, character 5 is the month letter A-M skipping I." },
  { id: "goodman-hvac", brands: ["Goodman", "Amana", "Daikin", "Janitrol"], category: "hvac", sourceTier: "manufacturer", verified: VERIFIED, summary: "First four digits are year then month (YYMM)." },
  { id: "rheem-hvac", brands: ["Rheem", "Ruud", "WeatherKing"], category: "hvac", sourceTier: "notice", verified: VERIFIED, summary: "The four digits after the last letter are week then year (WWYY)." },
  { id: "york-hvac", brands: ["York", "Coleman", "Luxaire", "Champion"], category: "hvac", sourceTier: "independent", verified: VERIFIED, summary: "After October 2004: factory letter, year tens digit, month letter, year ones digit. Before: month letter plus a year letter on a 21-year cycle." },
  { id: "aosmith-water-heater", brands: ["A.O. Smith", "State", "American", "Reliance", "U.S. Craftmaster", "Whirlpool", "Kenmore"], category: "water_heater", sourceTier: "manufacturer", verified: VERIFIED, summary: "Current format is year then week (YYWW) after any factory letter; older units use a month letter plus year." },
  { id: "bradford-white-water-heater", brands: ["Bradford White"], category: "water_heater", sourceTier: "manufacturer", verified: VERIFIED, summary: "Year letter on a 20-year cycle, then month letter A-M skipping I; serial length (7 vs 8) separates cycles around December 2007." },
  { id: "rheem-water-heater", brands: ["Rheem", "Ruud", "Richmond", "GE", "Hotpoint"], category: "water_heater", sourceTier: "manufacturer", verified: VERIFIED, summary: "From 2012 a factory letter precedes week then year (WWYY); before that month then year (MMYY) precede the factory letter." },
  { id: "navien-water-heater", brands: ["Navien"], category: "water_heater", sourceTier: "notice", verified: VERIFIED, summary: "After the five-character model code: two-digit year, month character (1-9, X/Y/Z for October-December), day. Early units print YYYYMMDD." },
  { id: "rinnai-water-heater", brands: ["Rinnai"], category: "water_heater", sourceTier: "independent", verified: VERIFIED, summary: "From 2009 a year letter (A = 2009) then a month letter A-M skipping I; before that YY.MM digits. Tail year letters are less certain." },
  { id: "ge-appliance", brands: ["GE", "Hotpoint", "Cafe", "Monogram"], category: "appliance", sourceTier: "manufacturer", verified: VERIFIED, summary: "Month letter then year letter, both from the 12-letter set A/D/F/G/H/L/M/R/S/T/V/Z; the year letter repeats every 12 years." },
  { id: "whirlpool-appliance", brands: ["Whirlpool", "Maytag", "KitchenAid", "Amana", "JennAir", "Roper", "Estate", "Inglis"], category: "appliance", sourceTier: "notice", verified: VERIFIED, summary: "After one or two factory letters: year character then week. Digits are 2010-2019; letters X/A-F repeat on a 30-year cycle, G-Y are 1997-2009." },
  { id: "frigidaire-appliance", brands: ["Frigidaire", "Electrolux"], category: "appliance", sourceTier: "independent", verified: VERIFIED, summary: "Ten characters: character 3 is the year digit, characters 4-5 the week. The decade is not encoded." },
  { id: "lg-appliance", brands: ["LG"], category: "appliance", sourceTier: "manufacturer", verified: VERIFIED, summary: "First three digits are the year digit then the month. The decade is not encoded." },
  { id: "samsung-appliance", brands: ["Samsung"], category: "appliance", sourceTier: "independent", verified: VERIFIED, summary: "Year letter and month character at positions 8-9 of 15 (4-5 of 11); the year letter repeats about every 20 years and the 2026 code is unverified." },
  { id: "bosch-appliance", brands: ["Bosch", "Thermador", "Gaggenau"], category: "appliance", sourceTier: "notice", verified: VERIFIED, summary: "Decoded from the FD number, not the serial: first two digits plus 1920 give the year (00-06 are the 2020s), last two the month." },
  { id: "kenmore-appliance", brands: ["Kenmore"], category: "appliance", sourceTier: "notice", verified: VERIFIED, summary: "The first three model digits identify the original manufacturer, whose serial rule then applies." },
];
