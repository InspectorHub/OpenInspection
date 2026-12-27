import { useState } from "react";
import { Button, useLayer } from "@core/shared-ui";
import { m } from "../../i18n";

/** One stored photo that can be reused, with the entry fields a copy must keep. */
export interface ReusablePhoto {
  key: string;
  croppedKey?: string;
  annotatedKey?: string;
  mediaId?: string;
  caption?: string;
  crop?: unknown;
  annotationsJson?: string;
}

export interface ReusePhotoGroup {
  sectionTitle: string;
  itemLabel: string;
  photos: ReusablePhoto[];
}

/** The copy endpoint takes at most ten entries per call. */
const MAX_REUSE_PHOTOS = 10;

/**
 * Pick photos already taken in this inspection to reference from another item or defect row.
 * The host copies the files onto fresh keys, so each reuse is an independent photo.
 */
export function ReusePhotoPicker({
  groups,
  photoUrl,
  busy,
  onClose,
  onAdd,
}: {
  groups: ReusePhotoGroup[];
  photoUrl: (key: string) => string;
  busy: boolean;
  onClose: () => void;
  onAdd: (photos: ReusablePhoto[]) => void;
}) {
  useLayer(true, { onEscape: () => { if (!busy) onClose(); }, lockScroll: true });
  const [selected, setSelected] = useState<Map<string, ReusablePhoto>>(new Map());
  const toggle = (photo: ReusablePhoto) => {
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(photo.key)) next.delete(photo.key);
      else if (next.size < MAX_REUSE_PHOTOS) next.set(photo.key, photo);
      return next;
    });
  };
  const count = selected.size;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label={m.editor_addmedia_from_inspection()}>
      <button type="button" aria-label={m.common_close()} className="absolute inset-0 bg-ih-backdrop" onClick={() => { if (!busy) onClose(); }} />
      <div className="relative flex max-h-[85dvh] w-full max-w-lg flex-col rounded-t-2xl bg-ih-bg-card p-4 shadow-ih-popover sm:rounded-2xl">
        <h2 className="mb-3 text-[15px] font-bold text-ih-fg-1">{m.editor_addmedia_from_inspection()}</h2>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {groups.length === 0 && <p className="py-8 text-center text-sm text-ih-fg-3">{m.editor_reuse_empty()}</p>}
          {groups.map((group) => (
            <div key={`${group.sectionTitle}\n${group.itemLabel}`} className="mb-4">
              <div className="mb-2 text-[12px] font-bold text-ih-fg-2">
                {group.sectionTitle} › {group.itemLabel}
              </div>
              <div className="grid grid-cols-4 gap-2">
                {group.photos.map((photo, index) => {
                  const isSelected = selected.has(photo.key);
                  return (
                    <button
                      key={photo.key}
                      type="button"
                      aria-pressed={isSelected}
                      aria-label={`${group.sectionTitle} ${group.itemLabel} ${index + 1}${photo.caption ? `: ${photo.caption}` : ""}`}
                      onClick={() => toggle(photo)}
                      className={`relative aspect-square overflow-hidden rounded-lg border-2 ${isSelected ? "border-ih-primary" : "border-transparent"}`}
                    >
                      <img src={photoUrl(photo.annotatedKey ?? photo.croppedKey ?? photo.key)} alt={photo.caption ?? ""} className="h-full w-full object-cover" loading="lazy" />
                      {isSelected && (
                        <span className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-ih-primary text-[11px] font-bold text-ih-fg-inverse">
                          ✓
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        <div className="mt-3 flex gap-2">
          <Button variant="secondary" className="min-h-11 flex-1" disabled={busy} onClick={onClose}>
            {m.common_cancel()}
          </Button>
          <Button
            variant="primary"
            className="min-h-11 flex-1"
            pending={busy}
            disabled={count === 0}
            onClick={() => onAdd([...selected.values()])}
          >
            {m.editor_reuse_add_count({ count, s: count === 1 ? "" : "s" })}
          </Button>
        </div>
      </div>
    </div>
  );
}
