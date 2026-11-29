/**
 * MediaViewer actions for the inspection editor's photos.
 *
 * Split out of `./usePhotoOps.ts` (file-size cap): the Stream poster URL
 * resolver, the poster-picker target, and the per-photo viewer action router
 * (cover / annotate / crop / revert / delete, plus the video branch). Same
 * callbacks, same dependency arrays — only the owner moved.
 */

import { useState, useCallback } from "react";
import type * as Y from "yjs";
import { photoStudioTargetAt, type PhotoStudioItem } from "../components/media-studio/photo-studio-target";
import type { MediaAction } from "../components/media-studio/MediaViewer";
import { streamThumbUrl } from "../components/media-studio/PosterPicker";
import type { StripVideoRef } from "../components/media-studio/ItemPhotoStrip";
import type { GalleryPhoto } from "../shared/inspection-media";
import type { FieldDataSource } from "../data-source";
import type { useInspectionState } from "./useInspection";
import {
  removePhoto as bindingRemovePhoto,
  revertPhoto as bindingRevertPhoto,
} from "../collab/results-binding";
import { freeVideoMedia, videoEntryIdentity } from "../lib/video-media-delete";
import { removeMediaBy as bindingRemoveMediaBy } from "../shared/results-doc-media";
import { m } from "../i18n";
import type { ItemPhoto } from "./usePhotoOps";

/** The viewer-action slice of `usePhotoOps`. */
export function usePhotoViewerActions(args: {
  state: ReturnType<typeof useInspectionState>;
  dataSource: FieldDataSource;
  streamCustomerSubdomain: string | null;
  patchItemPhotos: (itemId: string, next: (photos: ItemPhoto[]) => ItemPhoto[]) => void;
  getItemPhotos: (itemId: string, sectionId?: string) => ItemPhoto[];
  docFindingKey: (itemId: string, sectionIdOverride?: string) => string | null;
  collabDoc: Y.Doc | null;
  setGalleryCropSource: (v: { key: string; url: string } | null) => void;
  setPhotoStudioUrl: (v: string | null) => void;
  setPhotoStudioKey: (v: string | null) => void;
  setPhotoStudioIndex: (v: number) => void;
  setPhotoStudioTotal: (v: number) => void;
  setPhotoStudioOpen: (v: boolean) => void;
  setPhotoStudioItem?: (v: PhotoStudioItem | null) => void;
  setPhotoCropTarget: (v: { itemId: string; photoIndex: number; sourceUrl: string; hasAnnotation: boolean; sectionId?: string; expectOriginalKey?: string | undefined } | null) => void;
}) {
  const {
    state,
    dataSource,
    streamCustomerSubdomain,
    patchItemPhotos,
    getItemPhotos,
    docFindingKey,
    collabDoc,
    setGalleryCropSource,
    setPhotoStudioUrl,
    setPhotoStudioKey,
    setPhotoStudioIndex,
    setPhotoStudioTotal,
    setPhotoStudioOpen,
    setPhotoStudioItem,
    setPhotoCropTarget,
  } = args;
  const { urls } = dataSource;

  /* Plan 7 — resolve a Stream poster thumbnail URL for a video strip thumb. */
  const videoPosterUrl = useCallback(
    ({ provider, streamUid, mediaId, posterPct }: StripVideoRef): string | null => {
      if (provider === "r2" || (!streamUid && mediaId)) {
        // The same derivation the player uses: the host's address for the clip, plus /poster. Null on a host with no such route.
        const object = mediaId ? urls.videoObject(state.inspection.id, mediaId) : null;
        return object ? `${object}/poster` : null;
      }
      if (!streamCustomerSubdomain || !streamUid) return null;
      // poster sec is unknown without duration here; the thumbnail endpoint accepts
      // a pct-derived time only when we know duration — fall back to time=0s, which
      // Stream maps to the configured thumbnailTimestampPct poster anyway.
      const sec = 0;
      void posterPct;
      return streamThumbUrl(streamCustomerSubdomain, streamUid, sec);
    },
    [streamCustomerSubdomain, urls, state.inspection.id],
  );

  /* Plan 7 — PosterPicker target (a video entry being re-postered). */
  const [posterTarget, setPosterTarget] = useState<
    { streamUid: string; durationSec: number; posterPct: number } | null
  >(null);

  /* Task 8 — route a viewer per-photo action to the right mutation. */
  const onViewerAction = useCallback(
    (action: MediaAction, photo: GalleryPhoto) => {
      const itemId = photo.itemId;
      const idx = photo.photoIndex;
      const sectionId = photo.sectionId || state.currentSection?.id;
      if (!itemId || idx == null) return;
      // Plan 7 — video branch. A video entry exposes only poster · cover · caption
      // · delete (the MediaViewer toolbar enforces this). Poster opens the picker;
      // delete removes the Stream video + detaches the entry; cover falls
      // through to the shared handlers (cover stores the poster image reference).
      if (photo.mediaType === "video") {
        if (action === "poster" && photo.streamUid) {
          setPosterTarget({
            streamUid: photo.streamUid,
            durationSec: photo.durationSec ?? 0,
            posterPct: photo.posterPct ?? 0,
          });
          return;
        }
        if (action === "delete") {
          const { videoRef, docKey, idField, isIt } = videoEntryIdentity(photo, idx);
          const removeEntry = () => {
            patchItemPhotos(itemId, (photos) => photos.filter((p, i) => !isIt(p, i)));
            const fk = collabDoc ? docFindingKey(itemId, sectionId) : null;
            if (collabDoc && fk && docKey) bindingRemovePhoto(collabDoc, fk, docKey);
            else if (collabDoc && fk && videoRef) bindingRemoveMediaBy(collabDoc, fk, idField, videoRef);
          };
          if (!videoRef) removeEntry();
          else {
            void freeVideoMedia(state.inspection.id, videoRef).then((freed) => {
              if (freed) removeEntry();
              else if (freed === false) dataSource.notify(m.editor_video_delete_failed(), "error", { durationMs: 6000 });
            });
          }
          return;
        }
        // cover falls through to the photo handler below (it addresses by
        // itemId + photoIndex, which is valid for video entries too).
      }
      if (action === "cover") {
        // Reuse the existing CoverCropper flow: crop-then-set on the displayed key.
        setGalleryCropSource({ key: photo.key, url: photo.url });
        return;
      }
      if (action === "annotate") {
        const target = photoStudioTargetAt(getItemPhotos(itemId, sectionId), idx, String(state.inspection.id), (id, key, size) => urls.photo(id, key, size), photo.originalKey);
        if (!target.url) { dataSource.notify(m.editor_photo_annotate_unavailable(), "error"); return; }
        setPhotoStudioUrl(target.url); setPhotoStudioKey(target.key);
        setPhotoStudioIndex(target.index); setPhotoStudioTotal(target.total);
        setPhotoStudioItem?.({ itemId, sectionId, originalKey: target.originalKey ?? undefined }); setPhotoStudioOpen(true);
        return;
      }
      if (action === "crop") {
        // Plan 4: crop ALWAYS re-derives from the ORIGINAL photo (never the
        // cropped/annotated derivative). Open the PhotoCropper; the bake POSTs to
        // the new crop endpoint (or enqueues offline — Task 9). A re-crop that
        // would discard an existing annotation warns first.
        const originalKey = photo.originalKey || photo.key;
        setPhotoCropTarget({
          itemId,
          photoIndex: idx,
          sourceUrl: urls.photo(state.inspection.id, originalKey, "original"),
          hasAnnotation: !!photo.annotated,
          sectionId,
          expectOriginalKey: photo.originalKey || undefined,
        });
        return;
      }
      if (action === "revert") {
        patchItemPhotos(itemId, (photos) => photos.map((p, i) => (i === idx ? { key: p.key } : p)));
        if (collabDoc) {
          const fk = docFindingKey(itemId, sectionId);
          const docKey = photo.originalKey || photo.key;
          if (fk && docKey) bindingRevertPhoto(collabDoc, fk, docKey);
        }
        return;
      }
      if (action === "delete") {
        // Confirmed later, the strip may have changed: address the photo by key like the doc; gone = no-op.
        const docKey = photo.originalKey || photo.key, fk = collabDoc ? docFindingKey(itemId, sectionId) : null;
        patchItemPhotos(itemId, (photos) => { const at = photos.findIndex((p) => p.key === docKey); return at < 0 ? photos : photos.filter((_, i) => i !== at); });
        if (collabDoc && fk && docKey) bindingRemovePhoto(collabDoc, fk, docKey);
        return;
      }
    },
    [patchItemPhotos, getItemPhotos, state.inspection.id, state.currentSection, collabDoc, docFindingKey, dataSource, urls],
  );

  return { videoPosterUrl, posterTarget, setPosterTarget, onViewerAction };
}
