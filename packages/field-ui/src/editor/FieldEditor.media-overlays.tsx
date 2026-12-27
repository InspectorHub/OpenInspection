/*
 * The add-media overlays: source chooser, reuse picker and video capture.
 * Rendered once by useEditorMedia so their position never depends on layout.
 */
import { useState, type MutableRefObject } from "react";
import type { FieldDataSource } from "../data-source";
import { useInspectionState } from "../hooks/useInspection";
import { useFindings } from "../hooks/useFindings";
import { useEditorCapabilities } from "../hooks/useEditorCapabilities";
import { VideoCapture } from "../components/media-studio/VideoCapture";
import { attachUploadedVideo } from "../components/media-studio/attach-uploaded-video";
import { AddMediaChooser } from "../components/editor/AddMediaChooser";
import { ReusePhotoPicker, type ReusablePhoto } from "../components/editor/ReusePhotoPicker";
import { collectReusablePhotos, applyReuseCopies } from "./reuse-photos";
import { m } from "../i18n";
import type * as Y from "yjs";

export type MediaChooserTarget = { itemId: string } | null;
export type ReuseTarget = { itemId: string; target: { kind: "canned" | "custom"; id: string } | null } | null;

export function MediaOverlays({ state, findings, dataSource, notify, writeDoc, activeUnitId, caps,
  videoProvider, streamCustomerSubdomain, cameraInputRef, libraryInputRef, pendingPhotoTargetRef,
  addMediaChooser, setAddMediaChooser, videoCaptureTarget, setVideoCaptureTarget }: {
  state: ReturnType<typeof useInspectionState>;
  findings: ReturnType<typeof useFindings>;
  dataSource: FieldDataSource;
  notify: FieldDataSource["notify"];
  writeDoc: Y.Doc | null;
  activeUnitId: string | null;
  caps: ReturnType<typeof useEditorCapabilities>;
  videoProvider: ReturnType<FieldDataSource["session"]>["videoProvider"];
  streamCustomerSubdomain: ReturnType<FieldDataSource["session"]>["streamCustomerSubdomain"];
  cameraInputRef: MutableRefObject<HTMLInputElement | null>;
  libraryInputRef: MutableRefObject<HTMLInputElement | null>;
  pendingPhotoTargetRef: MutableRefObject<{ kind: "canned" | "custom"; id: string } | null>;
  addMediaChooser: MediaChooserTarget;
  setAddMediaChooser: (v: MediaChooserTarget) => void;
  videoCaptureTarget: MediaChooserTarget;
  setVideoCaptureTarget: (v: MediaChooserTarget) => void;
}) {
  const [reusePicker, setReusePicker] = useState<ReuseTarget>(null);
  const [reuseBusy, setReuseBusy] = useState(false);
  return (
    <>
      {/* Add-media chooser: take a photo, add from library, reuse, or video.
          Video requires a connection (no offline queue); the Video option
          disables + hints when offline. */}
      {addMediaChooser && (
        <AddMediaChooser
          onClose={() => setAddMediaChooser(null)}
          onTakePhoto={() => { setAddMediaChooser(null); cameraInputRef.current?.click(); }}
          onAddFromLibrary={() => { setAddMediaChooser(null); libraryInputRef.current?.click(); }}
          // A clip is added by writing it into the results document, so with no writable document
          // there is nowhere to put one: the entry is not offered rather than letting a long
          // upload end in a clip no one can see. Reuse copies through the host, same gate.
          onFromInspection={!dataSource.media.copyPhotos || !writeDoc ? undefined : () => {
            const target = pendingPhotoTargetRef.current;
            pendingPhotoTargetRef.current = null;
            setReusePicker({ itemId: addMediaChooser.itemId, target });
            setAddMediaChooser(null);
          }}
          onPickVideo={!caps.video || !writeDoc ? undefined : () => {
            setVideoCaptureTarget(addMediaChooser);
            setAddMediaChooser(null);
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
                const added = await applyReuseCopies({ copyPhotos, inspectionId: String(state.inspection.id), photos,
                  attach: (key, entry) => { if (target) findings.addPhotoToDefect(itemId, target, key, entry); else findings.addPhotoToItem(itemId, key, entry); } });
                setReusePicker(null);
                if (added > 0) notify(m.editor_route_photos_added({ count: added, s: added === 1 ? "" : "s", toDefect: target ? " to defect" : "" }), "success", { durationMs: 2000 });
                if (added < photos.length) notify(m.editor_route_photo_upload_failed(), "error", { durationMs: 8000 });
              } catch { notify(m.editor_route_photo_upload_failed(), "error", { durationMs: 8000 }); }
              finally { setReuseBusy(false); }
            })();
          }}
        />
      )}

      {/* Video capture + pluggable backend upload overlay. */}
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
}
