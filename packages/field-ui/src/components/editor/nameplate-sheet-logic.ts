import type { ItemAttribute } from "../../shared/types";
import { choiceLabel, choiceValue } from "../../shared/template-choices";
import { decodeSerialAge } from "../../shared/serial-decode";
import {
  crossCheckPrintedDate,
  resolveBrand,
  usableBrand,
  type NameplateConfidence,
  type NameplateFieldKey,
  type PlateReading,
} from "../../shared/nameplate";

/**
 * The confirmation sheet's pure logic: which readings land in which
 * attributes, what starts checked, and the apply plan a confirmation
 * produces. Nothing here writes — the plan is data the host executes
 * only after the inspector taps Fill in, so "confirm before write" is
 * structural, not a promise in the component.
 */

/** Where an attribute's current value came from, when a plate wrote it. */
export interface AttributeProvenance {
  plateId: string;
  plateLabel: string;
  value: string;
}

export { matchAttributeField, unitMatchesPlate } from "./nameplate-field-match";
import {
  matchAttributeField, unitMatchesPlate,
  type MatchedAttributeField, type SheetFieldKey,
} from "./nameplate-field-match";

export interface FillRow {
  id: string;
  attributeId: string;
  attributeName: string;
  /** The attribute's declared type; a number attribute is written as a number. */
  attributeType: ItemAttribute["type"];
  /** The recorded value already equals the reading: never pre-checked. */
  sameValue?: boolean;
  /** Character positions the reader could not settle, marked in the row. */
  uncertainIndices?: number[];
  field: SheetFieldKey;
  /** The pure value that would be stored ("2015", never "2015 · from the serial"). */
  newValue: string;
  oldValue?: string;
  checked: boolean;
  confidence: NameplateConfidence;
  /** Why this row needs attention: cross-plate replacement, rounding, ... */
  note?: string;
  /** Multi-year decode: the inspector picks, then the row can check. */
  yearChoices?: number[];
}

export interface AlsoRow {
  id: string;
  label: string;
  value: string;
  checked: boolean;
  confidence: NameplateConfidence;
  /** Why it has no attribute home (e.g. not one of the Select options). */
  reason?: string;
}

export interface NameplateSheet {
  fillRows: FillRow[];
  alsoRows: AlsoRow[];
  /** Printed date disagrees with every serial candidate: check the plate. */
  printedDateMismatch?: string;
  brandSource?: "typed" | "plate" | "attribute";
  resolvedBrand?: string;
}

const MONTH_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

function formatManufactureDate(year: number, month?: number): string {
  return month ? `${MONTH_NAMES[month - 1]} ${year}` : String(year);
}

/** "Also add to my template" starts off: changing a template is a
 *  persistent act and is never the default a Fill-in tap performs. */
export const NAMEPLATE_TEMPLATE_DEFAULT = false;

export function canAlsoAddToTemplate(input: {
  role?: string;
  online: boolean;
  editable: boolean;
  isReinspection: boolean;
  itemFromTemplate: boolean;
}): boolean {
  // Mirrors isAdminRole (server/lib/auth/roles.ts): this published package cannot import the server tree.
  // eslint-disable-next-line no-restricted-syntax
  return (input.role === "owner" || input.role === "manager" || input.role === "admin")
    && input.online
    && input.editable
    && !input.isReinspection
    && input.itemFromTemplate;
}

interface BuildInput {
  plate: PlateReading;
  attributes: readonly ItemAttribute[];
  values: Record<string, unknown>;
  provenance?: Record<string, AttributeProvenance>;
  /** Brand the inspector typed in the sheet; beats the plate's. */
  typedBrand?: string;
  /** Inspection date (YYYY-MM-DD) age is counted from; defaults to today. */
  inspectionDate?: string;
}

function textValue(raw: unknown): string | undefined {
  if (typeof raw === "string" && raw.trim()) return raw.trim();
  if (typeof raw === "number") return String(raw);
  return undefined;
}

/** Validate a reading against the attribute's type. Returns the value to
 *  store, or the reason it cannot land there. */
function coerceForAttribute(
  attribute: ItemAttribute,
  value: string,
): { value: string } | { reason: string } {
  if (attribute.type === "select" || attribute.type === "multi_select") {
    const choices = attribute.choices ?? [];
    const match = choices.find(
      (c) => choiceValue(c).toLowerCase() === value.toLowerCase()
        || choiceLabel(c).toLowerCase() === value.toLowerCase(),
    );
    if (!match) {
      return { reason: `"${value}" is not one of the ${attribute.name} options` };
    }
    return { value: choiceValue(match) };
  }
  if (attribute.type === "number") {
    const numeric = /-?\d+(?:\.\d+)?/.exec(value.replace(/,/g, ""));
    if (!numeric) return { reason: `"${value}" is not a number for ${attribute.name}` };
    return { value: numeric[0] };
  }
  if (attribute.type === "boolean") {
    return { reason: `"${value}" cannot fill the yes/no field ${attribute.name}` };
  }
  return { value };
}

export function buildNameplateSheet(input: BuildInput): NameplateSheet {
  const { plate, attributes, values } = input;
  const fillRows: FillRow[] = [];
  const alsoRows: AlsoRow[] = [];
  const matched = attributes
    .map((attribute) => ({ attribute, match: matchAttributeField(attribute) }))
    .filter((row): row is { attribute: ItemAttribute; match: MatchedAttributeField } => Boolean(row.match))
    .filter((row) => unitMatchesPlate(row.match.unit, plate));
  const attributeFor = (field: SheetFieldKey) =>
    matched.find((row) => row.match.field === field)?.attribute;

  const brandAttribute = attributeFor("brand");
  const brand = resolveBrand({
    typed: input.typedBrand,
    plate,
    attribute: brandAttribute ? textValue(values[brandAttribute.id]) : undefined,
  });

  const pushFill = (row: Omit<FillRow, "id" | "oldValue" | "attributeId" | "attributeName" | "attributeType" | "sameValue"> & { attribute: ItemAttribute }) => {
    const { attribute, ...rest } = row;
    const oldValue = textValue(values[attribute.id]);
    // Provenance for a field added as a new attribute is keyed by its
    // normalized name (it had no attribute id when the plate wrote it).
    const source = input.provenance?.[attribute.id]
      ?? input.provenance?.[`name:${attribute.name.toLowerCase().replace(/[^a-z0-9]/g, "")}`];
    const crossPlate = Boolean(
      source && source.plateId !== plate.plateId && oldValue && oldValue !== rest.newValue,
    );
    // A reading that already equals the recorded value writes nothing:
    // pre-checking it would present a no-op as work to confirm.
    const sameValue = oldValue !== undefined && rest.newValue !== ""
      && (oldValue.trim().toLowerCase() === rest.newValue.trim().toLowerCase()
        || (Number.isFinite(Number(oldValue)) && Number(oldValue) === Number(rest.newValue)));
    fillRows.push({
      ...rest,
      id: `fill:${attribute.id}`,
      attributeId: attribute.id,
      attributeName: attribute.name,
      attributeType: attribute.type,
      ...(sameValue ? { sameValue: true } : {}),
      ...(oldValue && oldValue !== rest.newValue ? { oldValue } : {}),
      // Replacing another plate's value is never pre-checked: two units
      // sharing one field must not silently overwrite each other.
      checked: crossPlate || sameValue ? false : rest.checked,
      ...(crossPlate
        ? { note: `Replaces the value from ${source?.plateLabel}: ${oldValue}` }
        : rest.note ? { note: rest.note } : {}),
    });
  };

  const pushAlso = (row: Omit<AlsoRow, "id">) => {
    alsoRows.push({ ...row, id: `also:${row.label.toLowerCase()}` });
  };

  // Direct plate fields.
  const directFields: NameplateFieldKey[] = [
    "brand", "model", "serial", "equipmentType", "fuel",
    "capacity", "voltage", "refrigerant", "fdNumber",
  ];
  for (const field of directFields) {
    const reading = plate.fields[field];
    const typedBrandRow = field === "brand" && usableBrand(input.typedBrand);
    const value = typedBrandRow ? usableBrand(input.typedBrand) : reading?.value.trim();
    if (!value) continue;
    const confidence: NameplateConfidence = typedBrandRow ? "high" : reading?.confidence ?? "medium";
    const attribute = attributeFor(field);
    const label = field === "equipmentType" ? "Equipment type"
      : field === "fdNumber" ? "FD number"
      : field[0].toUpperCase() + field.slice(1);
    if (!attribute) {
      // Exceptions that start checked in Also: the brand the inspector
      // typed themselves is already confirmed information.
      pushAlso({ label, value, checked: Boolean(typedBrandRow), confidence });
      continue;
    }
    const coerced = coerceForAttribute(attribute, value);
    if ("reason" in coerced) {
      pushAlso({ label, value, checked: false, confidence, reason: coerced.reason });
      continue;
    }
    const hasUncertain = (reading?.uncertain?.length ?? 0) > 0;
    pushFill({
      attribute,
      field,
      newValue: coerced.value,
      // High/medium confidence starts checked; low confidence and
      // unsettled characters wait for the inspector.
      checked: confidence !== "low" && !hasUncertain,
      confidence,
      ...(hasUncertain
        ? { uncertainIndices: (reading?.uncertain ?? []).map((u) => u.index) }
        : {}),
      ...(hasUncertain ? { note: "Check the marked characters against the photo" } : {}),
    });
  }

  // Manufacture date: printed date cross-checked against serial decoding.
  const serial = plate.fields.serial?.value ?? "";
  const decode = brand && serial
    ? decodeSerialAge({
        brand: brand.brand,
        model: plate.fields.model?.value ?? "",
        serial,
        fdNumber: plate.fields.fdNumber?.value,
        equipmentType: plate.fields.equipmentType?.value,
      })
    : undefined;
  const candidates = decode
    ? [...new Map(decode.candidates.map((c) => [c.year, c])).values()]
    : [];
  const check = crossCheckPrintedDate(plate, candidates.map((c) => c.year));
  const printedDateMismatch = check.status === "mismatch"
    ? `Printed date (${plate.printedDate?.raw}) doesn't match the serial — check the plate`
    : undefined;

  const settledYear = check.status === "match" ? check.year
    : candidates.length === 1 ? candidates[0].year
    : plate.printedDate && candidates.length === 0 ? plate.printedDate.year
    : undefined;
  const settledMonth = settledYear !== undefined && plate.printedDate?.year === settledYear
    ? plate.printedDate.month
    : candidates.find((c) => c.year === settledYear)?.month;
  // Confidence follows the evidence that settled the year: a printed
  // date agreeing with the decode is high; a single decode candidate
  // carries the decode's own confidence; a printed date alone carries
  // its reading confidence — never a blanket high for any printed date.
  const yearConfidence: NameplateConfidence = check.status === "mismatch" ? "low"
    : check.status === "match" ? "high"
    : candidates.length === 1 ? decode?.confidence ?? "medium"
    : plate.printedDate?.confidence ?? "medium";
  const inspectionYear = Number((input.inspectionDate ?? new Date().toISOString()).slice(0, 4));

  const yearAttribute = attributeFor("year");
  const ageAttribute = attributeFor("age");
  const manufactureAttribute = attributeFor("manufactureDate");
  const multiYear = settledYear === undefined && candidates.length > 1;

  if (multiYear) {
    const choices = candidates.map((c) => c.year).sort((a, b) => a - b);
    if (yearAttribute) {
      pushFill({
        attribute: yearAttribute, field: "year", newValue: "",
        checked: false, confidence: "low",
        note: `Year made: ${choices.length} years fit the serial`,
        yearChoices: choices,
      });
    }
  } else if (settledYear !== undefined) {
    if (yearAttribute) {
      pushFill({
        attribute: yearAttribute, field: "year", newValue: String(settledYear),
        checked: yearConfidence !== "low", confidence: yearConfidence,
      });
    }
    if (ageAttribute) {
      pushFill({
        attribute: ageAttribute, field: "age",
        newValue: String(Math.max(0, inspectionYear - settledYear)),
        checked: yearConfidence !== "low", confidence: yearConfidence,
      });
    }
    if (manufactureAttribute) {
      const existing = textValue(values[manufactureAttribute.id]);
      const formatted = formatManufactureDate(settledYear, settledMonth);
      // An existing same-year value is the inspector's own wording; a
      // month refinement does not rewrite it.
      if (!existing || !existing.includes(String(settledYear))) {
        const coerced = manufactureAttribute.type === "date"
          ? { value: `${settledYear}-${String(settledMonth ?? 1).padStart(2, "0")}-01` }
          : { value: formatted };
        pushFill({
          attribute: manufactureAttribute, field: "manufactureDate",
          newValue: coerced.value,
          checked: yearConfidence !== "low", confidence: yearConfidence,
          ...(manufactureAttribute.type === "date"
            ? { note: settledMonth ? "Stored as the first of the month" : "Only the year is known; stored as January 1" }
            : {}),
        });
      }
    }
    if (!yearAttribute && !ageAttribute && !manufactureAttribute) {
      // The manufacture date is the main harvest of the read; with no
      // attribute to hold it, it starts checked as a new attribute.
      pushAlso({
        label: settledMonth ? "Manufacture date" : "Year made",
        value: formatManufactureDate(settledYear, settledMonth),
        checked: yearConfidence !== "low",
        confidence: yearConfidence,
      });
    } else if (settledMonth && !manufactureAttribute) {
      // The month would otherwise be lost behind a year/age attribute.
      pushAlso({
        label: "Manufacture date",
        value: formatManufactureDate(settledYear, settledMonth),
        checked: false,
        confidence: yearConfidence,
      });
    }
  }

  for (const row of plate.extra) {
    pushAlso({ label: row.label, value: row.value, checked: false, confidence: row.confidence });
  }

  return {
    fillRows,
    alsoRows,
    ...(printedDateMismatch ? { printedDateMismatch } : {}),
    ...(brand ? { brandSource: brand.source, resolvedBrand: brand.brand } : {}),
  };
}

export {
  buildApplyPlan, provenanceFromPlan, type NameplateApplyPlan,
} from "./nameplate-apply-plan";
