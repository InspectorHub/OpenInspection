/**
 * Baked crop / annotation saves for the inspection editor's photos.
 *
 * Split out of `./usePhotoOps.ts` (file-size cap): the in-flight save guard,
 * the latest-reader ref, the cover follower, and the crop + annotation save
 * callbacks (online bake or offline enqueue). Same callbacks, same
 * dependency arrays — only the owner moved.
 */

import { useCallback, useRef, type Dispatch, type SetStateAction } from "react";
import type * as Y from "yjs";
import { resolvePhotoIndex } from "../components/media-studio/photo-studio-target";
import { resolvePhotoDisplayKey, clearAnnotationOnRecrop } from "../components/media-studio/photo-display-key";
import { useFollowCover } from "./useFollowCover";
import type { PhotoCrop } from "../components/media-studio/PhotoCropper";
import type { StoredCoverCrop } from "../components/media-studio/CoverCropper";
import type { FieldDataSource } from "../data-source";
import type { useInspectionState } from "./useInspection";
import {
  setPhotoCrop as bindingSetPhotoCrop,
  setPhotoAnnotation as bindingSetPhotoAnnotation,
  markPhotoPending as bindingMarkPhotoPending,
} from "../collab/results-binding";
import { enqueueMedia } from "../collab/media-upload-queue";
import type { PendingMediaRecord } from "../media-types";
import type { PhotoEntry } from "../shared/results-doc.types";
import { dropMediaSave, guardedSave, refuseInadmissibleImage, type OnChecked } from "./photo-save-guard";
import { m } from "../i18n";
import { onlinePhotoRejectionMessages } from "../editor/photo-rejection-messages";
import type { ItemPhoto } from "./usePhotoOps";

/** The photo-save slice of `usePhotoOps`. */
export function usePhotoSaves(args: {
  patchItemPhotos: (itemId: string, next: (photos: ItemPhoto[]) => ItemPhoto[]) => void;
  docFindingKey: (itemId: string, sectionIdOverride?: string) => string | null;
  getItemPhotos: (itemId: string, sectionId?: string) => ItemPhoto[];
  collabDoc: Y.Doc | null;
  dataSource: FieldDataSource;
  inspectionId: string;
  reportId?: string;
  setInspection: ReturnType<typeof useInspectionState>["setInspection"];
  setSessionCoverCrop: Dispatch<SetStateAction<{ key: string; crop: StoredCoverCrop } | null>>;
}) {
  const {
    patchItemPhotos,
    docFindingKey,
    getItemPhotos,
    collabDoc,
    dataSource,
    inspectionId,
    reportId,
    setInspection,
    setSessionCoverCrop,
  } = args;

  const followCover = useFollowCover(setInspection, setSessionCoverCrop);

  /* Photo writes in flight, by kind + finding + photo. A crop or annotation save that repeats
   * while the first is still being queued or uploaded is dropped: the first one already applied
   * its optimistic edit, and a second bake of the same photo would race it. Released when the
   * save settles. A ref, set synchronously, so two calls in one frame send one. */
  const mediaSavesInFlight = useRef<Set<string>>(new Set());

  // The latest reader, for a save that awaits: photos may be removed or reordered while it waits.
  const photosNow = useRef(getItemPhotos);
  photosNow.current = getItemPhotos;

  /**
   * An online crop/annotation upload that failed transiently (weak signal, a 5xx, an expired
   * sign-in) joins the same retry queue an offline save takes, pending marker and all, so the
   * edit is not silently lost. A permanent refusal is not queued and the person is told why.
   * If even queueing fails, that is said too: a derivative edit must never vanish quietly.
   */
  const queueFailedDerivative = useCallback(
    async (rec: PendingMediaRecord, res: { ok: false; error: string; permanent?: true }, mark: () => boolean, restore?: () => void) => {
      if (res.permanent === true) {
        restore?.();
        for (const message of onlinePhotoRejectionMessages([{ index: 0, ok: false, error: res.error, permanent: true }])) {
          dataSource.notify(message, "error", { durationMs: 8000 });
        }
        return;
      }
      try {
        await enqueueMedia(dataSource.media.store, rec);
        if (!mark()) {
          // Source photo removed while uploading: an unmarked record would retry forever.
          await dataSource.media.store.delete(rec.pendingId).catch(() => undefined);
          restore?.();
          dataSource.notify(m.editor_route_photo_upload_failed(), "error", { durationMs: 8000 });
        }
      } catch {
        dataSource.notify(m.editor_route_photo_upload_failed(), "error", { durationMs: 8000 });
      }
    },
    [dataSource],
  );

  /* Plan 4 (Task 8/9) — persist a baked crop for the targeted photo. When online,
   * POST multipart to the new crop endpoint; when offline, enqueue for replay
   * (Task 9). Either way, optimistically apply clearAnnotationOnRecrop locally so
   * the strip immediately reflects the new crop with any annotation cleared.
   * `onChecked` runs once the image has been checked: the caller closes its dialog only when told it may. */
  const performPhotoCropSave = useCallback(
    (target: { itemId: string; photoIndex: number; sectionId?: string; expectOriginalKey?: string | undefined }, blob: Blob, crop: PhotoCrop, onChecked?: OnChecked) => {
      const { itemId, sectionId } = target, photoIndex = resolvePhotoIndex(getItemPhotos(itemId, sectionId), { photoIndex: target.photoIndex, originalKey: target.expectOriginalKey }); // feeds meta.photoIndex only: bindingSet* addresses by key
      const cropTransform = { aspect: crop.aspect, orientation: crop.orientation, ...crop.pixels };

      // The original key, read BEFORE any mutation: the doc write and the offline enqueue address by key.
      const originalKey = getItemPhotos(itemId, sectionId)[photoIndex]?.key;
      const fk = docFindingKey(itemId, sectionId);

      // A repeat in flight, an unaddressable photo or no live document: dropped before anything, with a message.
      const saveKey = `crop|${fk ?? itemId}|${originalKey ?? photoIndex}`;
      if (dropMediaSave(dataSource, mediaSavesInFlight.current, saveKey, { fk, originalKey, doc: collabDoc, keepOpen: !!target.expectOriginalKey && !!onChecked }, onChecked)) return;
      if (!fk || !originalKey || !collabDoc) return; // narrowing only: the guard above already said why

      const rec: PendingMediaRecord = {
        pendingId: crypto.randomUUID(),
        inspectionId: String(inspectionId),
        ...(reportId ? { reportId } : {}),
        kind: "crop",
        blob,
        meta: { findingKey: fk, itemId, photoIndex, photoKey: originalKey, crop: cropTransform, ...(sectionId ? { sectionId } : {}) },
        createdAt: Date.now(),
      };

      // The image is checked first (guardedSave holds the photo meanwhile): a crop the server would refuse is neither
      // queued, sent nor shown, and the person is told. Then the optimistic local apply for instant feedback (the doc
      // drives the real UI once the bake returns / drains + we write it back).
      guardedSave(dataSource, mediaSavesInFlight.current, saveKey, async () => {
        // Refused: the dialog stays open with the person's crop, so they can adjust it or cancel.
        if (await refuseInadmissibleImage(dataSource, blob, onChecked)) return;
        // The check read the whole blob; find the photo again BY KEY. Gone (removed meanwhile): nothing is written.
        const current = photosNow.current(itemId, sectionId).find((p) => p?.key === originalKey);
        if (!current) return void dataSource.notify(m.editor_photo_save_no_photo(), "error");
        patchItemPhotos(itemId, (photos) => {
          const at = photos.findIndex((p) => p?.key === originalKey);
          return photos.map((p, i) => (i === at ? clearAnnotationOnRecrop(p, p.croppedKey ?? p.key, cropTransform) : p));
        });
        const restoreCrop = () => patchItemPhotos(itemId, (photos) => photos.map((p) => (p?.key === originalKey ? current : p)));

        // #181 PR-G — offline: persist the baked crop locally + mark the doc photo
        // pending-crop (KEEP the base key so the report still serves the original).
        // The drain (on reconnect) uploads the derivative and swaps in croppedKey.
        if (!dataSource.isOnline()) {
          await enqueueMedia(dataSource.media.store, rec);
          bindingMarkPhotoPending(collabDoc, fk, originalKey, rec.pendingId, "crop", { crop: cropTransform });
          return;
        }

        // Online: the data source's uploader bakes the crop. A save that returns no key changes
        // nothing further: no toast, no revalidate — the doc drives the UI.
        const res = await dataSource.media.uploader(String(inspectionId), collabDoc).upload(rec);
        if (res.ok) { followCover(resolvePhotoDisplayKey(current), res.key, true); bindingSetPhotoCrop(collabDoc, fk, originalKey, res.key, cropTransform, current as PhotoEntry); }
        else await queueFailedDerivative(rec, res, () => bindingMarkPhotoPending(collabDoc, fk, originalKey, rec.pendingId, "crop", { crop: cropTransform }), restoreCrop);
      });
    },
    [patchItemPhotos, followCover, inspectionId, reportId, collabDoc, docFindingKey, getItemPhotos, dataSource, queueFailedDerivative],
  );

  /* #181 — collab-aware annotation save. Returns true when it HANDLED the save (collab is ON); the caller then skips
   * its legacy fetcher path, and false otherwise. The server derives the annotated PNG; the returned annotatedKey is
   * mirrored into the doc (additive merge, annotation never clears the crop). Offline it is queued, as for a crop.
   * `onChecked` runs once the image has been checked: the caller closes its studio only when told it may. */
  const performPhotoAnnotationSave = useCallback(
    (target: { itemId: string; photoIndex: number; sectionId?: string; expectOriginalKey?: string | undefined }, blob: Blob, nodesJson: string, onChecked?: OnChecked): boolean => {
      if (!collabDoc) return false;
      const { itemId, sectionId } = target, photoIndex = resolvePhotoIndex(getItemPhotos(itemId, sectionId), { photoIndex: target.photoIndex, originalKey: target.expectOriginalKey }); // feeds meta.photoIndex only: bindingSet* addresses by key

      // The doc is keyed by the photo's ORIGINAL key; resolve from the snapshot.
      const originalKey = getItemPhotos(itemId, sectionId)[photoIndex]?.key;
      const fk = docFindingKey(itemId, sectionId);

      // A repeat of a save still in flight, or a photo that cannot be addressed, is dropped with a message (and counts as handled).
      const saveKey = `annotate|${fk ?? itemId}|${originalKey ?? photoIndex}`;
      if (dropMediaSave(dataSource, mediaSavesInFlight.current, saveKey, { fk, originalKey, doc: collabDoc, keepOpen: !!target.expectOriginalKey && !!onChecked }, onChecked)) return true;
      if (!fk || !originalKey) return true; // narrowing only: the guard above already said why
      const rec: PendingMediaRecord = {
        pendingId: crypto.randomUUID(),
        inspectionId: String(inspectionId),
        ...(reportId ? { reportId } : {}),
        kind: "annotate",
        blob,
        meta: { findingKey: fk, itemId, photoIndex, photoKey: originalKey, nodesJson, ...(sectionId ? { sectionId } : {}) },
        createdAt: Date.now(),
      };

      // The image is checked first (guardedSave holds the photo meanwhile): an annotation the server would refuse is
      // neither queued nor sent, and the person is told. The editor already tried a smaller export; see PhotoAnnotator.
      guardedSave(dataSource, mediaSavesInFlight.current, saveKey, async () => {
        // Refused: the dialog stays open with the person's strokes, so they can adjust them or cancel.
        if (await refuseInadmissibleImage(dataSource, blob, onChecked)) return;
        if (!photosNow.current(itemId, sectionId).some((p) => p?.key === originalKey)) return void dataSource.notify(m.editor_photo_save_no_photo(), "error");

        // #181 PR-G — offline: persist the baked annotation PNG locally + mark the
        // doc photo pending-annotate (KEEP base/cropped key — annotation layers on
        // top; the report serves the base until the derivative drains).
        if (!dataSource.isOnline()) {
          await enqueueMedia(dataSource.media.store, rec);
          bindingMarkPhotoPending(collabDoc, fk, originalKey, rec.pendingId, "annotate", { annotationsJson: nodesJson });
          return;
        }

        // Online: the data source's uploader bakes the annotation; no key back changes nothing
        // further. No revalidate — the doc drives the UI under collab.
        const res = await dataSource.media.uploader(String(inspectionId), collabDoc).upload(rec);
        if (res.ok) { followCover(resolvePhotoDisplayKey(photosNow.current(itemId, sectionId).find((p) => p?.key === originalKey) ?? { key: originalKey }), res.key, false); bindingSetPhotoAnnotation(collabDoc, fk, originalKey, res.key, nodesJson); }
        else await queueFailedDerivative(rec, res, () => bindingMarkPhotoPending(collabDoc, fk, originalKey, rec.pendingId, "annotate", { annotationsJson: nodesJson }));
      });
      return true;
    },
    [collabDoc, followCover, docFindingKey, getItemPhotos, inspectionId, reportId, dataSource, queueFailedDerivative],
  );

  return { performPhotoCropSave, performPhotoAnnotationSave };
}
