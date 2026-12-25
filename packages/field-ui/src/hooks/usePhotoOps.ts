import { useState, useCallback, useMemo } from "react";
import type * as Y from "yjs";
import type { PhotoStudioItem } from "../components/media-studio/photo-studio-target";
import { resolvePhotoDisplayKey } from "../components/media-studio/photo-display-key";
import type { GalleryPhoto } from "../shared/inspection-media";
import { findingKey } from "./findings/shared";
import type { StoredCoverCrop } from "../components/media-studio/CoverCropper";
import type { useInspectionState } from "./useInspection";
import type { useFindings } from "./useFindings";
import {
  reorderPhotos as bindingReorderPhotos,
  movePhoto as bindingMovePhoto,
  removePhoto as bindingRemovePhoto,
} from "../collab/results-binding";
import { useFieldDataSource, usePhotoUrlVersion } from "../context";
import { mediaRef } from "../shared/media-ref";
import { usePendingPhotoUrls } from "./usePendingPhotoUrls";
import { usePhotoSaves } from "./usePhotoSaves";
import { usePhotoViewerActions } from "./usePhotoViewerActions";

/** A photo entry in an item's photos[] bucket (item-level). */
type ItemCrop = { aspect: string; orientation: "landscape" | "portrait"; x: number; y: number; width: number; height: number };
export type ItemPhoto = { key: string; croppedKey?: string; crop?: ItemCrop; annotatedKey?: string; annotationsJson?: string; mediaType?: "photo" | "video"; provider?: "stream" | "r2"; streamUid?: string; mediaId?: string; posterPct?: number; durationSec?: number; pendingUpload?: boolean; pendingId?: string; pendingKind?: "photo" | "crop" | "annotate" };

/**
 * The photo / media-operations cluster of the inspection editor. Behavior-
 * preserving extraction (Batch 4): all the photo overlay UI state, the dedicated
 * photoOps fetcher, the per-item photo read/map helpers, and the viewer-action /
 * crop / reorder / detach / move mutations live here. The component destructures
 * the returned members back into the same local names so every downstream
 * reference (overlays, ItemList, MediaViewer, PhotoCropper, etc.) is unchanged.
 *
 * Component-local values that the moved bodies reference but don't own —
 * `state`, `findings`, and the loader-derived `streamCustomerSubdomain` (used
 * elsewhere in the component too) — are threaded in via the single `ctx` param.
 * Module-level helpers are imported directly.
 */
export function usePhotoOps(ctx: {
  state: ReturnType<typeof useInspectionState>;
  findings: ReturnType<typeof useFindings>;
  streamCustomerSubdomain: string | null;
  // #181 — the Y.Doc is the authoritative writer of inspection_results.data (the
  // DO persists projectResults(doc) to D1). Photo ARRAY ops mutate the doc; the
  // binary R2/Stream calls (upload, crop/annotation bake, video delete) remain
  // network ops. null only in the brief pre-connect window before the doc syncs.
  collabDoc: Y.Doc | null;
  /** The named report open in the editor; absent means the primary report. */
  reportId?: string;
  // Phase U (Batch C2a) — the editor's active per-unit scope. `null` (default) =
  // the `_default` common scope, so the composite finding keys this hook builds
  // (patchItemPhotos optimistic write + docFindingKey doc write) are
  // byte-identical to before. When a unit is active, photo ops key ONLY that
  // unit's finding and never alias the ambiguous bare itemId slot.
  activeUnitId: string | null;
  // PhotoAnnotator (Photo Studio) overlay setters — owned by the component; the
  // annotate branch of onViewerAction opens that overlay. Threaded so the moved
  // body stays byte-identical (these setters are stable, so deps are unaffected).
  setPhotoStudioUrl: (v: string | null) => void;
  setPhotoStudioKey: (v: string | null) => void;
  setPhotoStudioIndex: (v: number) => void;
  setPhotoStudioTotal: (v: number) => void;
  setPhotoStudioOpen: (v: boolean) => void;
  setPhotoStudioItem?: (v: PhotoStudioItem | null) => void;
}) {
  const {
    state,
    findings,
    streamCustomerSubdomain,
    collabDoc,
    activeUnitId,
    setPhotoStudioUrl,
    setPhotoStudioKey,
    setPhotoStudioIndex,
    setPhotoStudioTotal,
    setPhotoStudioOpen,
    setPhotoStudioItem,
  } = ctx;
  const dataSource = useFieldDataSource();
  const { urls } = dataSource, photoUrlVersion = usePhotoUrlVersion();

  // Media Studio — gallery "Set as cover" opens an editor-level CoverCropper.
  const [galleryCropSource, setGalleryCropSource] = useState<{ key: string; url: string } | null>(null);
  // The cover crop saved during THIS editor session, which the cropper re-opens on in preference to the row: the
  // route skips revalidation, so the row's `coverCrop` is the one from page load and a second recrop would reopen on
  // the frame the reader already replaced.
  const [sessionCoverCrop, setSessionCoverCrop] = useState<{ key: string; crop: StoredCoverCrop } | null>(null);

  // Plan 4 (Task 8) — per-photo crop. `photoCropTarget` opens the PhotoCropper for
  // an item/defect photo (cropping ALWAYS re-derives from the ORIGINAL key).
  const [photoCropTarget, setPhotoCropTarget] = useState<{
    itemId: string; photoIndex: number; sourceUrl: string; hasAnnotation: boolean; sectionId?: string; expectOriginalKey?: string | undefined;
  } | null>(null);
  // Plan 4 — re-crop warning modal: a crop that would discard an existing
  // annotation defers behind a confirm (no native window.confirm).
  const [recropWarn, setRecropWarn] = useState<{ run: () => void } | null>(null);

  /* Task 8 — unified MediaViewer for an item's photo strip. `viewer` holds the
   * item being viewed + the open index. Photos are mapped item-result → GalleryPhoto[]
   * on demand so the viewer reflects the live (optimistic) results map. A null
   * index means "closed". A dedicated fetcher persists reorder/detach/revert
   * (per-photo POSTs, separate from the shared save-all fetcher). */
  const [viewer, setViewer] = useState<{ itemId: string; index: number | null }>({ itemId: "", index: null });


  /* Task 8 — the report cover key (DB-16): a photo whose displayKey matches this
   * rings as the cover in the strip + carries the "Set cover" toggle in the viewer. */
  const coverKey = (state.inspection.coverPhotoId as string | null) ?? null;

  /* Task 8 — read an item's stored photos[] (item-level bucket) from the live
   * results map. Item photos are `{ key; croppedKey?; crop?; annotatedKey?; annotationsJson? }`. */
  const getItemPhotos = useCallback(
    (itemId: string, sectionId?: string): ItemPhoto[] => {
      const r = findings.getResult(itemId, sectionId || state.sectionIdForItem(itemId) || undefined);
      return ((r.photos as ItemPhoto[] | undefined) ?? []);
    },
    [findings, state.sectionIdForItem],
  );

  const { pendingUrls, pendingPhotoUrl } = usePendingPhotoUrls({
    collabDoc,
    sections: state.sections,
    results: state.results,
    getItemPhotos,
    dataSource,
  });


  /* Task 8 — map an item's photos[] → GalleryPhoto[] for the unified MediaViewer.
   * displayKey (annotatedKey||key) drives the rendered image + URL; originalKey
   * keeps the un-annotated source; photoIndex addresses detach/revert; annotated
   * gates the Revert button. itemId is threaded so onAction knows the target. */
  const itemGalleryPhotos = useCallback(
    (itemId: string): GalleryPhoto[] =>
      getItemPhotos(itemId).map((p, i) => {
        // #181 PR-G — pending (offline) entry: render from the local blob URL when
        // this client owns it; otherwise (another device's upload) show a
        // placeholder. `pendingUpload` (brand-new photo) has no real key at all;
        // a pending crop/annotate keeps its base key but its NEW derivative is the
        // local blob, so prefer the local URL while pending.
        const localUrl = p.pendingId ? pendingUrls[p.pendingId] : undefined;
        if (p.pendingId) {
          const hasLocal = !!localUrl;
          // Brand-new pending photo with no base key → must use the local blob.
          // Pending crop/annotate → prefer local derivative preview, else the base.
          const baseKey = resolvePhotoDisplayKey(p);
          const url = hasLocal
            ? localUrl as string
            : baseKey
              ? urls.photo(state.inspection.id, baseKey)
              : "";
          return {
            key: baseKey || p.pendingId,
            url,
            label: "",
            itemId,
            photoIndex: i,
            annotated: !!p.annotatedKey || p.pendingKind === "annotate",
            originalKey: p.key,
            croppedKey: p.croppedKey,
            mediaType: p.mediaType,
            pending: true,
            // No local blob AND no base key to fall back on → placeholder, not a
            // broken image (another device captured this offline).
            pendingPlaceholder: !hasLocal && !baseKey,
          };
        }
        const dk = resolvePhotoDisplayKey(p);
        return {
          key: dk,
          url: urls.photo(state.inspection.id, dk),
          label: "",
          itemId,
          photoIndex: i,
          annotated: !!p.annotatedKey,
          originalKey: p.key,
          croppedKey: p.croppedKey,
          // Plan 7 — carry the media kind + provider so the viewer/strip can branch.
          mediaType: p.mediaType,
          provider: p.provider,
          streamUid: p.streamUid,
          mediaId: p.mediaId,
          posterPct: p.posterPct,
          durationSec: p.durationSec,
        };
      }),
    [getItemPhotos, state.inspection.id, pendingUrls, urls, photoUrlVersion],
  );

  /* Task 8 — open the viewer for an item at index i. */
  const onOpenPhoto = useCallback((itemId: string, index: number) => {
    setViewer({ itemId, index });
  }, []);

  /* Task 8 — optimistically apply a photos[] transform to the composite result
   * key. Phase U (Batch C2a): the composite key resolves under the ACTIVE unit
   * (`findingKey(activeUnitId, …)`). The bare-itemId mirror is written only in
   * the `_default` view (activeUnitId == null) — the legacy dual-write; under a
   * real unit the bare slot holds only one unit's entry, so mirroring would leak
   * this unit's photos into another unit that lacks a composite entry. At
   * activeUnitId == null the composite key === `_default:{sid}:{itemId}` and the
   * dual-write is preserved, so behavior is byte-identical to before. */
  const patchItemPhotos = useCallback(
    (itemId: string, next: (photos: ItemPhoto[]) => ItemPhoto[]) => {
      const sid = state.sectionIdForItem(itemId);
      // Phase U — under a real unit we can only key a properly-scoped composite.
      // If the section is unresolvable (defensive — should not happen for a real
      // template item) the bare `itemId` is a valid fallback ONLY in the common
      // scope; under a unit that shared slot would leak across units, so no-op.
      if (!sid && activeUnitId != null) return;
      const ck = sid ? findingKey(activeUnitId, sid, itemId) : itemId;
      state.setResults((prev) => {
        const bare = activeUnitId == null ? (prev[itemId] as Record<string, unknown>) : undefined;
        const existing = ((prev[ck] as Record<string, unknown>) || bare || {});
        const photos = next(((existing.photos as ItemPhoto[]) ?? []));
        const updated = { ...existing, photos };
        return activeUnitId == null
          ? { ...prev, [ck]: updated, [itemId]: updated }
          : { ...prev, [ck]: updated };
      });
      state.setDirty(true);
    },
    [state.sectionIdForItem, state.setResults, state.setDirty, activeUnitId],
  );

  /* #181 — the composite finding key the collab doc is keyed by. Phase U (Batch
   * C2a): resolve under the ACTIVE unit (`findingKey(activeUnitId, …)`), the
   * same scope patchItemPhotos writes. At activeUnitId == null this === the
   * legacy `_default:{sectionId}:{itemId}`. Returns null when the item has no
   * resolvable section (defensive — should not happen for a real template item). */
  const docFindingKey = useCallback(
    (itemId: string, sectionIdOverride?: string): string | null => {
      const sid = sectionIdOverride || state.sectionIdForItem(itemId);
      return sid ? findingKey(activeUnitId, sid, itemId) : null;
    },
    [state.sectionIdForItem, activeUnitId],
  );

  /* Task 8 — persist a reorder. CONTRACT: `order` is the ORIGINAL key order.
   * #181 — the Y.Doc is the authoritative writer of results.data: reorder the
   * doc photo array (the optimistic patch stays for instant feedback). */
  const onReorderPhotos = useCallback(
    (itemId: string, order: string[]) => {
      patchItemPhotos(itemId, (photos) => {
        const byKey = new Map(photos.map((p) => [mediaRef(p), p] as const));
        const reordered = order.map((k) => byKey.get(k)).filter((p): p is ItemPhoto => !!p);
        return reordered.length === photos.length && photos.every((p) => mediaRef(p)) ? reordered : photos;
      });
      if (collabDoc) {
        const fk = docFindingKey(itemId, state.currentSection?.id);
        if (fk) bindingReorderPhotos(collabDoc, fk, order);
      }
    },
    [patchItemPhotos, state.currentSection, collabDoc, docFindingKey],
  );

  /* Task 9 — bulk-detach photos by index. The doc is keyed by `key`, not index
   * (indices drift as elements are removed), so resolve each index→key from the
   * PRE-mutation snapshot and remove from the doc. */
  const onBulkDetachPhotos = useCallback(
    (itemId: string, selected: number[]) => {
      const sectionId = state.currentSection?.id;
      const fk = docFindingKey(itemId, sectionId);
      const snapshot = getItemPhotos(itemId);
      const indices = selected.filter((i) => snapshot[i]?.mediaType !== "video"); // clips are not bulk-detached
      const keys = indices
        .map((i) => snapshot[i]?.key)
        .filter((k): k is string => !!k);
      patchItemPhotos(itemId, (photos) => photos.filter((_, i) => !indices.includes(i)));
      if (collabDoc && fk) for (const key of keys) bindingRemovePhoto(collabDoc, fk, key);
    },
    [state.currentSection, collabDoc, docFindingKey, getItemPhotos, patchItemPhotos],
  );

  /* Task 9b — the OTHER items photos can be moved to: every item across the
   * inspection except the one currently being edited, each carrying its own
   * section id so the move resolves the right composite finding key on arrival. */
  const moveTargets = useMemo(
    () =>
      state.sections.flatMap((sec) =>
        (sec.items || []).map((it) => ({
          itemId: it.id,
          label: `${sec.title} › ${it.label || it.name || it.id}`,
          sectionId: sec.id,
        })),
      ),
    [state.sections],
  );

  /* Task 9b — bulk-move photos by index to a target item. The doc is keyed by
   * `key`, not index, so resolve index→key from the PRE-mutation snapshot and
   * move each in the doc. The source section is the current one. */
  const onBulkMovePhotos = useCallback(
    (fromItemId: string, selected: number[], to: { itemId: string; sectionId?: string }) => {
      const fromSectionId = state.currentSection?.id;
      const fromFk = docFindingKey(fromItemId, fromSectionId);
      const toFk = docFindingKey(to.itemId, to.sectionId);
      const snapshot = getItemPhotos(fromItemId);
      const indices = selected.filter((i) => snapshot[i]?.mediaType !== "video"); // clips are not bulk-moved
      const keys = indices
        .map((i) => snapshot[i]?.key)
        .filter((k): k is string => !!k);
      patchItemPhotos(fromItemId, (photos) => photos.filter((_, i) => !indices.includes(i)));
      if (collabDoc && fromFk && toFk) for (const key of keys) bindingMovePhoto(collabDoc, fromFk, toFk, key);
    },
    [state.currentSection, collabDoc, docFindingKey, getItemPhotos, patchItemPhotos],
  );

  const { videoPosterUrl, posterTarget, setPosterTarget, onViewerAction } = usePhotoViewerActions({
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
  });


  const { performPhotoCropSave, performPhotoAnnotationSave } = usePhotoSaves({
    patchItemPhotos,
    docFindingKey,
    getItemPhotos,
    collabDoc,
    dataSource,
    inspectionId: state.inspection.id,
    reportId: ctx.reportId,
    setInspection: state.setInspection,
    setSessionCoverCrop,
  });

  return {
    viewer,
    setViewer,
    pendingPhotoUrl,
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
    getItemPhotos,
    itemGalleryPhotos,
    onOpenPhoto,
    patchItemPhotos,
    onReorderPhotos,
    onBulkDetachPhotos,
    moveTargets,
    onBulkMovePhotos,
    onViewerAction,
    performPhotoCropSave,
    performPhotoAnnotationSave,
  };
}

