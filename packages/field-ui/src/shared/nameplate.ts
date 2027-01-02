import { inferEquipmentType } from "./equipment-attributes";
import { decodeSerialAge } from "./serial-decode";

/**
 * Nameplate reading model and the pure state logic around it.
 *
 * A read produces one `PlateReading` per physical plate. Nothing in this
 * module writes inspection data: readings become writes only through the
 * confirmation sheet's apply plan, after the inspector checks each field.
 * Age and recall conclusions are never stored here either — the cache
 * holds the transcription and its provenance, and conclusions are
 * recomputed from it on every open.
 */

export type NameplateConfidence = "high" | "medium" | "low";

export type NameplateFieldKey =
  | "brand"
  | "model"
  | "serial"
  | "equipmentType"
  | "fuel"
  | "capacity"
  | "voltage"
  | "refrigerant"
  | "fdNumber";

/** One character the reader could not settle, with the candidates it saw. */
export interface UncertainCharacter {
  /** Zero-based index into the field value. */
  index: number;
  /** The character as transcribed. */
  read: string;
  /** Other characters it could be (e.g. ["8"] for a worn "B"). */
  alternatives: string[];
}

export interface NameplateFieldReading {
  /** Transcribed exactly as printed: leading zeros and case preserved. */
  value: string;
  confidence: NameplateConfidence;
  uncertain?: UncertainCharacter[];
}

/** A manufacture date printed on the plate itself, when it prints one. */
export interface PrintedManufactureDate {
  year: number;
  month?: number;
  /** The raw printed text, for display beside the parsed value. */
  raw: string;
  confidence: NameplateConfidence;
}

export interface PlateReading {
  plateId: string;
  /** Photos this plate was read from; a far shot and a close-up merge. */
  photoIds: string[];
  fields: Partial<Record<NameplateFieldKey, NameplateFieldReading>>;
  /** Readings with no canonical field (BTU, amps, phase, ...). */
  extra: Array<{ label: string; value: string; confidence: NameplateConfidence }>;
  printedDate?: PrintedManufactureDate;
}

/** "Whirlpool · Range or oven" — how a plate names itself in the sheet. */
export function plateLabel(plate: PlateReading): string {
  const brand = plate.fields.brand?.value.trim();
  const type = plate.fields.equipmentType?.value.trim();
  const model = plate.fields.model?.value.trim();
  const parts = [brand, type].filter(Boolean);
  if (parts.length > 0) return parts.join(" · ");
  return model ? `Plate · ${model}` : "Plate";
}

/**
 * Which-plate order: the plate whose equipment type matches the item
 * label first (a water-heater plate on a "Water heater" item), the rest
 * in read order. Sorting never pre-selects; the inspector still chooses.
 */
export function sortPlatesForItem(plates: readonly PlateReading[], itemLabel: string): PlateReading[] {
  const wanted = inferEquipmentType(itemLabel);
  if (!wanted) return [...plates];
  const matches = (plate: PlateReading) =>
    inferEquipmentType(plate.fields.equipmentType?.value ?? "") === wanted;
  return [...plates.filter(matches), ...plates.filter((p) => !matches(p))];
}

const COPY_LABELS: Array<[NameplateFieldKey, string]> = [
  ["brand", "Brand"],
  ["model", "Model"],
  ["serial", "Serial"],
  ["equipmentType", "Equipment type"],
  ["fuel", "Fuel"],
  ["capacity", "Capacity"],
  ["voltage", "Voltage"],
  ["refrigerant", "Refrigerant"],
  ["fdNumber", "FD number"],
];

/**
 * Copy-all text: every reading on the plate, checked or not, one
 * `Label: value` per line. Its purpose is the escape hatch for templates
 * with nowhere to put a field, so nothing is filtered out.
 */
export function copyAllText(plate: PlateReading): string {
  const lines: string[] = [];
  for (const [key, label] of COPY_LABELS) {
    const value = plate.fields[key]?.value.trim();
    if (value) lines.push(`${label}: ${value}`);
  }
  if (plate.printedDate) lines.push(`Manufacture date: ${plate.printedDate.raw}`);
  for (const row of plate.extra) lines.push(`${row.label}: ${row.value}`);
  return lines.join("\n");
}

export type PrintedDateCheck =
  | { status: "match"; year: number }
  | { status: "mismatch"; printedYear: number; candidateYears: number[] }
  | { status: "no-printed-date" }
  | { status: "no-candidates" };

/**
 * Cross-check the printed manufacture date against the serial-decode
 * candidates. A match settles a multi-year decode; a mismatch with every
 * candidate usually means a character was misread and is surfaced as a
 * warning, never silently resolved either way.
 */
export function crossCheckPrintedDate(
  plate: PlateReading,
  candidateYears: readonly number[],
): PrintedDateCheck {
  if (!plate.printedDate) return { status: "no-printed-date" };
  if (candidateYears.length === 0) return { status: "no-candidates" };
  if (candidateYears.includes(plate.printedDate.year)) {
    return { status: "match", year: plate.printedDate.year };
  }
  return { status: "mismatch", printedYear: plate.printedDate.year, candidateYears: [...candidateYears] };
}

const NOT_A_BRAND = new Set(["unknown", "n/a", "na", "none", "-", "not visible", "illegible"]);

/** A brand value that names nothing is missing, not a brand. */
export function usableBrand(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed || NOT_A_BRAND.has(trimmed.toLowerCase())) return undefined;
  return trimmed;
}

export type BrandSource = "typed" | "plate" | "attribute";

/**
 * Which brand age decoding and recall matching run under: what the
 * inspector typed beats what the plate printed, which beats the item's
 * existing attribute. The source travels with it so the sheet can say
 * where the brand came from.
 */
export function resolveBrand(input: {
  typed?: string;
  plate?: PlateReading;
  attribute?: string;
}): { brand: string; source: BrandSource } | undefined {
  const typed = usableBrand(input.typed);
  if (typed) return { brand: typed, source: "typed" };
  const fromPlate = usableBrand(input.plate?.fields.brand?.value);
  if (fromPlate) return { brand: fromPlate, source: "plate" };
  const attribute = usableBrand(input.attribute);
  if (attribute) return { brand: attribute, source: "attribute" };
  return undefined;
}

export interface UncertainCharacterQuestion {
  field: NameplateFieldKey;
  index: number;
  read: string;
  alternatives: string[];
  /** What the answer decides. Only conclusion-changing characters are asked. */
  decides: "year" | "recall";
}

function candidateYears(brand: string, model: string, serial: string, equipmentType?: string): string {
  const result = decodeSerialAge({ brand, model, serial, ...(equipmentType ? { equipmentType } : {}) });
  return [...new Set(result.candidates.map((c) => c.year))].sort((a, b) => a - b).join(",");
}

/**
 * The uncertain characters worth interrupting for: only those whose
 * alternatives change a conclusion — the decoded year candidates, or the
 * recall tier (via the caller's tier probe, since matching lives with
 * the host). Every other low-confidence character is marked in its row
 * for checking against the photo, not turned into a question.
 */
export function uncertainCharacterQuestions(
  plate: PlateReading,
  options: {
    brand: string;
    equipmentType?: string;
    /** Recall tier for a serial/model variant, when the host can answer. */
    recallTier?: (variant: { brand: string; model: string; serial: string }) => string | undefined;
  },
): UncertainCharacterQuestion[] {
  const questions: UncertainCharacterQuestion[] = [];
  const model = plate.fields.model?.value ?? "";
  const serial = plate.fields.serial?.value ?? "";
  for (const field of ["serial", "model"] as const) {
    const reading = plate.fields[field];
    for (const uncertain of reading?.uncertain ?? []) {
      if (!reading || uncertain.index >= reading.value.length) continue;
      const variants = uncertain.alternatives.map((alt) =>
        reading.value.slice(0, uncertain.index) + alt + reading.value.slice(uncertain.index + 1));
      const decidesYear = field === "serial" && variants.some((variant) =>
        candidateYears(options.brand, model, variant, options.equipmentType)
        !== candidateYears(options.brand, model, serial, options.equipmentType));
      const decidesRecall = options.recallTier !== undefined && variants.some((variant) =>
        options.recallTier?.({
          brand: options.brand,
          model: field === "model" ? variant : model,
          serial: field === "serial" ? variant : serial,
        }) !== options.recallTier?.({ brand: options.brand, model, serial }));
      if (decidesYear || decidesRecall) {
        questions.push({
          field,
          index: uncertain.index,
          read: uncertain.read,
          alternatives: uncertain.alternatives,
          decides: decidesYear ? "year" : "recall",
        });
      }
    }
  }
  return questions;
}

/** Apply the inspector's answer to one uncertain character. */
export function answerUncertainCharacter(
  plate: PlateReading,
  question: UncertainCharacterQuestion,
  choice: string,
): PlateReading {
  const reading = plate.fields[question.field];
  if (!reading) return plate;
  const value = reading.value.slice(0, question.index) + choice + reading.value.slice(question.index + 1);
  const uncertain = (reading.uncertain ?? []).filter((u) => u.index !== question.index);
  return {
    ...plate,
    fields: {
      ...plate.fields,
      [question.field]: {
        value,
        confidence: reading.confidence === "low" ? "medium" : reading.confidence,
        ...(uncertain.length > 0 ? { uncertain } : {}),
      },
    },
  };
}

export {
  mergePlateReadings, selectNameplatePhotos, nameplateEntryAvailability, cacheProvenance,
  planIncrementalRead, applyIncrementalRead, removePhotosFromCache,
  readAgainPlan, rememberPlateSelection, enqueueNameplateRead,
  queueEntriesToStart, markQueueEntry, queueNotice,
  type NameplatePhotoCandidate, type NameplatePhotoSelection,
  type NameplateEntryAvailability, type NameplateReadCache,
  type IncrementalReadPlan, type NameplateQueueStatus,
  type NameplateQueueEntry,
} from "./nameplate-read-state";
