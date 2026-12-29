/**
 * Serial-number age decoding for major equipment brand families.
 *
 * Pure and offline: brand (+ model / equipment type / FD number where a
 * family needs them) and serial in, manufacture-date candidates out.
 * Cyclic year codes (GE 12 years, Bradford White 20, Whirlpool letters 30,
 * York legacy 21, Samsung ~20, decade-only digits) legitimately produce
 * several candidates; they are all returned, newest first, and the caller
 * asks the inspector instead of silently picking one. Future years and
 * years before 1960 are excluded.
 *
 * Rules are data (SERIAL_DECODE_RULES) with a source tier and the date the
 * rule was verified against that source, so the community can correct or
 * extend a family in one place. Known-unresolved points (Trane S/Z letters,
 * Rinnai tail letters, the Samsung 2026 code) decode to dual candidates at
 * reduced confidence rather than picking a side.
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

type Category = SerialDecodeRule["category"];
type Confidence = SerialDecodeResult["confidence"];

interface Parsed {
  ruleId: string;
  candidates: SerialDecodeCandidate[];
  confidence: Confidence;
  explanation: string;
}

/** Month letters A-M skipping I: A=1 ... H=8, J=9, K=10, L=11, M=12. */
function monthLetter(ch: string): number | undefined {
  const idx = "ABCDEFGHJKLM".indexOf(ch);
  return idx >= 0 ? idx + 1 : undefined;
}

function validWeek(week: number): boolean {
  return week >= 1 && week <= 53;
}

function validMonth(month: number): boolean {
  return month >= 1 && month <= 12;
}

/** Two-digit year with a century pivot: yy >= pivot is 19yy, else 20yy. */
function pivotYear(yy: number, pivot: number): number {
  return yy >= pivot ? 1900 + yy : 2000 + yy;
}

function clean(raw: string | undefined): string {
  return (raw ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

const PARSERS: Record<string, (serial: string, input: SerialDecodeInput) => Parsed | undefined> = {
  "carrier-hvac": (s) => {
    const m = /^(\d{2})(\d{2})[A-Z]/.exec(s);
    if (!m || !validWeek(+m[1])) return undefined;
    return parsed("carrier-hvac", [{ year: pivotYear(+m[2], 80), week: +m[1] }], "Carrier-family serials start with week then year (WWYY).");
  },
  "trane-hvac": (s) => {
    if (s.length === 10 && /^\d{4}/.test(s)) {
      const week = +s.slice(2, 4);
      if (!validWeek(week)) return undefined;
      return parsed("trane-hvac", [{ year: 2000 + +s.slice(0, 2), week }], "Ten-character Trane-family serials start with year then week (YYWW).");
    }
    if (s.length !== 9) return undefined;
    const week = +s.slice(1, 3);
    if (!validWeek(week)) return undefined;
    if (/^\d/.test(s)) {
      const digit = +s[0];
      if (digit < 2) return undefined;
      return parsed("trane-hvac", [{ year: 2000 + digit, week }], "Nine-character Trane-family serials from 2002-2009 start with the year digit then week.");
    }
    const letter = s[0];
    // S and Z are where published tables disagree (1986 vs 2001); return both.
    if (letter === "S" || letter === "Z") {
      return parsed("trane-hvac", [{ year: 2001, week }, { year: 1986, week }], "Published Trane year-letter tables disagree on S and Z (1986 vs 2001), so both years are shown.", "low");
    }
    const seq = "WXYABCDEFGHJKLMNPR"; // W=1983 ... R=2001, skipping I and O
    const idx = seq.indexOf(letter);
    if (idx < 0) return undefined;
    return parsed("trane-hvac", [{ year: 1983 + idx, week }], "Nine-character Trane-family serials from 1983-2001 start with a year letter then week.");
  },
  "lennox-hvac": (s) => {
    const m = /^[A-Z0-9]{2}(\d{2})([A-M])/.exec(s);
    const month = m ? monthLetter(m[2]) : undefined;
    if (!m || !month) return undefined;
    return parsed("lennox-hvac", [{ year: pivotYear(+m[1], 73), month }], "Lennox-family serials carry the year at characters 3-4 and a month letter at character 5.");
  },
  "goodman-hvac": (s) => {
    const m = /^(\d{2})(\d{2})/.exec(s);
    if (!m || !validMonth(+m[2])) return undefined;
    return parsed("goodman-hvac", [{ year: pivotYear(+m[1], 80), month: +m[2] }], "Goodman-family serials start with year then month (YYMM).");
  },
  "rheem-hvac": (s) => {
    const matches = [...s.matchAll(/[A-Z](\d{2})(\d{2})(?=\d*$)/g)];
    const m = matches[matches.length - 1];
    if (!m || !validWeek(+m[1])) return undefined;
    return parsed("rheem-hvac", [{ year: pivotYear(+m[2], 80), week: +m[1] }], "Rheem-family HVAC serials end with week then year (WWYY) after the last letter.");
  },
  "york-hvac": (s) => {
    const modern = /^[A-Z](\d)([A-HK-N])(\d)/.exec(s);
    if (modern) {
      const month = "ABCDEFGHKLMN".indexOf(modern[2]) + 1;
      return parsed("york-hvac", [{ year: 2000 + +modern[1] * 10 + +modern[3], month }], "York-family serials after October 2004 split the year around a month letter.");
    }
    const legacy = /^([A-HK-N])([A-Z])/.exec(s);
    if (!legacy) return undefined;
    const month = "ABCDEFGHKLMN".indexOf(legacy[1]) + 1;
    const seq = "ABCDEFGHJKLMNPRSTVXYZ"; // 21 letters, A = 1971, skipping I/O/Q/U/W
    const idx = seq.indexOf(legacy[2]);
    if (idx < 0) return undefined;
    const base = 1971 + idx;
    const years = [base - 21, base, base + 21].filter((y) => y >= 1960 && y <= 2004);
    return parsed("york-hvac", years.map((year) => ({ year, month })), "Legacy York-family serials use a month letter plus a year letter on a 21-year cycle.");
  },
  "aosmith-water-heater": (s) => {
    const modern = /^([A-Z](?=\d))?(\d{2})(\d{2})/.exec(s);
    // The factory-letter YYWW format is the current one (from about 2008);
    // a leading letter with an earlier year is the older month letter.
    if (modern && validWeek(+modern[3]) && (!modern[1] || pivotYear(+modern[2], 80) >= 2008)) {
      return parsed("aosmith-water-heater", [{ year: pivotYear(+modern[2], 80), week: +modern[3] }], "A.O. Smith-family water heater serials start with year then week (YYWW).");
    }
    const legacy = /^([A-M])(\d{2})/.exec(s);
    const month = legacy ? monthLetter(legacy[1]) : undefined;
    if (!legacy || !month) return undefined;
    return parsed("aosmith-water-heater", [{ year: pivotYear(+legacy[2], 50), month }], "Older A.O. Smith-family water heaters use a month letter plus year.");
  },
  "bradford-white-water-heater": (s) => {
    if (s.startsWith("OA")) {
      return parsed("bradford-white-water-heater", [{ year: 1997, month: 1 }], "Bradford White serials starting OA are the known January 1997 computer-error exception.");
    }
    const seq = "ABCDEFGHJKLMNPSTWXYZ"; // 20 letters, A = 1984, skipping I/O/Q/R/U/V
    const idx = seq.indexOf(s[0] ?? "");
    const month = s[1] ? monthLetter(s[1]) : undefined;
    if (idx < 0 || !month || !/^\d+$/.test(s.slice(2))) return undefined;
    let years = [1984 + idx, 2004 + idx, 2024 + idx];
    // Serials grew from 7 to 8 characters in December 2007.
    if (s.length <= 7) years = years.filter((y) => y <= 2007);
    else if (s.length >= 8) years = years.filter((y) => y >= 2007);
    return parsed("bradford-white-water-heater", years.map((year) => ({ year, month })), "Bradford White serials use a year letter on a 20-year cycle plus a month letter; serial length separates the cycles around December 2007.");
  },
  "rheem-water-heater": (s) => {
    const modern = /^[AWQMC](\d{2})(\d{2})/.exec(s);
    if (modern && validWeek(+modern[1])) {
      return parsed("rheem-water-heater", [{ year: pivotYear(+modern[2], 80), week: +modern[1] }], "Rheem-family water heaters from 2012 put a factory letter before week then year (WWYY).");
    }
    const legacy = /^(\d{2})(\d{2})[A-Z]/.exec(s);
    if (!legacy || !validMonth(+legacy[1])) return undefined;
    return parsed("rheem-water-heater", [{ year: pivotYear(+legacy[2], 80), month: +legacy[1] }], "Rheem-family water heaters before 2012 start with month then year (MMYY) before the factory letter.");
  },
  "navien-water-heater": (s) => {
    const plain = /^((?:19|20)\d{2})(0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])/.exec(s);
    if (plain && s.length <= 10) {
      return parsed("navien-water-heater", [{ year: +plain[1], month: +plain[2] }], "Early Navien serials print the manufacture date as YYYYMMDD.");
    }
    const m = /^[A-Z0-9]{5}(\d{2})([1-9XYZ])\d{2}/.exec(s);
    if (!m) return undefined;
    const month = "123456789XYZ".indexOf(m[2]) + 1;
    return parsed("navien-water-heater", [{ year: 2000 + +m[1], month }], "Navien serials carry year, month character and day after the five-character model code.");
  },
  "rinnai-water-heater": (s) => {
    const digits = /^(\d{2})(\d{2})/.exec(s);
    if (digits && validMonth(+digits[2])) {
      return parsed("rinnai-water-heater", [{ year: pivotYear(+digits[1], 50), month: +digits[2] }], "Rinnai serials before 2009 start with year then month digits (YY.MM).");
    }
    const seq = "ABCDEFGHJKLMNPRSTUVWXYZ"; // A = 2009, skipping I/O/Q; R = 2023
    const idx = seq.indexOf(s[0] ?? "");
    const month = s[1] ? monthLetter(s[1]) : undefined;
    if (idx < 0 || !month) return undefined;
    const year = 2009 + idx;
    const tail = year >= 2020;
    return parsed("rinnai-water-heater", [{ year, month }], tail
      ? "Rinnai serials from 2009 use a year letter plus month letter; published tables disagree on the later year letters, so treat this year as approximate."
      : "Rinnai serials from 2009 use a year letter (A = 2009) plus a month letter.", tail ? "low" : undefined);
  },
  "ge-appliance": (s, input) => {
    const seq = "ADFGHLMRSTVZ"; // 12 letters; A = 2013/2025, Z = 2012/2024
    const monthIdx = seq.indexOf(s[0] ?? "");
    const yearIdx = seq.indexOf(s[1] ?? "");
    if (monthIdx < 0 || yearIdx < 0) return undefined;
    const nowYear = (input.now ?? new Date()).getFullYear();
    let newest = 2013 + yearIdx;
    while (newest + 12 <= nowYear) newest += 12;
    while (newest > nowYear) newest -= 12;
    return parsed("ge-appliance", [{ year: newest, month: monthIdx + 1 }, { year: newest - 12, month: monthIdx + 1 }], "GE-family serials use a month letter plus a year letter that repeats every 12 years, so two cycles are shown.");
  },
  "whirlpool-appliance": (s) => {
    let rest: string;
    if (/^[A-Z]\d/.test(s) || /^[A-Z][A-Z]\d/.test(s)) rest = s.slice(1);
    else if (/^[A-Z]{2}[A-Z]\d/.test(s)) rest = s.slice(2);
    else return undefined;
    const yearChar = rest[0];
    const week = +rest.slice(1, 3);
    if (!validWeek(week)) return undefined;
    if (/\d/.test(yearChar)) {
      return parsed("whirlpool-appliance", [{ year: 2010 + +yearChar, week }], "Whirlpool-family serials carry a year character then week after the factory letter; digits are 2010-2019.");
    }
    const cycle: Record<string, number> = { X: 2020, A: 2021, B: 2022, C: 2023, D: 2024, E: 2025, F: 2026 };
    if (yearChar in cycle) {
      return parsed("whirlpool-appliance", [{ year: cycle[yearChar], week }, { year: cycle[yearChar] - 30, week }], "Whirlpool-family year letters X and A-F repeat on a 30-year cycle, so both cycles are shown.");
    }
    const legacy = "GHJKLMNPRSTWY"; // G = 1997 ... Y = 2009
    const idx = legacy.indexOf(yearChar);
    if (idx < 0) return undefined;
    return parsed("whirlpool-appliance", [{ year: 1997 + idx, week }], "Whirlpool-family year letters G-Y are 1997-2009, followed by the week.");
  },
  "frigidaire-appliance": (s, input) => {
    if (s.length !== 10) return undefined;
    const m = /^[A-Z0-9]{2}(\d)(\d{2})/.exec(s);
    if (!m || !validWeek(+m[2])) return undefined;
    return parsed("frigidaire-appliance", decadeCandidates(+m[1], input).map((year) => ({ year, week: +m[2] })), "Frigidaire-family serials encode only the year digit and week, so each matching decade is shown.");
  },
  "lg-appliance": (s, input) => {
    const m = /^(\d)(\d{2})/.exec(s);
    if (!m || !validMonth(+m[2])) return undefined;
    return parsed("lg-appliance", decadeCandidates(+m[1], input).map((year) => ({ year, month: +m[2] })), "LG serials encode only the year digit and month, so each matching decade is shown.");
  },
  "samsung-appliance": (s) => {
    let yearChar: string | undefined;
    let monthChar: string | undefined;
    if (s.length === 15) { yearChar = s[7]; monthChar = s[8]; }
    else if (s.length === 11) { yearChar = s[3]; monthChar = s[4]; }
    else return undefined;
    const seq = "ABCDEFGHJKLMNPRSTWYZ"; // 20 letters; R = 2001/2021, Y = 2005/2025
    const idx = seq.indexOf(yearChar);
    const month = "123456789ABC".indexOf(monthChar) + 1;
    if (idx < 0 || month < 1) return undefined;
    const newest = 2007 + idx; // A = 2007 in the current cycle
    const unverified2026 = newest === 2026;
    return parsed("samsung-appliance", [{ year: newest, month }, { year: newest - 20, month }], unverified2026
      ? "Samsung year letters repeat about every 20 years and the 2026 code is unverified, so both cycles are shown at low confidence."
      : "Samsung year letters repeat about every 20 years, so both cycles are shown.", unverified2026 ? "low" : undefined);
  },
  "bosch-appliance": (s, input) => {
    const fd = clean(input.fdNumber) || (s.startsWith("FD") ? s : "");
    const m = /^FD(\d{2})(\d{2})/.exec(fd);
    if (!m || !validMonth(+m[2])) return undefined;
    const yy = +m[1];
    const year = yy <= 6 ? 2020 + yy : 1920 + yy;
    return parsed("bosch-appliance", [{ year, month: +m[2] }], "Bosch-family age comes from the FD number: first two digits plus 1920 (00-06 are the 2020s), last two are the month.");
  },
  "kenmore-appliance": (s, input) => {
    const prefix = clean(input.model).slice(0, 3);
    const oem: Record<string, string> = {
      "106": "whirlpool-appliance", "110": "whirlpool-appliance", "664": "whirlpool-appliance", "665": "whirlpool-appliance",
      "253": "frigidaire-appliance", "417": "frigidaire-appliance", "587": "frigidaire-appliance",
      "362": "ge-appliance", "363": "ge-appliance",
      "795": "lg-appliance", "796": "lg-appliance",
      "401": "samsung-appliance",
      "630": "bosch-appliance",
    };
    const ruleId = oem[prefix];
    if (!ruleId) return undefined;
    const inner = PARSERS[ruleId](s, input);
    if (!inner) return undefined;
    return { ...inner, ruleId: "kenmore-appliance", explanation: `Kenmore model prefix ${prefix} identifies the original manufacturer. ${inner.explanation}` };
  },
};

function parsed(ruleId: string, candidates: SerialDecodeCandidate[], explanation: string, confidence?: Confidence): Parsed {
  const rule = SERIAL_DECODE_RULES.find((r) => r.id === ruleId);
  const base: Confidence = confidence ?? (rule?.sourceTier === "manufacturer" ? "high" : "medium");
  return { ruleId, candidates, confidence: base, explanation };
}

/** Years ending in `digit`, newest first, back to the 1990s. */
function decadeCandidates(digit: number, input: SerialDecodeInput): number[] {
  const nowYear = (input.now ?? new Date()).getFullYear();
  const years: number[] = [];
  for (let year = nowYear - ((nowYear - digit + 10) % 10); year >= 1990; year -= 10) years.push(year);
  return years;
}

/** Brand name normalized for lookup: accents, case, spacing and punctuation removed. */
function normalizeBrand(raw: string): string {
  return raw.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

const BRAND_ALIASES: Record<string, string> = {
  aosmith: "A.O. Smith",
  smith: "A.O. Smith",
  americanstandard: "American Standard",
  daynight: "Day & Night",
  dayandnight: "Day & Night",
  uscraftmaster: "U.S. Craftmaster",
  craftmaster: "U.S. Craftmaster",
  cafe: "Cafe",
  geappliances: "GE",
  generalelectric: "GE",
  jennair: "JennAir",
  kitchenaid: "KitchenAid",
  weatherking: "WeatherKing",
  airease: "AirEase",
  bradfordwhite: "Bradford White",
};

const ROUTES = new Map<string, SerialDecodeRule[]>();
for (const rule of SERIAL_DECODE_RULES) {
  for (const brand of rule.brands) {
    const key = normalizeBrand(brand);
    ROUTES.set(key, [...(ROUTES.get(key) ?? []), rule]);
  }
}

function categoryOf(equipmentType: string | undefined): Category | undefined {
  switch ((equipmentType ?? "").toLowerCase().replace(/[\s-]+/g, "_")) {
    case "water_heater":
      return "water_heater";
    case "furnace":
    case "air_conditioner":
    case "heat_pump":
    case "boiler":
    case "hvac":
      return "hvac";
    case "refrigerator":
    case "dishwasher":
    case "range":
    case "washer":
    case "dryer":
    case "microwave":
    case "appliance":
      return "appliance";
    default:
      return undefined;
  }
}

function downgrade(confidence: Confidence): Confidence {
  return confidence === "high" ? "medium" : "low";
}

/** Drop future / pre-1960 candidates, dedupe, newest first. */
function finalize(candidates: SerialDecodeCandidate[], now: Date): SerialDecodeCandidate[] {
  const seen = new Set<string>();
  return candidates
    .filter((c) => c.year >= 1960 && c.year <= now.getFullYear())
    .filter((c) => c.year < now.getFullYear() || !c.month || c.month <= now.getMonth() + 1)
    .filter((c) => {
      const key = `${c.year}-${c.month ?? ""}-${c.week ?? ""}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => b.year - a.year || (b.month ?? 0) - (a.month ?? 0) || (b.week ?? 0) - (a.week ?? 0));
}

function toResult(p: Parsed, now: Date, note?: string): SerialDecodeResult | undefined {
  const candidates = finalize(p.candidates, now);
  if (candidates.length === 0) return undefined;
  const multiple = candidates.length > 1;
  return {
    status: multiple ? "multiple" : "decoded",
    candidates,
    confidence: multiple ? downgrade(p.confidence) : p.confidence,
    ruleId: p.ruleId,
    explanation: note ? `${p.explanation} ${note}` : p.explanation,
  };
}

export function decodeSerialAge(input: SerialDecodeInput): SerialDecodeResult {
  const now = input.now ?? new Date();
  const brandKey = normalizeBrand(BRAND_ALIASES[normalizeBrand(input.brand ?? "")] ?? input.brand ?? "");
  const routes = ROUTES.get(brandKey);
  if (!routes) {
    return {
      status: "unsupported_brand",
      candidates: [],
      confidence: "low",
      explanation: input.brand?.trim()
        ? `No serial decoding rule is known for brand "${input.brand.trim()}".`
        : "A brand is needed before a serial number can be decoded.",
    };
  }

  const serial = clean(input.serial);
  const category = categoryOf(input.equipmentType);
  const applicable = category ? routes.filter((r) => r.category === category) : routes;

  if (category && applicable.length === 0) {
    return {
      status: "undecodable",
      candidates: [],
      confidence: "low",
      explanation: `No ${category.replace("_", " ")} serial rule is known for this brand.`,
    };
  }

  const attempts = applicable
    .map((rule) => PARSERS[rule.id](serial, input))
    .filter((p): p is Parsed => p !== undefined)
    .map((p) => ({ parsed: p, result: toResult(p, now) }))
    .filter((a): a is { parsed: Parsed; result: SerialDecodeResult } => a.result !== undefined);

  if (attempts.length === 0) {
    const needsFd = applicable.some((r) => r.id === "bosch-appliance") && !clean(input.fdNumber);
    const needsModel = applicable.some((r) => r.id === "kenmore-appliance") && !clean(input.model);
    return {
      status: "undecodable",
      candidates: [],
      confidence: "low",
      ruleId: applicable[0]?.id,
      explanation: needsFd
        ? "Bosch-family age is decoded from the FD number, which is missing or unreadable."
        : needsModel
          ? "Kenmore serials are decoded by the original manufacturer, which the model prefix identifies; the model is missing."
          : "This serial number does not match the known format for this brand.",
    };
  }

  if (attempts.length === 1) {
    const { result } = attempts[0];
    if (!category && routes.length > 1) {
      // The brand spans categories (Rheem, Amana, Whirlpool, GE, Kenmore...)
      // and only one rule parsed: say so instead of silently assuming a type.
      return {
        ...result,
        confidence: result.confidence === "high" ? "medium" : result.confidence,
        explanation: `${result.explanation} Equipment type was not given; only this rule matched the serial.`,
      };
    }
    return result;
  }

  // Several category rules parsed differently: never silently pick one.
  const merged = finalize(attempts.flatMap((a) => a.result.candidates), now);
  const same = attempts.every(
    (a) => JSON.stringify(a.result.candidates) === JSON.stringify(attempts[0].result.candidates),
  );
  if (same) {
    return {
      ...attempts[0].result,
      confidence: "medium",
      explanation: `${attempts[0].result.explanation} Equipment type was not given, but every matching rule agrees.`,
    };
  }
  return {
    status: "multiple",
    candidates: merged,
    confidence: "low",
    ...(attempts[0].result.ruleId ? { ruleId: attempts[0].result.ruleId } : {}),
    explanation: `This brand uses different serial rules by equipment type and more than one matched; give the equipment type to narrow it down. ${attempts.map((a) => a.result.explanation).join(" ")}`,
  };
}
