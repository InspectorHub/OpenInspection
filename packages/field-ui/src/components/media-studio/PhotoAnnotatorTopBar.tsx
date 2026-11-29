/**
 * Top bar for the photo annotator: close, title + tool hints, set-cover,
 * undo, save.
 *
 * Split out of `./PhotoAnnotator.tsx` (file-size cap). Pure render — no
 * state of its own.
 */

import { Icon } from "@core/shared-ui";
import type { Annotation, Point } from "./annotations";
import type { ToolId } from "./AnnotationToolbar";
import { m } from "../../i18n";

export function PhotoAnnotatorTopBar({
  photoIndex,
  totalPhotos,
  arrowStart,
  measureStart,
  tool,
  isDrawingFreehand,
  onSetCover,
  photoUrl,
  isCover,
  annotations,
  undoLast,
  handleSave,
  onClose,
}: {
  photoIndex?: number;
  totalPhotos?: number;
  arrowStart: Point | null;
  measureStart: Point | null;
  tool: ToolId;
  isDrawingFreehand: boolean;
  onSetCover?: () => void;
  photoUrl: string | null;
  isCover?: boolean;
  annotations: Annotation[];
  undoLast: () => void;
  handleSave: () => void;
  onClose: () => void;
}) {
  return (
  <div
    className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 pb-1 min-h-14 pt-[env(safe-area-inset-top,0px)] flex-shrink-0"
    style={{ background: "rgba(15,23,42,0.8)", borderBottom: "1px solid rgba(255,255,255,0.08)" }}
  >
    {/* ds-allow: fixed-dark photo-studio chrome — white/10 hover on the dark toolbar stays dark in both themes */}
    <button
      onClick={onClose}
      className="w-11 h-11 rounded-md flex items-center justify-center text-white/70 hover:bg-white/10 transition-colors"
      aria-label={m.media_annotate_close_aria()}
    >
      <Icon name="x" className="w-5 h-5" />
    </button>

    <div className="flex-1 min-w-[7rem] text-center">
      <span className="text-[14px] font-bold text-white/90 whitespace-nowrap">
        {photoIndex != null && totalPhotos != null && totalPhotos > 0
          ? m.media_annotate_photo_of({ index: photoIndex, total: totalPhotos })
          : m.media_annotate_title()}
      </span>
      {/* contrast-surface: #0f172a — hint sits on the fixed-dark toolbar, not the card */}
      {arrowStart && (
        <span className="block text-[11px] text-ih-studio-amber font-medium">{m.media_annotate_arrow_hint()}</span>
      )}
      {/* contrast-surface: #0f172a — hint sits on the fixed-dark toolbar, not the card */}
      {measureStart && (
        <span className="block text-[11px] text-ih-studio-amber font-medium">{m.media_annotate_measure_hint()}</span>
      )}
      {tool === "free" && !isDrawingFreehand && (
        <span className="block text-[11px] text-white/50">{m.media_annotate_draw_hint()}</span>
      )}
    </div>

    {/* set the open photo as the report cover */}
    {/* ds-allow: fixed-dark photo-studio chrome — white/5 glass on the inactive state stays dark in both themes */}
    {onSetCover && photoUrl && (
      <button
        type="button"
        onClick={onSetCover}
        className={/* contrast-surface: #0f172a — cover button sits on the fixed-dark toolbar, not the card */ `h-8 px-3 rounded-md text-[12px] font-bold border transition-colors flex items-center gap-1.5 whitespace-nowrap ${
          isCover
            ? "text-ih-studio-amber-light bg-ih-studio-amber/15 border-ih-studio-amber/40"
            : "text-white/60 bg-white/5 border-white/10 hover:bg-white/10"
        }`}
        title={isCover ? m.media_annotate_cover_current() : m.media_annotate_cover_set_title()}
      >
        <svg className="w-3.5 h-3.5" fill={isCover ? "currentColor" : "none"} stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11.48 3.5a.562.562 0 011.04 0l2.125 5.111a.563.563 0 00.475.345l5.518.442c.499.04.701.663.321.988l-4.204 3.602a.563.563 0 00-.182.557l1.285 5.385a.562.562 0 01-.84.61l-4.725-2.885a.563.563 0 00-.586 0L6.982 20.54a.562.562 0 01-.84-.61l1.285-5.386a.562.562 0 00-.182-.557l-4.204-3.602a.563.563 0 01.321-.988l5.518-.442a.563.563 0 00.475-.345L11.48 3.5z" />
        </svg>
        {isCover ? m.media_annotate_cover_badge() : m.media_annotate_cover_set()}
      </button>
    )}

    {/* ds-allow: fixed-dark photo-studio chrome — white/5 glass on the dark toolbar stays dark in both themes */}
    <button
      onClick={undoLast}
      disabled={annotations.length === 0}
      className="h-8 px-3 rounded-md text-[12px] font-bold text-white/60 bg-white/5 border border-white/10 hover:bg-white/10 transition-colors disabled:opacity-30 disabled:cursor-not-allowed flex items-center gap-1.5"
      title={m.media_annotate_undo_title()}
    >
      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 15L3 9m0 0l6-6M3 9h12a6 6 0 010 12h-3" />
      </svg>
      {m.common_undo()}
    </button>

    <button
      onClick={handleSave}
      className="h-8 px-4 rounded-md bg-ih-primary text-ih-fg-inverse text-[12px] font-bold hover:bg-ih-primary-600 transition-colors flex items-center gap-1.5"
    >
      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
      </svg>
      {m.common_save()}
    </button>
  </div>
  );
}
