/**
 * Per-family serial parsers for `decodeSerialAge` (see `serial-decode.ts`
 * for the contract and `serial-decode-rules.ts` for the rule table each
 * parser implements). A parser returns manufacture-date candidates or
 * `undefined` when the serial does not match its family's format;
 * known-unresolved points decode to dual candidates at reduced confidence
 * rather than picking a side.
 */
import { SERIAL_DECODE_RULES } from "./serial-decode-rules";
import type {
  SerialDecodeCandidate,
  SerialDecodeInput,
  SerialDecodeResult,
} from "./serial-decode-rules";

type Confidence = SerialDecodeResult["confidence"];

export interface Parsed {
  ruleId: string;
  candidates: SerialDecodeCandidate[];
  confidence: Confidence;
  explanation: string;
}

/** Month letters A-M skipping I: A=1 ... H=8, J=9, K=10, L=11, M=12. */
function monthLetter(ch: string): number | undefined {
  // indexOf("") is 0: a missing character must not decode as January.
  if (ch.length !== 1) return undefined;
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

export function clean(raw: string | undefined): string {
  return (raw ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export const PARSERS: Record<string, (serial: string, input: SerialDecodeInput) => Parsed | undefined> = {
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
    // Both date characters must be present: indexOf("") is 0, so a missing
    // year character would otherwise fabricate a year.
    if (s.length < 2) return undefined;
    const monthIdx = seq.indexOf(s[0]);
    const yearIdx = seq.indexOf(s[1]);
    if (monthIdx < 0 || yearIdx < 0) return undefined;
    const nowYear = (input.now ?? new Date()).getFullYear();
    let newest = 2013 + yearIdx;
    while (newest + 12 <= nowYear) newest += 12;
    while (newest > nowYear) newest -= 12;
    return parsed("ge-appliance", [{ year: newest, month: monthIdx + 1 }, { year: newest - 12, month: monthIdx + 1 }], "GE-family serials use a month letter plus a year letter that repeats every 12 years, so two cycles are shown.");
  },
  "whirlpool-appliance": (s) => {
    // Year-letter candidates for one reading, or undefined when the letter
    // is not a year letter. Digits are handled by the callers below.
    const letterYears = (yearChar: string): number[] | undefined => {
      const cycle: Record<string, number> = { X: 2020, A: 2021, B: 2022, C: 2023, D: 2024, E: 2025, F: 2026 };
      if (yearChar in cycle) return [cycle[yearChar], cycle[yearChar] - 30];
      const legacy = "GHJKLMNPRSTWY"; // G = 1997 ... Y = 2009
      const idx = legacy.indexOf(yearChar);
      return idx < 0 ? undefined : [1997 + idx];
    };
    const digitResult = (rest: string) => parsed(
      "whirlpool-appliance",
      [{ year: 2010 + +rest[0], week: +rest.slice(1, 3) }],
      "Whirlpool-family serials carry a year character then week after the factory letter; digits are 2010-2019.",
    );
    const letterResult = (yearChar: string, week: number) => {
      const years = letterYears(yearChar);
      if (!years) return undefined;
      const cyclic = years.length > 1;
      return parsed(
        "whirlpool-appliance",
        years.map((year) => ({ year, week })),
        cyclic
          ? "Whirlpool-family year letters X and A-F repeat on a 30-year cycle, so both cycles are shown."
          : "Whirlpool-family year letters G-Y are 1997-2009, followed by the week.",
      );
    };
    if (/^[A-Z]\d/.test(s)) {
      return validWeek(+s.slice(2, 4)) ? digitResult(s.slice(1)) : undefined;
    }
    if (/^[A-Z]{2}\d/.test(s)) {
      // Two letters then a digit is genuinely ambiguous: one factory
      // letter + a year letter + week, or two factory letters + a year
      // digit + week. Offer every reading that parses instead of
      // silently picking the year-letter one.
      const letterWeek = +s.slice(2, 4);
      const letter = validWeek(letterWeek) ? letterResult(s[1], letterWeek) : undefined;
      const digitWeek = +s.slice(3, 5);
      const digit = s.length >= 5 && validWeek(digitWeek) ? digitResult(s.slice(2)) : undefined;
      if (letter && digit) {
        return parsed(
          "whirlpool-appliance",
          [...digit.candidates, ...letter.candidates],
          "This serial reads two ways: one factory letter plus a year letter, or two factory letters plus a year digit. Both readings are shown.",
          "low",
        );
      }
      return letter ?? digit;
    }
    if (/^[A-Z]{3}\d/.test(s)) {
      const week = +s.slice(3, 5);
      return validWeek(week) ? letterResult(s[2], week) : undefined;
    }
    return undefined;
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
    // Try the FD field first, then an FD code carried in the serial: a
    // non-matching FD field (a bare "9405", say) must not hide a valid
    // serial FD code.
    let m: RegExpExecArray | null = null;
    for (const candidate of [clean(input.fdNumber), s.startsWith("FD") ? s : ""]) {
      const match = /^FD(\d{2})(\d{2})/.exec(candidate);
      if (match && validMonth(+match[2])) { m = match; break; }
    }
    if (!m) return undefined;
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
