import { useLayer } from "@core/shared-ui";
import { m } from "../../i18n";

export interface AddMediaChooserProps {
 onClose: () => void;
 /** "Take photo" — opens the single-shot camera capture input. */
 onTakePhoto: () => void;
 /** "Add from library" — opens the multi-select library input (Task 16). */
 onAddFromLibrary: () => void;
 /** "Video" — opens video capture. Absent when the host has no video flow: the choice is left out. */
 onPickVideo?: () => void;
 /** #494 — "Burst camera" — opens the burst overlay. Absent where burst
  *  cannot run (no camera capability or no active item): the choice is
  *  left out, so the chooser is also burst's phone entry point. */
 onBurstCamera?: () => void;
 /** "From this inspection" — reuse a photo already taken here. Absent when the host cannot copy stored photos. */
 onFromInspection?: () => void;
}

export function AddMediaChooser({ onClose, onTakePhoto, onAddFromLibrary, onPickVideo, onBurstCamera, onFromInspection }: AddMediaChooserProps) {
 // Full-screen overlay: it takes Escape (and the scroll lock) so a dialog under it stays put.
 useLayer(true, { onEscape: onClose, lockScroll: true });
 const count = 2 + (onPickVideo ? 1 : 0) + (onBurstCamera ? 1 : 0) + (onFromInspection ? 1 : 0);
 return (
 <div className="fixed inset-0 z-50 flex items-end justify-center" role="dialog" aria-modal="true" aria-label={m.editor_addmedia_title()}>
  <button
   type="button"
   aria-label={m.common_close()}
   className="absolute inset-0 bg-ih-backdrop"
   onClick={onClose}
  />
  <div className="relative w-full max-w-md rounded-t-2xl bg-ih-bg-card p-4 shadow-ih-popover">
   <h2 className="mb-3 text-[15px] font-bold text-ih-fg-1">{m.editor_addmedia_title()}</h2>
   <div className={`grid gap-3 ${count === 3 ? "grid-cols-3" : "grid-cols-2"}`}>
    <button
     type="button"
     onClick={onTakePhoto}
     className="min-h-[44px] rounded-xl border border-ih-border bg-ih-bg-muted px-2 py-3 text-center text-[13px] font-bold leading-tight text-ih-fg-1 hover:border-ih-primary"
    >
     {m.editor_addmedia_take_photo()}
    </button>
    <button
     type="button"
     onClick={onAddFromLibrary}
     className="min-h-[44px] rounded-xl border border-ih-border bg-ih-bg-muted px-2 py-3 text-center text-[13px] font-bold leading-tight text-ih-fg-1 hover:border-ih-primary"
    >
     {m.editor_addmedia_add_from_library()}
    </button>
    {onFromInspection && (() => {
     const offline = typeof navigator !== "undefined" && navigator.onLine === false;
     return (
      <button
       type="button"
       disabled={offline}
       onClick={onFromInspection}
       title={offline ? m.editor_addmedia_video_offline_title() : undefined}
       className="min-h-[44px] rounded-xl border border-ih-border bg-ih-bg-muted px-2 py-3 text-center text-[13px] font-bold leading-tight text-ih-fg-1 hover:border-ih-primary disabled:opacity-40"
      >
       {m.editor_addmedia_from_inspection()}
       {offline && <span className="mt-1 block text-[10px] font-normal text-ih-fg-3">{m.editor_addmedia_requires_connection()}</span>}
      </button>
     );
    })()}
    {onBurstCamera && (
     <button
      type="button"
      onClick={onBurstCamera}
      className="min-h-[44px] rounded-xl border border-ih-border bg-ih-bg-muted px-2 py-3 text-center text-[13px] font-bold leading-tight text-ih-fg-1 hover:border-ih-primary"
     >
      {m.editor_burst_camera_aria()}
     </button>
    )}
    {onPickVideo && (() => {
     const offline = typeof navigator !== "undefined" && navigator.onLine === false;
     return (
      <button
       type="button"
       disabled={offline}
       onClick={onPickVideo}
       title={offline ? m.editor_addmedia_video_offline_title() : undefined}
       className="min-h-[44px] rounded-xl border border-ih-border bg-ih-bg-muted px-2 py-3 text-center text-[13px] font-bold leading-tight text-ih-fg-1 hover:border-ih-primary disabled:opacity-40"
      >
       {m.editor_addmedia_video()}
       {offline && <span className="mt-1 block text-[10px] font-normal text-ih-fg-3">{m.editor_addmedia_requires_connection()}</span>}
      </button>
     );
    })()}
   </div>
   <button
    type="button"
    onClick={onClose}
    className="mt-3 min-h-[44px] w-full rounded-xl text-[13px] font-bold text-ih-fg-2 hover:bg-ih-bg-muted"
   >
    {m.common_cancel()}
   </button>
  </div>
 </div>
 );
}
