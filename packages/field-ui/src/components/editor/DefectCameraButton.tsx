import { m } from "../../i18n";

/** 44px circular camera button that shoots straight to one defect row,
 *  skipping the photo-source chooser. */
export function DefectCameraButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" aria-label={m.editor_defect_camera_aria()}
      onClickCapture={(e) => { e.preventDefault(); }}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); onClick(); }}
      className="mt-1.5 w-11 h-11 shrink-0 rounded-full border border-ih-border-strong text-ih-fg-3 inline-flex items-center justify-center hover:border-ih-primary hover:text-ih-primary-text">
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 001.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" /><circle cx="12" cy="13" r="3.5" strokeWidth={2} /></svg>
    </button>
  );
}
