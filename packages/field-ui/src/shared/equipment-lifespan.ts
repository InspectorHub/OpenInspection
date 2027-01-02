/**
 * Typical-lifespan reference for recorded equipment.
 *
 * The ranges follow the InterNACHI "Life Expectancy" chart's order of
 * magnitude for major appliances and HVAC/water-heating equipment. They are
 * REFERENCE ranges for planning conversations ("this water heater is past
 * the age these typically last"), never a verdict on the unit in front of
 * the inspector: condition, maintenance and installation decide actual
 * life, and this module must never feed a rating automatically. Every
 * answer carries its disclaimer so a surface cannot quote the range
 * without it.
 */

export interface LifespanRange {
  /** Typical service life in years, low–high. */
  minYears: number;
  maxYears: number;
}

/**
 * Reference ranges by equipment type (the recall library's categories,
 * plus the panel's generic hvac/appliance). A type with no entry answers
 * null — no reference is better than an invented one.
 */
export const EQUIPMENT_LIFESPAN_YEARS: Readonly<Partial<Record<string, LifespanRange>>> = {
  water_heater: { minYears: 8, maxYears: 12 },
  furnace: { minYears: 15, maxYears: 20 },
  boiler: { minYears: 15, maxYears: 25 },
  air_conditioner: { minYears: 10, maxYears: 15 },
  heat_pump: { minYears: 10, maxYears: 15 },
  hvac: { minYears: 10, maxYears: 20 },
  refrigerator: { minYears: 10, maxYears: 15 },
  freezer: { minYears: 10, maxYears: 15 },
  dishwasher: { minYears: 8, maxYears: 12 },
  washer: { minYears: 10, maxYears: 14 },
  dryer: { minYears: 10, maxYears: 14 },
  range: { minYears: 13, maxYears: 17 },
  oven: { minYears: 13, maxYears: 17 },
  microwave: { minYears: 8, maxYears: 11 },
};

export type LifespanPosition =
  /** Younger than the typical range. */
  | "within_typical"
  /** Inside the typical range: budgeting for replacement is reasonable. */
  | "in_typical_range"
  /** Older than the typical range. Not a failure prediction. */
  | "past_typical"
  /** Age unknown: range only. */
  | "unknown_age";

export interface LifespanReference {
  equipmentType: string;
  range: LifespanRange;
  /** Whole years, when a manufacture year was supplied. */
  ageYears: number | null;
  position: LifespanPosition;
  /** One quotable sentence, disclaimer included. */
  label: string;
}

export const LIFESPAN_DISCLAIMER =
  "Typical lifespan is a reference range (InterNACHI life-expectancy chart), not a prediction for this unit.";

/**
 * The lifespan reference for one unit. `manufactureYear` and `asOfYear`
 * are calendar years (the inspection year, not today, when quoting a
 * report). A future manufacture year is a data error, not a negative age:
 * it answers unknown_age rather than printing nonsense.
 */
export function lifespanReference(input: {
  equipmentType: string | undefined;
  manufactureYear?: number | undefined;
  asOfYear: number;
}): LifespanReference | null {
  if (!input.equipmentType) return null;
  // Own-property lookup: "constructor"/"__proto__" as a recorded type
  // must not resolve through the prototype chain.
  const range = Object.hasOwn(EQUIPMENT_LIFESPAN_YEARS, input.equipmentType)
    ? EQUIPMENT_LIFESPAN_YEARS[input.equipmentType]
    : undefined;
  if (!range) return null;
  const year = input.manufactureYear;
  const ageYears = year !== undefined && Number.isInteger(year)
    && year >= 1900 && year <= input.asOfYear
    ? input.asOfYear - year
    : null;
  const position: LifespanPosition = ageYears === null
    ? "unknown_age"
    : ageYears < range.minYears
      ? "within_typical"
      : ageYears <= range.maxYears
        ? "in_typical_range"
        : "past_typical";
  const rangeText = `${range.minYears}–${range.maxYears} years`;
  const label = ageYears === null
    ? `Typical lifespan for this equipment is about ${rangeText}. ${LIFESPAN_DISCLAIMER}`
    : position === "past_typical"
      ? `At about ${ageYears} years old, this unit is past the typical ${rangeText} lifespan. ${LIFESPAN_DISCLAIMER}`
      : position === "in_typical_range"
        ? `At about ${ageYears} years old, this unit is within the typical ${rangeText} lifespan range. ${LIFESPAN_DISCLAIMER}`
        : `At about ${ageYears} years old, this unit is younger than the typical ${rangeText} lifespan. ${LIFESPAN_DISCLAIMER}`;
  return { equipmentType: input.equipmentType, range, ageYears, position, label };
}
