import type { ReusePhotoGroup, ReusablePhoto } from "../components/editor/ReusePhotoPicker";
import { findingKey } from "../shared/finding-key";

interface SectionLike {
  id: string;
  title?: string;
  name?: string;
  items: Array<{ id: string; label?: string; name?: string }>;
}

type Entry = Record<string, unknown>;

function reusable(entry: Entry): ReusablePhoto | null {
  const key = entry.key;
  if (typeof key !== "string" || key === "") return null;
  if (entry.mediaType === "video" || entry.pendingUpload === true) return null;
  const photo: ReusablePhoto = { key };
  if (typeof entry.croppedKey === "string") photo.croppedKey = entry.croppedKey;
  if (typeof entry.annotatedKey === "string") photo.annotatedKey = entry.annotatedKey;
  if (typeof entry.mediaId === "string") photo.mediaId = entry.mediaId;
  if (typeof entry.caption === "string") photo.caption = entry.caption;
  if (entry.crop !== undefined) photo.crop = entry.crop;
  if (typeof entry.annotationsJson === "string") photo.annotationsJson = entry.annotationsJson;
  return photo;
}

function photosOf(value: unknown): ReusablePhoto[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const photo = entry && typeof entry === "object" ? reusable(entry as Entry) : null;
    return photo ? [photo] : [];
  });
}

/**
 * Every stored photo in the inspection, grouped by section and item in template order, for the
 * reuse picker. Item photos and defect-row photos both count; a photo referenced twice is
 * listed once. Pending uploads and videos are left out: there is no stored file to copy yet.
 */
export function collectReusablePhotos(
  sections: readonly SectionLike[],
  results: Record<string, Entry>,
  activeUnitId: string | null,
): ReusePhotoGroup[] {
  const groups: ReusePhotoGroup[] = [];
  const seen = new Set<string>();
  for (const section of sections) {
    for (const item of section.items) {
      const entry = results[findingKey(activeUnitId, section.id, item.id)] ?? results[`${section.id}:${item.id}`] ?? {};
      const photos: ReusablePhoto[] = [];
      const add = (list: ReusablePhoto[]) => {
        for (const photo of list) {
          if (seen.has(photo.key)) continue;
          seen.add(photo.key);
          photos.push(photo);
        }
      };
      add(photosOf(entry.photos));
      const tabs = (entry.tabs ?? {}) as Record<string, unknown>;
      for (const tab of ["information", "limitations", "defects"]) {
        const rows = Array.isArray(tabs[tab]) ? (tabs[tab] as Entry[]) : [];
        for (const row of rows) add(photosOf(row.photos));
      }
      const custom = ((entry.customComments ?? {}) as Record<string, unknown>);
      for (const tab of ["information", "limitations", "defects"]) {
        const rows = Array.isArray(custom[tab]) ? (custom[tab] as Entry[]) : [];
        for (const row of rows) add(photosOf(row.photos));
      }
      if (photos.length > 0) {
        groups.push({
          sectionTitle: section.title ?? section.name ?? section.id,
          itemLabel: item.label ?? item.name ?? item.id,
          photos,
        });
      }
    }
  }
  return groups;
}
