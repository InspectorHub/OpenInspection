/**
 * Nameplate read state: which photos a read sends, the two entry
 * points' availability, the session read cache, and the offline queue.
 * Split from `nameplate.ts` (plate readings and field resolution) for
 * the size ratchet; `nameplate.ts` re-exports everything here so hosts
 * keep one import site.
 */
import type {
  NameplateConfidence, NameplateFieldKey, NameplateFieldReading, PlateReading,
} from "./nameplate";

// ---------------------------------------------------------------------------
// Merging duplicate readings of one plate
// ---------------------------------------------------------------------------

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
function isSamePlate(a: PlateReading, b: PlateReading): boolean {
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
    if (at === -1) {
      // Two distinct plates can arrive with the same reader-assigned id
      // ("plate-1" from two reads); sheet lookup by id would then always
      // find the first. A non-merged plate whose id is taken gets a
      // unique suffix; a merged plate keeps the existing id.
      if (merged.some((existing) => existing.plateId === plate.plateId)) {
        let suffix = 2;
        while (merged.some((existing) => existing.plateId === `${plate.plateId}-${suffix}`)) {
          suffix++;
        }
        merged.push({ ...plate, plateId: `${plate.plateId}-${suffix}` });
      } else {
        merged.push(plate);
      }
    } else {
      merged[at] = mergeTwo(merged[at], plate);
    }
  }
  return merged;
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

const NAMEPLATE_MAX_PHOTOS = 8;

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
  // Recency: createdAt when the host supplies it. When no candidate
  // carries one (the photo strip has no timestamp), append order is the
  // recency proxy — later in the list is newer — so the newest photos
  // are read first instead of the oldest filling the batch.
  const anyTimestamp = candidates.some((c) => c.createdAt !== undefined);
  const newestFirst = candidates
    .map((candidate, index) => ({
      candidate,
      recency: candidate.createdAt ?? (anyTimestamp ? 0 : index),
      index,
    }))
    .sort((a, b) => b.recency - a.recency || b.index - a.index)
    .map((row) => row.candidate);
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
  /** 'single' for a one-photo read; absent reads as batch. */
  mode?: "batch" | "single";
  /** Read again: replace the cache on success instead of merging. */
  replace?: boolean;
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
  const key = (e: NameplateQueueEntry) => `${e.itemKey}|${e.mode ?? "batch"}|${e.replace ? "replace" : "merge"}|${[...e.photoIds].sort().join(",")}`;
  const candidate: NameplateQueueEntry = { ...entry, status: "queued" };
  // Only an in-flight request dedupes: a ready or failed entry for the
  // same photo set is history, and re-queueing (Read again offline)
  // must replace it rather than be swallowed by it.
  if (entries.some((e) => key(e) === key(candidate)
    && (e.status === "queued" || e.status === "reading"))) {
    return [...entries];
  }
  return [...entries.filter((e) => key(e) !== key(candidate)), candidate];
}

/** Entries to start when connectivity returns. Ready entries wait for the
 *  inspector to return to the item — a finished read never pops a sheet
 *  over whatever they are doing when the signal comes back. */
export function queueEntriesToStart(entries: readonly NameplateQueueEntry[]): NameplateQueueEntry[] {
  // Oldest first: a read queued in a basement starts before one queued
  // at the truck, whatever order the entries were stored in.
  return entries
    .filter((e) => e.status === "queued")
    .sort((a, b) => a.queuedAt.localeCompare(b.queuedAt));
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
