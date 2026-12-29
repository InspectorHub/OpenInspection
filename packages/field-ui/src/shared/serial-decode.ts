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
 * Rules are data (SERIAL_DECODE_RULES in `serial-decode-rules.ts`, parsers
 * in `serial-decode-parsers.ts`) with a source tier and the date the
 * rule was verified against that source, so the community can correct or
 * extend a family in one place. Known-unresolved points (Trane S/Z letters,
 * Rinnai tail letters, the Samsung 2026 code) decode to dual candidates at
 * reduced confidence rather than picking a side.
 */
import { SERIAL_DECODE_RULES } from "./serial-decode-rules";
import type {
  SerialDecodeCandidate,
  SerialDecodeInput,
  SerialDecodeResult,
  SerialDecodeRule,
  SerialRuleSourceTier,
} from "./serial-decode-rules";
import { PARSERS, clean, type Parsed } from "./serial-decode-parsers";

export { SERIAL_DECODE_RULES };
export type {
  SerialDecodeCandidate,
  SerialDecodeInput,
  SerialDecodeResult,
  SerialDecodeRule,
  SerialRuleSourceTier,
};

type Category = SerialDecodeRule["category"];
type Confidence = SerialDecodeResult["confidence"];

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
    case "freezer":
    case "oven":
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
  // Own-property lookup only: brand "Constructor" normalizes to
  // "constructor", and a plain-object lookup would return the inherited
  // Object constructor instead of no alias.
  const aliasKey = normalizeBrand(input.brand ?? "");
  const brandKey = normalizeBrand(
    (Object.hasOwn(BRAND_ALIASES, aliasKey) ? BRAND_ALIASES[aliasKey] : undefined)
      ?? input.brand ?? "",
  );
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
  const inCategory = category ? routes.filter((r) => r.category === category) : routes;
  // The stated equipment type has no rule for this brand (a GE cooktop filed
  // under an HVAC item, say): fall back to the brand's other rules rather
  // than refusing, and say so in the explanation at reduced confidence.
  const fellBack = category !== undefined && inCategory.length === 0;
  const statedType = (input.equipmentType ?? "").toLowerCase().replace(/[\s-]+/g, " ");
  const applicable = fellBack ? routes : inCategory;

  const attempts = applicable
    .map((rule) => PARSERS[rule.id](serial, input))
    .filter((p): p is Parsed => p !== undefined)
    .map((p) => ({ parsed: p, result: toResult(p, now) }))
    .filter((a): a is { parsed: Parsed; result: SerialDecodeResult } => a.result !== undefined);

  if (attempts.length === 0) {
    const needsFd = applicable.some((r) => r.id === "bosch-appliance")
      || (applicable.some((r) => r.id === "kenmore-appliance")
        && clean(input.model).startsWith("630"));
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
    if (fellBack) {
      return {
        ...result,
        confidence: downgrade(result.confidence),
        explanation: `${result.explanation} No serial rule is known for this brand as ${statedType} equipment; decoded with the brand's other rule.`,
      };
    }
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
    // Agreement does not cancel the fallback: when the stated type had no
    // rule, say so (the type WAS given) and keep the downgrade.
    return {
      ...attempts[0].result,
      confidence: fellBack ? downgrade(attempts[0].result.confidence) : "medium",
      explanation: fellBack
        ? `${attempts[0].result.explanation} No serial rule is known for this brand as ${statedType} equipment; every matching rule agrees.`
        : `${attempts[0].result.explanation} Equipment type was not given, but every matching rule agrees.`,
    };
  }
  return {
    status: "multiple",
    candidates: merged,
    confidence: "low",
    ...(attempts[0].result.ruleId ? { ruleId: attempts[0].result.ruleId } : {}),
    explanation: fellBack
      ? `No serial rule is known for this brand as ${statedType} equipment, and its other rules matched differently. ${attempts.map((a) => a.result.explanation).join(" ")}`
      : `This brand uses different serial rules by equipment type and more than one matched; give the equipment type to narrow it down. ${attempts.map((a) => a.result.explanation).join(" ")}`,
  };
}
