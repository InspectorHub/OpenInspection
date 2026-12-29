// @vitest-environment node
import { describe, expect, it } from "vitest";
import { decodeSerialAge, SERIAL_DECODE_RULES } from "./serial-decode";

const now = new Date("2026-12-29T12:00:00Z");
const decode = (input: Parameters<typeof decodeSerialAge>[0]) => decodeSerialAge({ now, ...input });

describe("rule table", () => {
  it("covers 17 brand families plus Kenmore routing, each with source tier and verification date", () => {
    expect(SERIAL_DECODE_RULES).toHaveLength(18);
    for (const rule of SERIAL_DECODE_RULES) {
      expect(rule.verified).toBe("2026-12-29");
      expect(["manufacturer", "notice", "independent"]).toContain(rule.sourceTier);
      expect(rule.brands.length).toBeGreaterThan(0);
    }
  });
});

describe("HVAC families", () => {
  it("Carrier/Bryant/Payne/Day & Night: WWYY", () => {
    expect(decode({ brand: "Carrier", serial: "3112U12345" })).toMatchObject({
      status: "decoded", confidence: "high", candidates: [{ year: 2012, week: 31 }],
    });
    expect(decode({ brand: "Bryant", serial: "0519A12345" }).candidates).toEqual([{ year: 2019, week: 5 }]);
    expect(decode({ brand: "Day & Night", serial: "4585B12345" }).candidates).toEqual([{ year: 1985, week: 45 }]);
  });

  it("Trane/American Standard: format by length, S/Z dual", () => {
    expect(decode({ brand: "Trane", serial: "1612ABCDEF" }).candidates).toEqual([{ year: 2016, week: 12 }]);
    expect(decode({ brand: "American Standard", serial: "512345678" }).candidates).toEqual([{ year: 2005, week: 12 }]);
    expect(decode({ brand: "Trane", serial: "W12345678" }).candidates).toEqual([{ year: 1983, week: 12 }]);
    const dual = decode({ brand: "Trane", serial: "S12345678" });
    expect(dual.status).toBe("multiple");
    expect(dual.candidates).toEqual([{ year: 2001, week: 12 }, { year: 1986, week: 12 }]);
    expect(decode({ brand: "Trane", serial: "Z12345678" }).status).toBe("multiple");
  });

  it("Lennox family: factory + YY + month letter", () => {
    expect(decode({ brand: "Lennox", serial: "AB19F1234" }).candidates).toEqual([{ year: 2019, month: 6 }]);
    expect(decode({ brand: "Armstrong", serial: "XY98A1234" }).candidates).toEqual([{ year: 1998, month: 1 }]);
    expect(decode({ brand: "Ducane", serial: "AB24J1234" }).candidates).toEqual([{ year: 2024, month: 9 }]);
  });

  it("Goodman/Amana/Daikin HVAC: YYMM", () => {
    expect(decode({ brand: "Goodman", serial: "1609123456" })).toMatchObject({
      status: "decoded", confidence: "high", candidates: [{ year: 2016, month: 9 }],
    });
    expect(decode({ brand: "Amana", serial: "2001123456", equipmentType: "furnace" }).candidates)
      .toEqual([{ year: 2020, month: 1 }]);
    expect(decode({ brand: "Daikin", serial: "2312123456" }).candidates).toEqual([{ year: 2023, month: 12 }]);
  });

  it("Rheem HVAC: letter + WWYY", () => {
    expect(decode({ brand: "Rheem", serial: "A23151234", equipmentType: "furnace" }).candidates)
      .toEqual([{ year: 2015, week: 23 }]);
    expect(decode({ brand: "WeatherKing", serial: "XYZ1234B2318" }).candidates).toEqual([{ year: 2018, week: 23 }]);
  });

  it("York family: split year after 2004, 21-year cycle before", () => {
    expect(decode({ brand: "York", serial: "W1A512345" }).candidates).toEqual([{ year: 2015, month: 1 }]);
    expect(decode({ brand: "Coleman", serial: "W2K012345" }).candidates).toEqual([{ year: 2020, month: 9 }]);
    const legacy = decode({ brand: "Luxaire", serial: "AB12345" });
    expect(legacy.status).toBe("multiple");
    expect(legacy.candidates).toEqual([{ year: 1993, month: 1 }, { year: 1972, month: 1 }]);
  });
});

describe("water heater families", () => {
  it("A.O. Smith family: YYWW and older month letter", () => {
    expect(decode({ brand: "A.O. Smith", serial: "1234567890", equipmentType: "water_heater" }).candidates)
      .toEqual([{ year: 2012, week: 34 }]);
    expect(decode({ brand: "AO Smith", serial: "A123456789", equipmentType: "water_heater" }).candidates)
      .toEqual([{ year: 2012, week: 34 }]);
    expect(decode({ brand: "State", serial: "B98123456", equipmentType: "water_heater" }).candidates)
      .toEqual([{ year: 1998, month: 2 }]);
    expect(decode({ brand: "U.S. Craftmaster", serial: "205212345", equipmentType: "water_heater" }).candidates)
      .toEqual([{ year: 2020, week: 52 }]);
  });

  it("Bradford White: 20-year cycle, digit-count disambiguation, OA exception", () => {
    const eight = decode({ brand: "Bradford White", serial: "AB123456" });
    expect(eight).toMatchObject({ status: "decoded", candidates: [{ year: 2024, month: 2 }] });
    const seven = decode({ brand: "Bradford White", serial: "AB12345" });
    expect(seven.status).toBe("multiple");
    expect(seven.candidates).toEqual([{ year: 2004, month: 2 }, { year: 1984, month: 2 }]);
    expect(decode({ brand: "Bradford White", serial: "TB12345" }).candidates).toEqual([{ year: 1999, month: 2 }]);
    expect(decode({ brand: "Bradford White", serial: "OA12345" }).candidates).toEqual([{ year: 1997, month: 1 }]);
  });

  it("Rheem/Richmond/GE water heaters: both formats", () => {
    expect(decode({ brand: "Rheem", serial: "A23151234", equipmentType: "water_heater" }).candidates)
      .toEqual([{ year: 2015, week: 23 }]);
    expect(decode({ brand: "Richmond", serial: "0615A12345", equipmentType: "water_heater" }).candidates)
      .toEqual([{ year: 2015, month: 6 }]);
    expect(decode({ brand: "GE", serial: "W23151234", equipmentType: "water_heater" }).candidates)
      .toEqual([{ year: 2015, week: 23 }]);
  });

  it("Navien: model code then YY + month character, early plain date", () => {
    expect(decode({ brand: "Navien", serial: "NCB2423X15ABC" }).candidates).toEqual([{ year: 2023, month: 10 }]);
    expect(decode({ brand: "Navien", serial: "20190512" }).candidates).toEqual([{ year: 2019, month: 5 }]);
    expect(decode({ brand: "Navien", serial: "NCB2419215ABC" }).candidates).toEqual([{ year: 2019, month: 2 }]);
  });

  it("Rinnai: year letter from 2009, tail letters lower confidence, older digits", () => {
    expect(decode({ brand: "Rinnai", serial: "AB123456" })).toMatchObject({
      status: "decoded", candidates: [{ year: 2009, month: 2 }],
    });
    const tail = decode({ brand: "Rinnai", serial: "RB123456" });
    expect(tail.candidates).toEqual([{ year: 2023, month: 2 }]);
    expect(tail.confidence).toBe("low");
    expect(decode({ brand: "Rinnai", serial: "08.111234" }).candidates).toEqual([{ year: 2008, month: 11 }]);
  });
});

describe("appliance families", () => {
  it("GE/Hotpoint/Cafe: month letter + year letter, 12-year cycle dual", () => {
    const ge = decode({ brand: "GE", serial: "AA123456", equipmentType: "refrigerator" });
    expect(ge.status).toBe("multiple");
    expect(ge.candidates).toEqual([{ year: 2025, month: 1 }, { year: 2013, month: 1 }]);
    expect(decode({ brand: "Café", serial: "ZM123456", equipmentType: "range" }).candidates)
      .toEqual([{ year: 2019, month: 12 }, { year: 2007, month: 12 }]);
    expect(decode({ brand: "Hotpoint", serial: "DZ123456", equipmentType: "dishwasher" }).candidates)
      .toEqual([{ year: 2024, month: 2 }, { year: 2012, month: 2 }]);
  });

  it("Whirlpool family: year character + week, 30-year letter cycle", () => {
    const dual = decode({ brand: "Whirlpool", serial: "CX1212345", equipmentType: "washer" });
    expect(dual.status).toBe("multiple");
    // CX1212345 also reads as two factory letters + year digit 1 (2011,
    // week 21); both readings are offered, neither picked silently.
    expect(dual.candidates).toEqual([
      { year: 2020, week: 12 }, { year: 2011, week: 21 }, { year: 1990, week: 12 },
    ]);
    expect(dual.confidence).toBe("low");
    expect(decode({ brand: "Maytag", serial: "C51212345", equipmentType: "washer" }).candidates)
      .toEqual([{ year: 2015, week: 12 }]);
    expect(decode({ brand: "KitchenAid", serial: "HRG121234", equipmentType: "dishwasher" }).candidates)
      .toEqual([{ year: 1997, week: 12 }]);
    expect(decode({ brand: "Amana", serial: "CA1212345", equipmentType: "refrigerator" }).candidates)
      .toEqual([{ year: 2021, week: 12 }, { year: 2011, week: 21 }, { year: 1991, week: 12 }]);
  });

  it("Whirlpool two-letter prefix: both readings, and single-reading controls", () => {
    const both = decode({ brand: "KitchenAid", serial: "HR5121234", equipmentType: "dishwasher" });
    expect(both.status).toBe("multiple");
    expect(both.candidates).toEqual([{ year: 2015, week: 12 }, { year: 2005, week: 51 }]);
    expect(both.confidence).toBe("low");
    expect(both.explanation).toContain("reads two ways");
    // Second letter is not a year letter: only the two-factory-letter
    // digit reading parses.
    expect(decode({ brand: "Whirlpool", serial: "HZ5121234", equipmentType: "washer" }).candidates)
      .toEqual([{ year: 2015, week: 12 }]);
    // Digit reading's week is invalid (61): only the year-letter reading.
    expect(decode({ brand: "Whirlpool", serial: "HR1611234", equipmentType: "washer" }).candidates)
      .toEqual([{ year: 2005, week: 16 }]);
  });

  it("Frigidaire/Electrolux: year digit + week, decade candidates", () => {
    const result = decode({ brand: "Frigidaire", serial: "AB51234567" });
    expect(result.status).toBe("multiple");
    expect(result.candidates).toEqual([
      { year: 2025, week: 12 }, { year: 2015, week: 12 }, { year: 2005, week: 12 }, { year: 1995, week: 12 },
    ]);
    expect(decode({ brand: "Electrolux", serial: "CD90123456" }).candidates[0]).toEqual({ year: 2019, week: 1 });
  });

  it("LG: year digit + month, decade candidates", () => {
    const result = decode({ brand: "LG", serial: "501KR12345" });
    expect(result.status).toBe("multiple");
    expect(result.candidates).toEqual([
      { year: 2025, month: 1 }, { year: 2015, month: 1 }, { year: 2005, month: 1 }, { year: 1995, month: 1 },
    ]);
    expect(decode({ brand: "LG", serial: "912KR12345" }).candidates[0]).toEqual({ year: 2019, month: 12 });
  });

  it("Samsung: 15/11 characters, ~20-year cycle, 2026 unverified", () => {
    const fifteen = decode({ brand: "Samsung", serial: "ABCDEFGR1123456" });
    expect(fifteen.status).toBe("multiple");
    expect(fifteen.candidates).toEqual([{ year: 2021, month: 1 }, { year: 2001, month: 1 }]);
    expect(decode({ brand: "Samsung", serial: "ABCR1123456" }).candidates)
      .toEqual([{ year: 2021, month: 1 }, { year: 2001, month: 1 }]);
    const unverified = decode({ brand: "Samsung", serial: "ABCDEFGZ1123456" });
    expect(unverified.candidates).toEqual([{ year: 2026, month: 1 }, { year: 2006, month: 1 }]);
    expect(unverified.confidence).toBe("low");
  });

  it("Bosch family: FD number", () => {
    expect(decode({ brand: "Bosch", fdNumber: "FD9405" }).candidates).toEqual([{ year: 2014, month: 5 }]);
    expect(decode({ brand: "Thermador", fdNumber: "FD0305" }).candidates).toEqual([{ year: 2023, month: 5 }]);
    expect(decode({ brand: "Gaggenau", serial: "FD8511" }).candidates).toEqual([{ year: 2005, month: 11 }]);
    const missing = decode({ brand: "Bosch", serial: "123456789" });
    expect(missing.status).toBe("undecodable");
    expect(missing.explanation).toContain("FD number");
  });

  it("Kenmore: routed by model prefix to the original manufacturer", () => {
    expect(decode({ brand: "Kenmore", model: "106.51133210", serial: "CX1212345", equipmentType: "refrigerator" }).candidates)
      .toEqual([{ year: 2020, week: 12 }, { year: 2011, week: 21 }, { year: 1990, week: 12 }]);
    expect(decode({ brand: "Kenmore", model: "253.7041341", serial: "AB51234567", equipmentType: "refrigerator" }).candidates[0])
      .toEqual({ year: 2025, week: 12 });
    expect(decode({ brand: "Kenmore", model: "362.723254", serial: "AA123456", equipmentType: "range" }).candidates)
      .toEqual([{ year: 2025, month: 1 }, { year: 2013, month: 1 }]);
    expect(decode({ brand: "Kenmore", model: "795.71033", serial: "501KR12345", equipmentType: "refrigerator" }).candidates[0])
      .toEqual({ year: 2025, month: 1 });
    expect(decode({ brand: "Kenmore", model: "401.404838", serial: "ABCDEFGR1123456", equipmentType: "refrigerator" }).candidates)
      .toEqual([{ year: 2021, month: 1 }, { year: 2001, month: 1 }]);
    expect(decode({ brand: "Kenmore", model: "630.163034", fdNumber: "FD9405", equipmentType: "dishwasher" }).candidates)
      .toEqual([{ year: 2014, month: 5 }]);
    const noModel = decode({ brand: "Kenmore", serial: "CX1212345", equipmentType: "refrigerator" });
    expect(noModel.status).toBe("undecodable");
    expect(noModel.explanation).toContain("model");
  });
});

describe("ambiguous brands and failure modes", () => {
  it("Rheem without equipment type: one rule matching is medium confidence and says so", () => {
    const result = decode({ brand: "Rheem", serial: "0615A1234" });
    expect(result.candidates).toEqual([{ year: 2015, month: 6 }]);
    expect(result.confidence).toBe("medium");
    expect(result.explanation).toContain("only this rule matched");
  });

  it("Rheem without equipment type: both rules matching differently is multiple, never a silent pick", () => {
    const result = decode({ brand: "Rheem", serial: "0615B2318" });
    expect(result.status).toBe("multiple");
    expect(result.confidence).toBe("low");
    expect(result.candidates).toContainEqual({ year: 2018, week: 23 });
    expect(result.candidates).toContainEqual({ year: 2015, month: 6 });
  });

  it("Amana and Whirlpool route by equipment type", () => {
    expect(decode({ brand: "Amana", serial: "1609123456" }).candidates).toEqual([{ year: 2016, month: 9 }]);
    expect(decode({ brand: "Whirlpool", serial: "1234567890", equipmentType: "water_heater" }).candidates)
      .toEqual([{ year: 2012, week: 34 }]);
    expect(decode({ brand: "Whirlpool", serial: "CX1212345" }).status).toBe("multiple");
  });

  it("excludes future years", () => {
    expect(decode({ brand: "Carrier", serial: "3127U12345" }).status).toBe("undecodable");
    expect(decode({ brand: "Goodman", serial: "2701123456" }).status).toBe("undecodable");
    // A cycle candidate in the future drops out, leaving the past cycle.
    expect(decode({ brand: "GE", serial: "AL123456", equipmentType: "range" }).candidates)
      .toEqual([{ year: 2018, month: 1 }, { year: 2006, month: 1 }]);
  });

  it("falls back to the brand's other rule when the equipment type has none", () => {
    // A GE cooktop recorded on an HVAC item: no GE hvac rule exists, the
    // appliance dual-letter rule still decodes, at reduced confidence.
    const r = decode({ brand: "GE", serial: "LT081200Q", equipmentType: "furnace" });
    expect(r.candidates.length).toBeGreaterThan(0);
    expect(r.confidence).not.toBe("high");
    expect(r.explanation).toContain("other rule");
  });

  it("undecodable for a known brand, unsupported for unknown or missing brand", () => {
    expect(decode({ brand: "Carrier", serial: "9999U12345" }).status).toBe("undecodable");
    expect(decode({ brand: "Carrier", serial: "" }).status).toBe("undecodable");
    expect(decode({ brand: "Acme", serial: "123456" }).status).toBe("unsupported_brand");
    expect(decode({ serial: "123456" }).status).toBe("unsupported_brand");
    // Rheem has no refrigerator rule; the fallback tries its HVAC and
    // water-heater rules instead of refusing outright.
    expect(decode({ brand: "Rheem", serial: "A23151234", equipmentType: "refrigerator" }).candidates.length)
      .toBeGreaterThan(0);
  });

  it("GE serials missing a date character do not fabricate a year", () => {
    expect(decode({ brand: "GE", serial: "L", equipmentType: "refrigerator" }).status)
      .toBe("undecodable");
    expect(decode({ brand: "GE", serial: "", equipmentType: "refrigerator" }).status)
      .toBe("undecodable");
    expect(decode({ brand: "GE", serial: "A", equipmentType: "freezer" }).candidates)
      .toEqual([]);
  });

  it("freezer and oven route through appliance serial decoding", () => {
    expect(decode({ brand: "GE", serial: "AA123456", equipmentType: "freezer" }).candidates)
      .toEqual([{ year: 2025, month: 1 }, { year: 2013, month: 1 }]);
    expect(decode({ brand: "GE", serial: "AA123456", equipmentType: "oven" }).candidates)
      .toEqual([{ year: 2025, month: 1 }, { year: 2013, month: 1 }]);
  });

  it("a non-matching FD field falls back to the serial FD code", () => {
    expect(decode({ brand: "Bosch", fdNumber: "9405", serial: "FD9405" }).candidates)
      .toEqual([{ year: 2014, month: 5 }]);
    const neither = decode({ brand: "Bosch", fdNumber: "9405", serial: "123456789" });
    expect(neither.status).toBe("undecodable");
    expect(neither.explanation).toContain("FD number");
  });

  it("brand names colliding with Object.prototype do not throw", () => {
    const result = decode({ brand: "Constructor", serial: "123456" });
    expect(result.status).toBe("unsupported_brand");
    expect(decode({ brand: "toString", serial: "123456" }).status).toBe("unsupported_brand");
  });

  it("fallback downgrades confidence and names the stated type on every branch", () => {
    const inCategory = decode({ brand: "Trane", serial: "1612ABCDEF", equipmentType: "furnace" });
    const fallback = decode({ brand: "Trane", serial: "1612ABCDEF", equipmentType: "refrigerator" });
    expect(inCategory.confidence).toBe("medium");
    expect(fallback.confidence).toBe("low");
    expect(fallback.explanation).toContain("refrigerator equipment");

    // Both Rheem fallback rules agree; the explanation must not claim the
    // equipment type was not given, and confidence stays downgraded.
    const agree = decode({ brand: "Rheem", serial: "A23151234", equipmentType: "refrigerator" });
    expect(agree.candidates).toEqual([{ year: 2015, week: 23 }]);
    expect(agree.confidence).toBe("low");
    expect(agree.explanation).not.toContain("was not given");
    expect(agree.explanation).toContain("refrigerator equipment");

    // Fallback rules disagreeing: wording names the stated type too.
    const disagree = decode({ brand: "Rheem", serial: "0615B2318", equipmentType: "refrigerator" });
    expect(disagree.status).toBe("multiple");
    expect(disagree.confidence).toBe("low");
    expect(disagree.explanation).toContain("refrigerator equipment");
    expect(disagree.explanation).not.toContain("give the equipment type");
  });
});
