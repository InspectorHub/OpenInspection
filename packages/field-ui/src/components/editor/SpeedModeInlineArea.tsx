/**
 * Rating-model scheme v11.6, §3 — Speed Mode's inline pause area.
 *
 * Rating a defect or monitor level pauses the queue and expands this area
 * in place (same defect area as the ordinary editor, with a photo entry;
 * a notes area for Monitor), with three exits whose semantics stay apart:
 * [Continue] advances, [Skip] advances and re-queues once, [Ignore]
 * persistently ignores the pause for this item. The keyboard never moves
 * focus in here: the form never autofocuses, hotkeys keep rating from the
 * rating row, and the inspector Tabs or taps into a field deliberately.
 * The area follows the current rating — Defect shows the defect area,
 * Monitor the notes area — and written content survives a kind switch or
 * leaving the item (notes commit on exit, defect notes are written on Add).
 */
import { useEffect, useRef, useState } from "react";
import { Button } from "@core/shared-ui";
import { CustomDefectForm } from "./CustomDefectForm";
import type { CustomDefect, CustomDefectCategory } from "../../shared/custom-defects";
import { DEFECT_TRADE_LABELS, type DefectTrade } from "../../shared/defect-fields";
import { m } from "../../i18n";

export interface SpeedInlineDefect extends CustomDefect {
  photos?: Array<{ key: string }>;
}

export interface SpeedModeInlineAreaProps {
  itemId: string;
  kind: "defect" | "monitor";
  formOpen: boolean;
  customDefects: SpeedInlineDefect[];
  /** `drivesSummary` marks the categories the defect form badges "In summary". */
  defectCategories?: Array<{ id: string; name: string; drivesSummary?: boolean }>;
  onAddCustomDefect: (input: { title: string; comment: string; category: CustomDefectCategory; trade?: DefectTrade | null }) => void;
  onToggleCustomDefect?: (customId: string, included: boolean) => void;
  onAddDefectPhoto?: (target: { kind: "canned" | "custom"; id: string }) => void;
  onAddDefectPhotoCamera?: (target: { kind: "canned" | "custom"; id: string }) => void;
  photoUploading?: boolean;
  notes: string;
  onNotesChange: (notes: string) => void;
  onNotesCommit: (notes: string) => void;
  /** A defect comment already exists: [Ignore] hides — the prompt
   *  condition is already satisfied. */
  hasDefectComment: boolean;
  /** The leave-defect prompt: rated Defect, now rated something else, with
   *  an included defect comment that will still reach the summary. */
  leavePrompt: boolean;
  onKeepDefectComment?: () => void;
  onExcludeDefectComment?: () => void;
  onContinue: () => void;
  onSkip: () => void;
  onIgnore: () => void;
  onExpandForm: () => void;
}

const addPhotoIcon = (
  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
  </svg>
);
const uploadingIcon = <svg data-testid="defect-photo-uploading" className="w-3.5 h-3.5 animate-spin text-ih-primary-text" fill="none" viewBox="0 0 24 24" aria-hidden="true"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" /></svg>;

export function SpeedModeInlineArea({
  itemId,
  kind,
  formOpen,
  customDefects,
  defectCategories,
  onAddCustomDefect,
  onToggleCustomDefect,
  onAddDefectPhoto,
  onAddDefectPhotoCamera,
  photoUploading,
  notes,
  onNotesChange,
  onNotesCommit,
  hasDefectComment,
  leavePrompt,
  onKeepDefectComment,
  onExcludeDefectComment,
  onContinue,
  onSkip,
  onIgnore,
  onExpandForm,
}: SpeedModeInlineAreaProps) {
  // The defect form is a draft until Add: keep it across a kind switch
  // (Defect → Monitor → Defect) and only reset it for a new item.
  const [title, setTitle] = useState("");
  const [comment, setComment] = useState("");
  // User decision 2026-12-06 — this form only exists for the Defect
  // pause ("Paused for a defect note"), i.e. the Defect-prompt flow, so
  // its category defaults to Safety: only `safety` drives the report
  // summary among the seed categories, and a prompt note must clear the
  // item's pending state. The global custom-defect default stays
  // `recommendation` (makeCustomDefect); only this flow overrides it.
  const [category, setCategory] = useState<CustomDefectCategory>("safety");
  const [trade, setTrade] = useState<DefectTrade | "">("");
  useEffect(() => {
    setTitle("");
    setComment("");
    setCategory("safety");
    setTrade("");
  }, [itemId]);

  // The notes draft commits when the area closes (leaving the item keeps
  // written content) and before any exit — a draft must never be lost to
  // an unmount.
  const [notesDraft, setNotesDraft] = useState(notes);
  const notesDraftRef = useRef(notesDraft);
  notesDraftRef.current = notesDraft;
  const committedRef = useRef(notes);
  const onNotesCommitRef = useRef(onNotesCommit);
  onNotesCommitRef.current = onNotesCommit;
  useEffect(() => {
    setNotesDraft(notes);
    committedRef.current = notes;
    // Reset only for a new item; a later notes prop change is our own echo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemId]);
  const commitNotes = () => {
    if (notesDraftRef.current !== committedRef.current) {
      committedRef.current = notesDraftRef.current;
      onNotesCommitRef.current(notesDraftRef.current);
    }
  };
  useEffect(() => () => { commitNotes(); }, []);

  const submitDefect = () => {
    const t = title.trim();
    if (!t) return;
    onAddCustomDefect({ title: t, comment: comment.trim(), category, trade: trade || null });
    setTitle("");
    setComment("");
    setCategory("safety");
    setTrade("");
  };

  const exit = (fn: () => void) => () => {
    if (kind === "monitor") commitNotes();
    fn();
  };

  const defectPhotoChip = (target: { kind: "canned" | "custom"; id: string }, count: number) =>
    onAddDefectPhoto ? (
      <Button
        variant="ghost"
        size="sm"
        aria-busy={photoUploading ? true : undefined}
        aria-label={m.editor_item_add_defect_photo_aria()}
        icon={photoUploading ? uploadingIcon : addPhotoIcon}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); onAddDefectPhoto(target); }}
        className="mt-1.5 h-auto px-2 py-1 border border-dashed border-ih-border-strong text-ih-fg-3 hover:bg-transparent hover:border-ih-primary hover:text-ih-primary-text"
      >
        {count > 0 ? (count === 1 ? m.editor_item_defect_photo_count_one({ count }) : m.editor_item_defect_photo_count_other({ count })) : m.editor_item_add_photo()}
      </Button>
    ) : null;
  const defectCameraButton = (target: { kind: "canned" | "custom"; id: string }) =>
    onAddDefectPhotoCamera ? (
      <button type="button" aria-label={m.editor_defect_camera_aria()}
        onClickCapture={(e) => { e.preventDefault(); }}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); onAddDefectPhotoCamera(target); }}
        className="mt-1.5 w-11 h-11 shrink-0 rounded-full border border-ih-border-strong text-ih-fg-3 inline-flex items-center justify-center hover:border-ih-primary hover:text-ih-primary-text">
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" /><circle cx="12" cy="13" r="3.5" strokeWidth={2} /></svg>
      </button>
    ) : null;

  const showIgnore = !(kind === "defect" && hasDefectComment);

  return (
    <div data-testid="speedmode-inline-area" className="w-full max-w-2xl rounded-xl border border-ih-border-strong bg-ih-bg-card px-3 py-3 text-left">
      {formOpen ? (
        <>
          {kind === "defect" ? (
            <div>
              <p className="mb-2 text-[12px] font-bold uppercase tracking-wide text-ih-fg-3">{m.editor_speedmode_inline_defect_heading()}</p>
              {customDefects.length > 0 && (
                <ul className="mb-2 space-y-2">
                  {customDefects.map((cd) => (
                    <li key={cd.id} className="rounded-lg border border-ih-border px-2.5 py-2">
                      <label className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          checked={cd.included !== false}
                          onChange={() => onToggleCustomDefect?.(cd.id, !(cd.included !== false))}
                          className="mt-0.5 w-4 h-4 rounded border-ih-border-strong text-ih-primary focus:ring-ih-primary/30"
                        />
                        <span className="min-w-0">
                          <span className="block text-[13px] font-bold text-ih-fg-1">{cd.title}</span>
                          {cd.comment && <span className="block text-[12px] mt-0.5 leading-relaxed text-ih-fg-3">{cd.comment}</span>}
                          {cd.trade && DEFECT_TRADE_LABELS[cd.trade] && (
                            <span className="block text-[11px] mt-0.5 text-ih-fg-3">{m.editor_customdefect_trade_summary({ trade: DEFECT_TRADE_LABELS[cd.trade] })}</span>
                          )}
                        </span>
                      </label>
                      {cd.included !== false && (<span className="inline-flex items-center gap-1.5">{defectPhotoChip({ kind: "custom", id: cd.id }, Array.isArray(cd.photos) ? cd.photos.length : 0)}{defectCameraButton({ kind: "custom", id: cd.id })}</span>)}
                    </li>
                  ))}
                </ul>
              )}
              <CustomDefectForm
                title={title}
                comment={comment}
                category={category}
                trade={trade}
                categories={defectCategories}
                saveToLibrary={false}
                showSaveToLibrary={false}
                focusTitle={false}
                onTitleChange={setTitle}
                onCommentChange={setComment}
                onCategoryChange={setCategory}
                onTradeChange={setTrade}
                onSaveToLibraryChange={() => {}}
                onCancel={() => { setTitle(""); setComment(""); setCategory("safety"); setTrade(""); }}
                onSubmit={submitDefect}
              />
            </div>
          ) : (
            <div>
              <p className="mb-2 text-[12px] font-bold uppercase tracking-wide text-ih-fg-3">{m.editor_speedmode_inline_monitor_heading()}</p>
              <textarea
                data-testid="speedmode-notes"
                value={notesDraft}
                onChange={(e) => { setNotesDraft(e.target.value); onNotesChange(e.target.value); }}
                onBlur={() => commitNotes()}
                placeholder={m.editor_item_notes_placeholder()}
                aria-label={m.editor_item_notes_label()}
                className="w-full h-16 px-3 py-2 rounded-lg border border-ih-border bg-ih-bg-card text-[16px] resize-none focus:shadow-ih-focus focus:border-ih-primary outline-none"
              />
            </div>
          )}
        </>
      ) : (
        <div className="flex items-center justify-between gap-2">
          <p className="text-[13px] font-bold text-ih-fg-1">
            {kind === "defect" ? m.editor_speedmode_inline_paused_defect() : m.editor_speedmode_inline_paused_monitor()}
          </p>
          <Button variant="secondary" size="sm" onClick={onExpandForm} className="h-auto px-2 py-1 text-[12px] shrink-0">
            {kind === "defect" ? m.editor_speedmode_inline_add_defect_note() : m.editor_speedmode_inline_add_notes()}
          </Button>
        </div>
      )}

      {/* The leave-defect prompt: rated Defect, now rated something else,
          with an included defect comment that will still reach the summary.
          Leaving the item without choosing keeps the note. */}
      {leavePrompt && (
        <div data-testid="speedmode-leave-prompt" className="mt-2 rounded-lg border border-ih-watch/40 bg-ih-watch-bg px-3 py-2">
          <p className="text-[12px] font-bold text-ih-watch-fg">{m.editor_leave_defect_text()}</p>
          <div className="mt-1.5 flex gap-2">
            <Button variant="secondary" size="sm" onClick={() => onKeepDefectComment?.()} className="h-auto px-2 py-1 text-[12px]">{m.editor_leave_defect_keep()}</Button>
            <Button variant="link" size="sm" onClick={() => onExcludeDefectComment?.()} className="h-auto px-0 py-1 text-[12px] text-ih-watch-fg underline decoration-ih-watch hover:text-ih-fg-1">{m.editor_leave_defect_exclude()}</Button>
          </div>
        </div>
      )}

      {/* The three exits, semantics kept apart: [Continue] advances,
          [Skip] advances and re-queues once, [Ignore] persistently ignores
          this item's pause. [Ignore] hides once a defect comment exists. */}
      <div className="mt-2.5 flex gap-2">
        <Button variant="primary" size="sm" onClick={exit(onContinue)} className="h-auto min-h-11 px-3 py-1.5 text-[13px]">{m.common_continue()}</Button>
        <Button variant="secondary" size="sm" onClick={exit(onSkip)} className="h-auto min-h-11 px-3 py-1.5 text-[13px]">{m.editor_speedmode_skip()}</Button>
        {showIgnore && (
          <Button variant="link" size="sm" onClick={exit(onIgnore)} className="h-auto px-1 py-1.5 text-[13px] text-ih-fg-3 underline decoration-ih-border-strong hover:text-ih-fg-1">{m.editor_defect_prompt_ignore()}</Button>
        )}
      </div>
    </div>
  );
}
