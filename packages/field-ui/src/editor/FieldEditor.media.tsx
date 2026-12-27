/*
 * Photo / media operations: the camera + library inputs, the add-media
 * chooser and video capture state, the photo studio, the cover writes, the
 * photo upload + burst batch handlers, the upload-attach effect, and the
 * photo-ops bindings (viewer, crop, reorder, detach, move).
 */
import { useState, useCallback, useEffect, useRef } from "react";
import type { FieldDataSource, PhotoSource } from "../data-source";
import { readOriginalQuality } from "../shared/original-quality";
import { useInspectionState } from "../hooks/useInspection";
import { findingKey } from "../hooks/findings/shared";
import { useFindings } from "../hooks/useFindings";
import { usePhotoOps } from "../hooks/usePhotoOps";
import { useEditorCapabilities } from "../hooks/useEditorCapabilities";
import { usePhotoBatchUpload } from "../hooks/usePhotoBatchUpload";
import { attachPhotoBatch } from "../hooks/attachPhotoBatch";
import { useReportCoverWrites } from "../hooks/useReportCoverWrites";
import { addOfflinePhotos } from "../collab/offline-photo-batch";
import {
  offlinePhotoRejectionMessages,
  onlinePhotoRejectionMessages,
} from "./photo-rejection-messages";
import { VideoCapture } from "../components/media-studio/VideoCapture";
import { attachUploadedVideo } from "../components/media-studio/attach-uploaded-video";
import { bakePhoto } from "../components/media-studio/bakePhoto";
import { bakeBatch } from "../components/media-studio/bakeBatch";
import { type PhotoStudioItem } from "../components/media-studio/photo-studio-target";
import { AddMediaChooser } from "../components/editor/AddMediaChooser";
import { ReusePhotoPicker, type ReusablePhoto } from "../components/editor/ReusePhotoPicker";
import { collectReusablePhotos } from "./reuse-photos";
import { readPhotoSource, rememberPhotoSource } from "./photo-source-memory";
import { m } from "../i18n";
import { guardPhotoOps } from "../read-only-guards";
import type * as Y from "yjs";

export function useEditorMedia(ctx: {
  state: ReturnType<typeof useInspectionState>;
  findings: ReturnType<typeof useFindings>;
  dataSource: FieldDataSource;
  photoUpload: ReturnType<typeof usePhotoBatchUpload>;
  notify: FieldDataSource["notify"];
  writeDoc: Y.Doc | null;
  /** The named report open in the editor; absent means the primary report. */
  reportId?: string;
  readOnly: boolean;
  activeUnitId: string | null;
  caps: ReturnType<typeof useEditorCapabilities>;
  videoProvider: ReturnType<FieldDataSource["session"]>["videoProvider"];
  streamCustomerSubdomain: ReturnType<FieldDataSource["session"]>["streamCustomerSubdomain"];
}) {
  const {
    state, findings, dataSource, photoUpload, notify, writeDoc, reportId, readOnly, activeUnitId, caps,
    videoProvider, streamCustomerSubdomain,
  } = ctx;
  // Task 16 — split the single photo input into a camera capture input
  // (single file, capture=environment — "Take photo") and a library input
  // (multiple, no capture — "Add from library", desktop's default add-photo
  // affordance). Both feed the same handlePhotoUpload batch handler.
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const libraryInputRef = useRef<HTMLInputElement>(null);

  /* Plan 7 — add-media chooser (photo OR video) + video capture overlay. The
   * add tile opens the chooser; Task 16 split "Photo" into "Take photo"
   * (camera input) and "Add from library" (multi-select library input),
   * "Video" opens VideoCapture. Video upload requires a connection (it does NOT
   * use the offline photo queue — clip sizes make IndexedDB replay impractical). */
  const [addMediaChooser, setAddMediaChooser] = useState<{ itemId: string } | null>(null);
  const [videoCaptureTarget, setVideoCaptureTarget] = useState<{ itemId: string } | null>(null);
  const [reusePicker, setReusePicker] = useState<{ itemId: string; target: { kind: "canned" | "custom"; id: string } | null } | null>(null);
  const [reuseBusy, setReuseBusy] = useState(false);

  /**
   * #494 — the remembered-source fast path for the add tile: the last-used
   * source (camera or library) opens directly, no chooser tap. No memory
   * yet, or a remembered source whose input is gone: the chooser. Callers
   * use this on mobile only — desktop keeps the chooser (it also offers video).
   */
  const openPhotoEntry = useCallback((itemId: string) => {
    const remembered = readPhotoSource();
    if (remembered === 'camera' && cameraInputRef.current) { cameraInputRef.current.click(); return; }
    if (remembered === 'library' && libraryInputRef.current) { libraryInputRef.current.click(); return; }
    setAddMediaChooser({ itemId });
  }, []);

  /* Photo studio state */
  const [photoStudioOpen, setPhotoStudioOpen] = useState(false);
  const [photoStudioUrl, setPhotoStudioUrl] = useState<string | null>(null);
  const [photoStudioKey, setPhotoStudioKey] = useState<string | null>(null);
  const [photoStudioIndex, setPhotoStudioIndex] = useState(0);
  const [photoStudioTotal, setPhotoStudioTotal] = useState(0);
  // The item (and section) the open studio saves onto; null falls back to the active item.
  const [photoStudioItem, setPhotoStudioItem] = useState<PhotoStudioItem | null>(null);
  // Single entry point for opening the PhotoAnnotator — keeps the five state
  // setters in lockstep across every caller (gallery annotate, tools dock).
  const openPhotoStudio = useCallback(
   (next: { url: string | null; key: string | null; index: number; total: number; item?: PhotoStudioItem }) => {
    setPhotoStudioItem(next.item ?? null);
    setPhotoStudioUrl(next.url);
    setPhotoStudioKey(next.key);
    setPhotoStudioIndex(next.index);
    setPhotoStudioTotal(next.total);
    setPhotoStudioOpen(true);
   },
   [],
  );
  // DB-16 — set/clear report cover, the baked cover crop and the annotation fallback: each its own guarded
  // command channel, and a refused save is reported.
  const coverWrites = useReportCoverWrites(String(state.inspection.id), reportId);

  /* ---------------------------------------------------------------- */
  /* Photo / media operations (extracted hook) */
  /* ---------------------------------------------------------------- */

  const {
   viewer,
   setViewer,
   photoCropTarget,
   setPhotoCropTarget,
   recropWarn,
   setRecropWarn,
   galleryCropSource,
   setGalleryCropSource,
   sessionCoverCrop,
   setSessionCoverCrop,
   posterTarget,
   setPosterTarget,
   coverKey,
   videoPosterUrl,
   pendingPhotoUrl,
   itemGalleryPhotos,
   onOpenPhoto,
   onReorderPhotos,
   onBulkDetachPhotos,
   moveTargets,
   onBulkMovePhotos,
   onViewerAction, getItemPhotos,
   performPhotoCropSave,
   performPhotoAnnotationSave,
  } = guardPhotoOps(usePhotoOps({
   state,
   findings,
   streamCustomerSubdomain,
   // #181 — photo array ops route through the Y.Doc (the DO persists it to D1).
   collabDoc: writeDoc,
   reportId,
   // Phase U (Batch C2a) — scope photo composite keys to the active unit.
   activeUnitId,
   setPhotoStudioUrl,
   setPhotoStudioKey,
   setPhotoStudioIndex,
   setPhotoStudioTotal,
   setPhotoStudioOpen,
   setPhotoStudioItem,
  }), readOnly);

  /* ---------------------------------------------------------------- */
  /* Photo upload */
  /* ---------------------------------------------------------------- */

  /**
  * FE-2 — uploads go through the host's media uploader (`usePhotoBatchUpload`): the old direct
  * fetch('/api/…/upload') bypassed the BFF token relay (unauthenticated in saas, C-12 class) and swallowed
  * every failure silently. The effect below attaches returned keys and surfaces failures as a toast.
  */
  // FE-3 — when set, the next picked photo pins to this defect row instead
  // of the item; armed by ItemEditor's per-defect chip right before the
  // picker opens, consumed (and cleared) by handlePhotoUpload.
  const pendingPhotoTargetRef = useRef<{ kind: "canned" | "custom"; id: string } | null>(null);

  // Task 16 — Worker subrequest safety: a batch fans out one upstream upload
  // call per file, so an unbounded selection could blow the host's request
  // budget. Cap the batch and tell the user rather than silently dropping the overflow.
  const MAX_BATCH_PHOTOS = 20;

  const handlePhotoUpload = useCallback(
  (e: React.ChangeEvent<HTMLInputElement>) => {
  const all = Array.from(e.target.files ?? []);
  // Read before any await: the camera input is the one with `capture`; the other is the library picker.
  const source: PhotoSource = e.target === cameraInputRef.current ? "camera" : "library";
  // #494 — remember the source for the session: the next add tile goes
  // straight to it instead of costing a chooser tap. (Burst never reaches
  // this handler — it commits through handleBurstCommit.)
  if (source === 'camera' || source === 'library') rememberPhotoSource(source);
  if (all.length === 0 || !state.activeItemId || readOnly) return;
  const itemId = state.activeItemId;
  const overflow = all.length > MAX_BATCH_PHOTOS;
  const files = overflow ? all.slice(0, MAX_BATCH_PHOTOS) : all;

  // N2+N4 — bake before submit (auto-orient + downscale + EXIF/GPS strip),
  // unless the user opted into original quality. Capture the
  // defect target ref into a local BEFORE the await so a second picker open
  // cannot clobber it. The offline branch below keeps the RAW File (Task 5
  // bakes at replay). Single-file selections take this exact same path with
  // a one-element array, so behavior is byte-identical to the old code.
  const orig = readOriginalQuality();
  const target = pendingPhotoTargetRef.current;
  pendingPhotoTargetRef.current = null;
  void (async () => {
  const bakedFiles = await bakeBatch(files, orig, dataSource.media.decodeImage?.bind(dataSource.media), (err) =>
  notify(m.editor_route_photo_not_converted({ reason: err.message }), "error", { durationMs: 8000 }));
  if (overflow) notify(m.editor_route_photos_batch_capped(), "warning", { durationMs: 6000 });
  if (bakedFiles.length === 0) return; // every file was skipped and reported: nothing to store or upload

  // #181 PR-G — offline: persist each baked photo locally + append a
  // PENDING doc entry (empty key + pendingUpload) per file. The strip
  // renders them from the local blob; the drain (on reconnect / online)
  // uploads each to R2 and swaps in the real key.
  // #475 — defect-targeted offline adds take the SAME queue: the pending
  // entry lands on the defect row (via `defectTarget`) and the drain swaps
  // it into that row's photos array, so a defect photo taken with no signal
  // is queued with the same "Queued" tile and retry as an item photo —
  // it no longer falls through to the online uploader and vanishes.
  const doc = writeDoc;
  const sid = state.sectionIdForItem(itemId) ?? state.currentSection?.id;
  if (!dataSource.isOnline() && doc && sid) {
   // Phase U (Batch C2a) — key the offline pending-photo doc entry to the active
   // unit. At activeUnitId == null this === the legacy `_default:{sid}:{itemId}`.
   const fk = findingKey(activeUnitId, sid, itemId);
   // The host's store may reject a file; the rest of the batch still goes through and the user hears once, with the
   // count. It is a photo that was not added, not a save failure, so the save state is left alone.
   const batch = await addOfflinePhotos(dataSource.media.store, doc, { inspectionId: String(state.inspection.id), ...(reportId ? { reportId } : {}), findingKey: fk, itemId, source, ...(target ? { defectTarget: target, sectionId: sid } : {}) }, bakedFiles);
   for (const message of offlinePhotoRejectionMessages(batch, bakedFiles.length)) notify(message, "error", { durationMs: 8000 });
  } else {
   // A file input's change event fires once per file-chooser selection (the chooser is modal) and the input
   // is reset after it is read, so there is no double click to repeat. A batch queues behind one in flight.
   photoUpload.submit({
   itemId,
   findingKey: findingKey(activeUnitId, sid ?? "", itemId),
   files: bakedFiles,
   target,
   source,
   });
  }

  })();
  // Reset both inputs so re-picking the same file(s) re-fires onChange
  if (cameraInputRef.current) cameraInputRef.current.value = "";
  if (libraryInputRef.current) libraryInputRef.current.value = "";
  },
  [state.activeItemId, state.inspection.id, dataSource, photoUpload.submit, notify, writeDoc, readOnly, state.sectionIdForItem, state.currentSection, activeUnitId],
  );

  const handleBurstCommit = useCallback(
  (blobs: Blob[]) => {
  if (blobs.length === 0 || readOnly) return;
  // No target item: say so, never drop the frames silently.
  if (!state.burstCameraItemId) { notify(m.editor_burst_no_item(), "warning", { durationMs: 6000 }); return; }
  const itemId = state.burstCameraItemId;

  // N4 — bake each frame before upload. Burst frames are already
  // canvas-captured JPEGs (no EXIF), so this is purely the downscale; it
  // no-ops on frames already below the cap. Honors the original-quality opt-out.
  const orig = readOriginalQuality();
  void (async () => {
  const files: Blob[] = [];
  for (let i = 0; i < blobs.length; i++) {
   const f = new File([blobs[i]], `burst-${i + 1}.jpg`, { type: "image/jpeg" });
   files.push(orig ? f : await bakePhoto(f));
  }
  // The burst's "Done" guards its own repeat (BurstCamera), so each commit reaches here once.
  const sid = state.sectionIdForItem(itemId) ?? state.currentSection?.id;
  // #475 — a burst set taken offline queues like any other photo batch
  // instead of taking the online uploader and vanishing with no tile.
  if (!dataSource.isOnline() && writeDoc && sid) {
   const fk = findingKey(activeUnitId, sid, itemId);
   const batch = await addOfflinePhotos(dataSource.media.store, writeDoc, { inspectionId: String(state.inspection.id), ...(reportId ? { reportId } : {}), findingKey: fk, itemId, source: "burst" }, files);
   for (const message of offlinePhotoRejectionMessages(batch, files.length)) notify(message, "error", { durationMs: 8000 });
   return;
  }
  photoUpload.submit({ itemId, findingKey: findingKey(activeUnitId, sid ?? "", itemId), files, target: null, source: "burst" });
  })();
  },
  [state.burstCameraItemId, state.sectionIdForItem, state.currentSection, activeUnitId, photoUpload.submit, notify, readOnly, dataSource, writeDoc],
  );

  // Attach uploaded photo keys once a batch has finished — to the item, or
  // (FE-3) to the specific defect row the batch was bound to. Runs after the save-indicator effect above,
  // as the fetcher's effects did, so the attach is the last word on the dirty flag.
  const processedUploads = useRef(new WeakSet<object>());
  useEffect(() => {
  const settled = photoUpload.outcomes.filter((o) => !processedUploads.current.has(o));
  if (settled.length === 0) return;
  for (const o of settled) processedUploads.current.add(o);
  photoUpload.consume(photoUpload.outcomes.length);
  for (const d of settled) {
  // Attach every successful key exactly as before — unchanged regardless of
  // whether the submission was a single file or a batch.
  attachPhotoBatch(findings, d);
  // results[] reports how many files of a large selection made it. Success and failure toasts are mutually
  // exclusive; a file the host kept on the device (kept) is neither: it gets a neutral toast of its own.
  const total = d.results.length;
  const keptCount = d.results.filter((r) => !r.ok && r.kept === true).length;
  const successCount = d.results.filter((r) => r.ok).length;
  const failCount = total - successCount - keptCount;
  if (total === 0) {
  // No file reached the uploader (an empty batch): say so rather than showing nothing.
  notify(m.editor_route_photo_upload_failed(), "error", { durationMs: 8000 });
  continue;
  }
  if (keptCount > 0) notify(m.editor_route_photos_kept({ count: keptCount, s: keptCount === 1 ? "" : "s" }), "info", { durationMs: 6000 });
  if (failCount > 0) {
  for (const message of onlinePhotoRejectionMessages(d.results)) notify(message, "error", { durationMs: 8000 });
  } else if (successCount > 0) {
  notify(
  m.editor_route_photos_added({ count: successCount, s: successCount === 1 ? "" : "s", toDefect: d.targetType === "defect" ? " to defect" : "" }),
  "success",
  { durationMs: 2000 },
  );
  }
  }
  }, [photoUpload.outcomes, photoUpload.consume, findings, notify]);

  // Task 16 — hoisted so the SAME elements mount in both the mobile and
  // desktop render trees below (they're two separate early-return JSX trees,
  // not nested). FE-2 already hit this bug once for the old single photo
  // input (see the comment that used to sit here): a ref/overlay defined only
  // in the desktop tree is simply null/absent on mobile, so any handler that
  // targets it silently no-ops. camera/library inputs feed handlePhotoUpload
  // directly; the add-media chooser (camera vs library vs video) and the
  // video-capture overlay it can open must mount on both surfaces too, since
  // onPhoto/onAddPhoto/onAddDefectPhoto now route mobile through the chooser.

  const photoInputsEl = (
  <>
  <input
  ref={cameraInputRef}
  type="file"
  accept="image/*"
  capture="environment"
  className="hidden"
  onChange={handlePhotoUpload}
  />
  <input
  ref={libraryInputRef}
  type="file"
  accept="image/*"
  multiple
  className="hidden"
  onChange={handlePhotoUpload}
  />
  </>
  );

  const addMediaOverlaysEl = (
  <>
  {/* Plan 7 — add-media chooser: take a photo, add from library, or video.
  * Video requires a connection (no offline queue); the Video option
  * disables + hints when offline. */}
  {addMediaChooser && (
  <AddMediaChooser
  onClose={() => setAddMediaChooser(null)}
  onTakePhoto={() => {
  setAddMediaChooser(null);
  cameraInputRef.current?.click();
  }}
  onAddFromLibrary={() => {
  setAddMediaChooser(null);
  libraryInputRef.current?.click();
  }}
  // A clip is added by writing it into the results document, so with no writable document (read-only, locked, not yet
  // connected) there is nowhere to put one: the entry is not offered rather than letting a long upload end in a clip no one can see.
  onFromInspection={!dataSource.media.copyPhotos || !writeDoc ? undefined : () => {
  const t = addMediaChooser;
  const target = pendingPhotoTargetRef.current;
  pendingPhotoTargetRef.current = null;
  setAddMediaChooser(null);
  setReusePicker({ itemId: t.itemId, target });
  }}
  onPickVideo={!caps.video || !writeDoc ? undefined : () => {
  const t = addMediaChooser;
  setAddMediaChooser(null);
  setVideoCaptureTarget(t);
  }}
  />
  )}

  {reusePicker && (
  <ReusePhotoPicker
  groups={collectReusablePhotos(state.sections, state.results, activeUnitId)}
  photoUrl={(key) => dataSource.urls.photo(String(state.inspection.id), key, "thumb")}
  busy={reuseBusy}
  onClose={() => setReusePicker(null)}
  onAdd={(photos: ReusablePhoto[]) => {
  const copyPhotos = dataSource.media.copyPhotos;
  if (!copyPhotos || reuseBusy) return;
  const { itemId, target } = reusePicker;
  setReuseBusy(true);
  void (async () => {
  try {
  const copies = await copyPhotos(String(state.inspection.id), photos.map((p) => ({ key: p.key, ...(p.croppedKey ? { croppedKey: p.croppedKey } : {}), ...(p.annotatedKey ? { annotatedKey: p.annotatedKey } : {}), ...(p.mediaId ? { mediaId: p.mediaId } : {}) })));
  let added = 0;
  copies.forEach((copy, i) => {
  if (!copy) return;
  const source = photos[i];
  const entry: Record<string, unknown> = {
  ...(copy.croppedKey ? { croppedKey: copy.croppedKey } : {}),
  ...(copy.annotatedKey ? { annotatedKey: copy.annotatedKey } : {}),
  ...(copy.mediaId ? { mediaId: copy.mediaId } : {}),
  ...(source.caption ? { caption: source.caption } : {}),
  ...(source.crop !== undefined ? { crop: source.crop } : {}),
  ...(source.annotationsJson ? { annotationsJson: source.annotationsJson } : {}),
  mediaType: "photo",
  };
  if (target) findings.addPhotoToDefect(itemId, target, copy.key, entry);
  else findings.addPhotoToItem(itemId, copy.key, entry);
  added += 1;
  });
  setReusePicker(null);
  if (added > 0) notify(m.editor_route_photos_added({ count: added, s: added === 1 ? "" : "s", toDefect: target ? " to defect" : "" }), "success", { durationMs: 2000 });
  if (added < photos.length) notify(m.editor_route_photo_upload_failed(), "error", { durationMs: 8000 });
  } catch {
  notify(m.editor_route_photo_upload_failed(), "error", { durationMs: 8000 });
  } finally {
  setReuseBusy(false);
  }
  })();
  }}
  />
  )}

  {/* Plan 7 — video capture + pluggable backend upload overlay. */}
  {videoCaptureTarget && (
  <VideoCapture
  inspectionId={String(state.inspection.id)}
  provider={videoProvider}
  itemId={videoCaptureTarget.itemId}
  onClose={() => setVideoCaptureTarget(null)}
  onUploaded={(clip) => attachUploadedVideo(clip, videoCaptureTarget.itemId, {
  addVideoToItem: findings.addVideoToItem,
  notify: (message, variant, opts) => dataSource.notify(message, variant, opts),
  reload: () => dataSource.reload(),
  })}
  />
  )}
  </>
  );
  return {
    cameraInputRef, libraryInputRef, handleBurstCommit, pendingPhotoTargetRef, photoStudioOpen,
    setPhotoStudioOpen, photoStudioUrl, photoStudioKey, photoStudioIndex, photoStudioTotal,
    photoStudioItem, openPhotoStudio, coverWrites, photoInputsEl, addMediaOverlaysEl, viewer,
    setViewer, photoCropTarget, setPhotoCropTarget, recropWarn, setRecropWarn, galleryCropSource,
    setGalleryCropSource, sessionCoverCrop, setSessionCoverCrop, posterTarget, setPosterTarget,
    coverKey, videoPosterUrl, pendingPhotoUrl, itemGalleryPhotos, onOpenPhoto, onReorderPhotos,
    onBulkDetachPhotos, moveTargets, onBulkMovePhotos, onViewerAction, getItemPhotos,
    performPhotoCropSave, performPhotoAnnotationSave, setAddMediaChooser, setVideoCaptureTarget,
    openPhotoEntry,
  };
}
