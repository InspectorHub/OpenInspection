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

const CONFIDENCE_RANK: Record<NameplateConfidence, number> = { high: 3, medium: 2, low: 1 };

function normalizeIdentity(value: string | undefined): string {
  return (value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * Whether two readings are the same physical plate: same serial, or —
 * when neither carries a serial — same brand and model. A reading with a
 * serial never merges into one without on brand+model alone: two units
 * of the same model are exactly the case that must stay separate.
 */
export function isSamePlate(a: PlateReading, b: PlateReading): boolean {
  const serialA = normalizeIdentity(a.fields.serial?.value);
  const serialB = normalizeIdentity(b.fields.serial?.value);
  if (serialA && serialB) return serialA === serialB;
  if (serialA || serialB) return false;
  const brandA = normalizeIdentity(a.fields.brand?.value);
  const modelA = normalizeIdentity(a.fields.model?.value);
  return Boolean(brandA && modelA)
    && brandA === normalizeIdentity(b.fields.brand?.value)
    && modelA === normalizeIdentity(b.fields.model?.value);
}

function mergeField(
  a: NameplateFieldReading | undefined,
  b: NameplateFieldReading | undefined,
): NameplateFieldReading | undefined {
  if (!a) return b;
  if (!b) return a;
  return CONFIDENCE_RANK[b.confidence] > CONFIDENCE_RANK[a.confidence] ? b : a;
}

function mergeTwo(a: PlateReading, b: PlateReading): PlateReading {
  const fields: PlateReading["fields"] = {};
  const keys = new Set([...Object.keys(a.fields), ...Object.keys(b.fields)]) as Set<NameplateFieldKey>;
  for (const key of keys) {
    const merged = mergeField(a.fields[key], b.fields[key]);
    if (merged) fields[key] = merged;
  }
  const extra = [...a.extra];
  for (const row of b.extra) {
    if (!extra.some((e) => e.label.toLowerCase() === row.label.toLowerCase() && e.value === row.value)) {
      extra.push(row);
    }
  }
  const printedDate = !a.printedDate ? b.printedDate
    : !b.printedDate ? a.printedDate
    : CONFIDENCE_RANK[b.printedDate.confidence] > CONFIDENCE_RANK[a.printedDate.confidence]
      ? b.printedDate : a.printedDate;
  return {
    plateId: a.plateId,
    photoIds: [...new Set([...a.photoIds, ...b.photoIds])],
    fields,
    extra,
    ...(printedDate ? { printedDate } : {}),
  };
}

/** Collapse far-shot/close-up duplicates of one plate into one reading. */
export function mergePlateReadings(plates: readonly PlateReading[]): PlateReading[] {
  const merged: PlateReading[] = [];
  for (const plate of plates) {
    const at = merged.findIndex((existing) => isSamePlate(existing, plate));
    if (at === -1) merged.push(plate);
    else merged[at] = mergeTwo(merged[at], plate);
  }
  return merged;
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

// ---------------------------------------------------------------------------
// Photo selection: dual entry and pre-screen ordering
// ---------------------------------------------------------------------------

export interface NameplatePhotoCandidate {
  photoId: string;
  /** Epoch ms; absent sorts as oldest. */
  createdAt?: number;
  /** On-device text detection: true = has text, false = none, null/absent = unknown. */
  textDetected?: boolean | null;
}

export interface NameplatePhotoSelection {
  photoIds: string[];
  /** Photos skipped because pre-screening found no text on them. */
  skippedNoText: string[];
  mode: "single" | "prescreened" | "latest-first";
  /** What to tell the inspector about which photos were read, when the
   *  host could not pre-screen (the web degradation). */
  disclosure?: string;
}

export const NAMEPLATE_MAX_PHOTOS = 8;

/**
 * Which photos a read sends. Batch entry reads at most 8: with on-device
 * text detection, text-bearing photos first (newest first), undetected
 * next, no-text photos skipped — each photo sent is the workspace's own
 * provider tokens. Without detection (web), newest first and the
 * disclosure says so. Single-photo entry reads exactly that photo.
 */
export function selectNameplatePhotos(
  candidates: readonly NameplatePhotoCandidate[],
  options: { singlePhotoId?: string; prescreenAvailable: boolean; limit?: number },
): NameplatePhotoSelection {
  if (options.singlePhotoId) {
    return { photoIds: [options.singlePhotoId], skippedNoText: [], mode: "single" };
  }
  const limit = options.limit ?? NAMEPLATE_MAX_PHOTOS;
  const newestFirst = [...candidates].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  if (!options.prescreenAvailable) {
    const selected = newestFirst.slice(0, limit);
    return {
      photoIds: selected.map((c) => c.photoId),
      skippedNoText: [],
      mode: "latest-first",
      disclosure: `Reading the ${selected.length} newest photo${selected.length === 1 ? "" : "s"}. `
        + "Open a single photo to read only that one.",
    };
  }
  const withText = newestFirst.filter((c) => c.textDetected === true);
  const unknown = newestFirst.filter((c) => c.textDetected !== true && c.textDetected !== false);
  const noText = newestFirst.filter((c) => c.textDetected === false);
  return {
    photoIds: [...withText, ...unknown].slice(0, limit).map((c) => c.photoId),
    skippedNoText: noText.map((c) => c.photoId),
    mode: "prescreened",
  };
}

export interface NameplateEntryAvailability {
  batch: { visible: boolean; queueableOffline: boolean };
  single: { visible: boolean; queueableOffline: boolean };
}

/**
 * The two entries. Batch ("Identify from photo" over the item's photos)
 * appears only when the item has attributes a reading could fill;
 * single-photo reading is always available on a photo, because its
 * landing spots (Copy all, add-as-attribute) need no existing field.
 * Both queue offline instead of failing.
 */
export function nameplateEntryAvailability(input: {
  hasFillableAttributes: boolean;
  photoCount: number;
  resourceAvailable: boolean;
}): NameplateEntryAvailability {
  const visible = input.resourceAvailable && input.photoCount > 0;
  return {
    batch: { visible: visible && input.hasFillableAttributes, queueableOffline: true },
    single: { visible, queueableOffline: true },
  };
}

// ---------------------------------------------------------------------------
// Read cache: provenance, incremental reads, deletion, Read again
// ---------------------------------------------------------------------------

export interface NameplateReadCache {
  itemKey: string;
  /** ISO timestamp of the read that produced `plates`. */
  readAt: string;
  /** Photos already read into this cache. */
  photoIds: string[];
  plates: PlateReading[];
  /** The plate the inspector chose; asked once, remembered here. */
  selectedPlateId?: string;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Read Dec 27 from 3 photos" — where the readings came from. */
export function cacheProvenance(cache: NameplateReadCache): string {
  const date = new Date(cache.readAt);
  const when = Number.isNaN(date.getTime())
    ? cache.readAt
    : `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`;
  const count = cache.photoIds.length;
  return `Read ${when} from ${count} photo${count === 1 ? "" : "s"}`;
}

export interface IncrementalReadPlan {
  /** Photos never read into this cache; only these need a new read. */
  newPhotoIds: string[];
  /** Cached photos that no longer exist on the item. */
  removedPhotoIds: string[];
  /** True when the cache answers as-is: no new or removed photos. */
  upToDate: boolean;
}

export function planIncrementalRead(
  cache: NameplateReadCache | undefined,
  currentPhotoIds: readonly string[],
): IncrementalReadPlan {
  const cached = new Set(cache?.photoIds ?? []);
  const current = new Set(currentPhotoIds);
  const newPhotoIds = currentPhotoIds.filter((id) => !cached.has(id));
  const removedPhotoIds = (cache?.photoIds ?? []).filter((id) => !current.has(id));
  return {
    newPhotoIds,
    removedPhotoIds,
    upToDate: Boolean(cache) && newPhotoIds.length === 0 && removedPhotoIds.length === 0,
  };
}

/** Fold an incremental read of new photos into the cache, merging plates. */
export function applyIncrementalRead(
  cache: NameplateReadCache | undefined,
  input: { itemKey: string; readAt: string; photoIds: string[]; plates: PlateReading[] },
): NameplateReadCache {
  const plates = mergePlateReadings([...(cache?.plates ?? []), ...input.plates]);
  const selectedPlateId = cache?.selectedPlateId
    && plates.some((p) => p.plateId === cache.selectedPlateId)
    ? cache.selectedPlateId
    : undefined;
  return {
    itemKey: input.itemKey,
    readAt: input.readAt,
    photoIds: [...new Set([...(cache?.photoIds ?? []), ...input.photoIds])],
    plates,
    ...(selectedPlateId ? { selectedPlateId } : {}),
  };
}

/**
 * A deleted photo takes its plates with it — unless another surviving
 * photo also read the same plate. Selection clears if its plate went.
 */
export function removePhotosFromCache(
  cache: NameplateReadCache,
  removedPhotoIds: readonly string[],
): NameplateReadCache {
  const removed = new Set(removedPhotoIds);
  const photoIds = cache.photoIds.filter((id) => !removed.has(id));
  const surviving = new Set(photoIds);
  const plates = cache.plates
    .map((plate) => ({ ...plate, photoIds: plate.photoIds.filter((id) => surviving.has(id)) }))
    .filter((plate) => plate.photoIds.length > 0);
  const selectedPlateId = cache.selectedPlateId
    && plates.some((p) => p.plateId === cache.selectedPlateId)
    ? cache.selectedPlateId
    : undefined;
  return {
    itemKey: cache.itemKey, readAt: cache.readAt, photoIds, plates,
    ...(selectedPlateId ? { selectedPlateId } : {}),
  };
}

/** Read again discards the cache and re-reads every current photo. */
export function readAgainPlan(currentPhotoIds: readonly string[]): { photoIds: string[] } {
  return { photoIds: [...currentPhotoIds] };
}

export function rememberPlateSelection(
  cache: NameplateReadCache,
  plateId: string,
): NameplateReadCache {
  return { ...cache, selectedPlateId: plateId };
}

// ---------------------------------------------------------------------------
// Offline queue
// ---------------------------------------------------------------------------

export type NameplateQueueStatus = "queued" | "reading" | "ready" | "failed";

export interface NameplateQueueEntry {
  id: string;
  itemKey: string;
  photoIds: string[];
  queuedAt: string;
  status: NameplateQueueStatus;
  error?: string;
}

/** Queue a read for when connectivity returns. Same item + same photo
 *  set already queued is the same request, not a second one. */
export function enqueueNameplateRead(
  entries: readonly NameplateQueueEntry[],
  entry: Omit<NameplateQueueEntry, "status">,
): NameplateQueueEntry[] {
  const key = (e: NameplateQueueEntry) => `${e.itemKey}|${[...e.photoIds].sort().join(",")}`;
  const candidate: NameplateQueueEntry = { ...entry, status: "queued" };
  if (entries.some((e) => key(e) === key(candidate) && e.status !== "failed")) {
    return [...entries];
  }
  return [...entries.filter((e) => key(e) !== key(candidate)), candidate];
}

/** Entries to start when connectivity returns. Ready entries wait for the
 *  inspector to return to the item — a finished read never pops a sheet
 *  over whatever they are doing when the signal comes back. */
export function queueEntriesToStart(entries: readonly NameplateQueueEntry[]): NameplateQueueEntry[] {
  return entries.filter((e) => e.status === "queued");
}

export function markQueueEntry(
  entries: readonly NameplateQueueEntry[],
  id: string,
  status: NameplateQueueStatus,
  error?: string,
): NameplateQueueEntry[] {
  return entries.map((e) => (e.id === id ? { ...e, status, ...(error ? { error } : {}) } : e));
}

export function queueNotice(entry: NameplateQueueEntry): string {
  switch (entry.status) {
    case "queued":
      return "Nameplate read queued — it will run when you are back online.";
    case "reading":
      return "Reading nameplate…";
    case "ready":
      return "Nameplate read is ready to confirm.";
    case "failed":
      return entry.error ?? "Couldn't read a data plate. Try a closer, clearer photo.";
  }
}
