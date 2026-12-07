// Photo strip of ItemEditor: count badge, thumbnail strip, queued offline
// previews and the status line. Split out of ./ItemEditor.tsx at the 400-line
// ceiling. Behavior-preserving move: no logic changed, only the module boundary.
import { ItemPhotoStrip, type StripPhoto } from "../media-studio/ItemPhotoStrip";
import { itemMediaCaption } from "./item-media-caption";
import type { ItemEditorProps } from "./item-editor-props";
import { m } from "../../i18n";

export interface ItemEditorPhotosProps {
  itemId: string;
  inspectionId?: ItemEditorProps["inspectionId"];
  coverKey?: ItemEditorProps["coverKey"];
  photos: StripPhoto[];
  queuedPreviews?: ItemEditorProps["queuedPreviews"];
  photoUploading?: ItemEditorProps["photoUploading"];
  onAddPhoto?: ItemEditorProps["onAddPhoto"];
  onAddPhotoChooser?: ItemEditorProps["onAddPhotoChooser"];
  onOpenPhoto?: ItemEditorProps["onOpenPhoto"];
  onReorderPhotos?: ItemEditorProps["onReorderPhotos"];
  onBulkDetachPhotos?: ItemEditorProps["onBulkDetachPhotos"];
  moveTargets?: ItemEditorProps["moveTargets"];
  onBulkMovePhotos?: ItemEditorProps["onBulkMovePhotos"];
  videoPosterUrl?: ItemEditorProps["videoPosterUrl"];
  pendingPhotoUrl?: ItemEditorProps["pendingPhotoUrl"];
  photoUrl: (key: string) => string;
}

export function ItemEditorPhotos(props: ItemEditorPhotosProps) {
  const { itemId, inspectionId, coverKey, photos, queuedPreviews, photoUploading, onAddPhoto, onAddPhotoChooser, onOpenPhoto, onReorderPhotos, onBulkDetachPhotos, moveTargets, onBulkMovePhotos, videoPosterUrl, pendingPhotoUrl, photoUrl } = props;

  // Photo count is read in several places (badge, caption, empty-state copy).
  const photoCount = photos.length;
  const queuedCount = queuedPreviews?.length ?? 0;

  // Photo-strip status line (uploading / empty / counts).
  let photoStatus: string;
  if (photoUploading) {
    photoStatus = m.editor_uploading();
  } else if (photoCount === 0 && queuedCount === 0) {
    photoStatus = m.editor_item_photos_none();
  } else {
    const queuedSuffix = queuedCount > 0 ? m.editor_item_photo_queued_suffix({ count: queuedCount }) : "";
    photoStatus = `${itemMediaCaption(photos as Array<{ mediaType?: string }>) ?? ""}${queuedSuffix}`;
  }

  return (
    <>
 {/* Photo strip with count badge */}
 <div>
 <div className="flex items-center justify-between mb-1">
 <label className="text-[11px] font-bold uppercase tracking-wide text-ih-fg-3">
 {m.editor_item_photos_label()}
 </label>
 {photoCount > 0 && (
 <span className="inline-flex items-center gap-1 text-[10px] font-bold text-ih-primary-text bg-ih-primary-tint px-1.5 py-0.5 rounded">
 <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
 </svg>
 {photoCount}
 </span>
 )}
 </div>
 {/* Task 8 — visible thumbnail strip (edited derivative as the face) +
 cover ring + add tile + tap-to-viewer + long-press reorder; Task 9 adds
 Drive-style multi-select bulk detach. Replaces the old bare Add button. */}
 <ItemPhotoStrip
 inspectionId={inspectionId ?? ""}
 itemId={itemId}
 photos={photos}
 coverKey={coverKey ?? null}
 photoUrl={photoUrl}
 onAddPhoto={onAddPhoto ? () => onAddPhoto() : undefined}
 onAddPhotoChooser={onAddPhotoChooser}
 onOpen={(i) => onOpenPhoto?.(itemId, i)}
 onReorder={onReorderPhotos ? (order) => onReorderPhotos(itemId, order) : undefined}
 selectable={!!onBulkDetachPhotos || !!onBulkMovePhotos}
 onBulkDetach={onBulkDetachPhotos ? (indices) => onBulkDetachPhotos(itemId, indices) : undefined}
 moveTargets={moveTargets ? moveTargets.filter((mt) => mt.itemId !== itemId) : undefined}
 onBulkMove={onBulkMovePhotos ? (indices, to) => onBulkMovePhotos(itemId, indices, to) : undefined}
 photoUploading={photoUploading}
 videoPosterUrl={videoPosterUrl}
 pendingPhotoUrl={pendingPhotoUrl}
 />
 {/* Task 4 — queued offline photo previews rendered below the strip */}
 {queuedCount > 0 && (
 <div className="flex flex-wrap items-center gap-2 mt-2">
 {(queuedPreviews ?? []).map((preview) => (
 <div key={preview.objectUrl} className="relative w-16 h-16 rounded-lg overflow-hidden border border-ih-border flex-shrink-0">
  <img
  src={preview.objectUrl}
  alt={preview.name}
  className="w-full h-full object-cover opacity-70"
  />
  <span className="absolute bottom-0 left-0 right-0 flex justify-center pb-0.5">
  <span className="text-[9px] font-bold uppercase bg-ih-watch-bg text-ih-watch-fg rounded px-1">
   {m.editor_item_photo_queued_badge()}
  </span>
  </span>
 </div>
 ))}
 </div>
 )}
 <span className="block mt-1 text-[12px] text-ih-fg-3">
 {photoStatus}
 </span>
 </div>
    </>
  );
}
