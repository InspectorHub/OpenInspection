/**
 * Pending (offline-queued) photos in an inspection's results (#490).
 *
 * A photo taken with no signal lands in the local pending store and stays
 * in the results as an entry with `pendingUpload: true` until the drain
 * uploads it and swaps in the real key. The phone has to show that count
 * — a 64px thumbnail with a "Queued" badge does not say whether the day's
 * photos actually left the phone. Item photos and defect photos (canned
 * state rows carry no photos; custom defect entries do) both count.
 *
 * Pure function over the projected results shape; defensive about unknown
 * shapes, so a malformed entry never breaks the status line.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function countPendingInPhotos(photos: unknown): number {
  if (!Array.isArray(photos)) return 0;
  let count = 0;
  for (const entry of photos) {
    if (isRecord(entry) && entry.pendingUpload === true) count += 1;
  }
  return count;
}

export function countPendingPhotos(results: unknown): number {
  if (!isRecord(results)) return 0;
  let count = 0;
  for (const result of Object.values(results)) {
    if (!isRecord(result)) continue;
    count += countPendingInPhotos(result.photos);
    const custom = isRecord(result.customComments) ? result.customComments.defects : undefined;
    if (Array.isArray(custom)) {
      for (const defect of custom) {
        if (isRecord(defect)) count += countPendingInPhotos(defect.photos);
      }
    }
  }
  return count;
}
