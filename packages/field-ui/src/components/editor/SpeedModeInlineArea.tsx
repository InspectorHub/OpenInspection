/**
 * Rating-model scheme v11.6, §3 — Speed Mode's inline pause area.
 *
 * Rating a defect or monitor level pauses the queue and expands this area
 * in place (same defect area as the ordinary editor, with a photo entry;
 * a notes area for Monitor), with three exits whose semantics stay apart:
 * [Continue] advances, [Skip] advances and re-queues once, [Ignore]
 * persistently ignores the pause for this item. The mobile checklist's
 * inline rows expand this same area under the rated row and hide [Skip]:
 * there is no queue there to re-join. The keyboard never moves
 * focus in here: the form never autofocuses, hotkeys keep rating from the
 * rating row, and the inspector Tabs or taps into a field deliberately.
 * The area follows the current rating — Defect shows the defect area,
 * Monitor the notes area — and written content survives a kind switch or
 * leaving the item (notes commit on exit, defect notes are written on Add;
 * an unsubmitted defect draft is held by the host per item when it passes
 * `defectDraft`, so unmounting this area never silently drops it).
 */
import { useEffect, useRef, useState } from "react";
import { Button } from "@core/shared-ui";
import { CustomDefectForm } from "./CustomDefectForm";
import type { CustomDefect, CustomDefectCategory } from "../../shared/custom-defects";
import { DEFECT_TRADE_LABELS, type DefectTrade } from "../../shared/defect-fields";
import { m } from "../../i18n";
import { DefectCameraButton } from "./DefectCameraButton";
import { LeaveDefectPrompt } from "./LeaveDefectPrompt";

export interface SpeedInlineDefect extends CustomDefect {
  photos?: Array<{ key: string }>;
}

/** The defect form's unsubmitted draft. Held by the host (per unit,
 *  section and item) so rating another row, switching mode or switching
 *  unit — each of which unmounts this area — restores it on return
 *  instead of silently dropping typed words. */
export interface SpeedDefectDraft {
  title: string;
  comment: string;
  category: CustomDefectCategory;
  trade: DefectTrade | "";
}

export const EMPTY_DEFECT_DRAFT: SpeedDefectDraft = { title: "", comment: "", category: "safety", trade: "" };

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
  onReuseDefectPhoto?: (target: { kind: "canned" | "custom"; id: string }) => void;
  photoUploading?: boolean;
  notes: string;
  onNotesChange: (notes: string) => void;
  onNotesCommit: (notes: string) => void;
  /** Identity of the finding the notes belong to (unit:section:item).
   *  While it stays the same, a newer `onNotesCommit` is adopted (the
   *  live writer replacing the pre-sync queue after first sync); when it
   *  changes, the writer bound at open is kept, so typed notes never
   *  commit into the unit now on screen. Omitted: bound at open. */
  notesCommitScope?: string;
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
  /**
   * [Skip] re-queues the item in Speed Mode's queue. The mobile checklist's
   * inline rows have no queue to re-join — the item stays in the list,
   * rated, where the inspector left it — so that host hides the exit
   * instead of offering a button whose queue semantics would be a lie.
   * Default true (Speed Mode unchanged).
   */
  showSkip?: boolean;
  /**
   * Controlled defect draft: when the host passes it, the form's words
   * live in the host's per-item store and survive this area unmounting
   * (another row rated, a mode or unit switch). Without it the draft is
   * local state, reset per item — the pre-existing host contract.
   */
  defectDraft?: SpeedDefectDraft;
  /** The draft as typed, or null when it is submitted/cancelled and the
   *  host store entry must go (never an empty draft left behind). */
  onDefectDraftChange?: (draft: SpeedDefectDraft | null) => void;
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
  onReuseDefectPhoto,
  photoUploading,
  notes,
  onNotesChange,
  onNotesCommit,
  notesCommitScope,
  hasDefectComment,
  leavePrompt,
  onKeepDefectComment,
  onExcludeDefectComment,
  onContinue,
  onSkip,
  onIgnore,
  onExpandForm,
  showSkip = true,
  defectDraft,
  onDefectDraftChange,
}: SpeedModeInlineAreaProps) {
  // The defect form is a draft until Add: keep it across a kind switch
  // (Defect → Monitor → Defect) and only reset it for a new item.
  const [localTitle, setLocalTitle] = useState(defectDraft?.title ?? "");
  const [localComment, setLocalComment] = useState(defectDraft?.comment ?? "");
  // User decision 2026-12-06 — this form only exists for the Defect
  // pause ("Paused for a defect note"), i.e. the Defect-prompt flow, so
  // its category defaults to Safety: only `safety` drives the report
  // summary among the seed categories, and a prompt note must clear the
  // item's pending state. The global custom-defect default stays
  // `recommendation` (makeCustomDefect); only this flow overrides it.
  const [localCategory, setLocalCategory] = useState<CustomDefectCategory>(defectDraft?.category ?? "safety");
  const [localTrade, setLocalTrade] = useState<DefectTrade | "">(defectDraft?.trade ?? "");
  // The words render from local state, seeded from the host's stored
  // draft at mount. The host keeps its store in a ref so a keystroke
  // never re-renders the editor tree around this area; `defectDraft`
  // therefore stays at its mount value while typing, and the local echo
  // is what the field shows. Every change is reported up for storage,
  // so unmounting (another row, a mode or unit switch) loses nothing.
  const draft: SpeedDefectDraft = {
    title: localTitle, comment: localComment, category: localCategory, trade: localTrade,
  };
  const { title, comment, category, trade } = draft;
  const applyDraft = (next: SpeedDefectDraft) => {
    setLocalTitle(next.title);
    setLocalComment(next.comment);
    setLocalCategory(next.category);
    setLocalTrade(next.trade);
  };
  // The last draft this form reported up. A host store shared by two
  // mounted copies of this form (phone checklist + Items drawer) echoes
  // it back as the prop; that echo is not new words. A DIFFERENT draft
  // arriving as the prop was typed in the other copy and must be adopted,
  // or this copy's next keystroke overwrites it with its stale fields.
  const lastReportedDraftRef = useRef<SpeedDefectDraft | null>(defectDraft ?? null);
  const updateDraft = (patch: Partial<SpeedDefectDraft>) => {
    const next = { ...draft, ...patch };
    applyDraft(next);
    lastReportedDraftRef.current = next;
    onDefectDraftChange?.(next);
  };
  const setTitle = (v: string) => updateDraft({ title: v });
  const setComment = (v: string) => updateDraft({ comment: v });
  const setCategory = (v: CustomDefectCategory) => updateDraft({ category: v });
  const setTrade = (v: DefectTrade | "") => updateDraft({ trade: v });
  // Submitted or cancelled: clear the field AND the host entry (null),
  // never an empty draft rewritten into the store.
  const resetDraft = () => {
    applyDraft({ ...EMPTY_DEFECT_DRAFT });
    lastReportedDraftRef.current = null;
    onDefectDraftChange?.(null);
  };
  useEffect(() => {
    // A new item in the same mount: seed from its stored draft (or empty).
    applyDraft(defectDraft ?? { ...EMPTY_DEFECT_DRAFT });
    lastReportedDraftRef.current = defectDraft ?? null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemId]);
  useEffect(() => {
    if (!defectDraft || defectDraft === lastReportedDraftRef.current) return;
    if (defectDraft.title === title && defectDraft.comment === comment
      && defectDraft.category === category && defectDraft.trade === trade) return;
    lastReportedDraftRef.current = defectDraft;
    applyDraft(defectDraft);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defectDraft]);

  // The notes draft commits when the area closes (leaving the item keeps
  // written content) and before any exit — a draft must never be lost to
  // an unmount.
  const [notesDraft, setNotesDraft] = useState(notes);
  const notesDraftRef = useRef(notesDraft);
  notesDraftRef.current = notesDraft;
  const committedRef = useRef(notes);
  // Bound to the finding the pause opened on, NOT blindly the latest
  // render's: a unit switch re-renders with findings rebound to the new
  // unit before the parent effect closes the pause, and the unmount
  // cleanup below would otherwise commit this unit's typed notes into
  // that one. But within the same scope the writer must stay current:
  // a pause opened before first sync holds the queued writer, and after
  // sync that queue no longer drains — notes committed through it would
  // never reach the doc. Adopt a newer writer only while the scope
  // (unit:section:item) is unchanged, or for a new item in this mount.
  const onNotesCommitRef = useRef(onNotesCommit);
  const notesBindingRef = useRef({ itemId, scope: notesCommitScope });
  useEffect(() => {
    const bound = notesBindingRef.current;
    if (itemId !== bound.itemId) {
      notesBindingRef.current = { itemId, scope: notesCommitScope };
      onNotesCommitRef.current = onNotesCommit;
    } else if (notesCommitScope !== undefined && notesCommitScope === bound.scope) {
      onNotesCommitRef.current = onNotesCommit;
    }
  }, [itemId, notesCommitScope, onNotesCommit]);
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
    resetDraft();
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
    onAddDefectPhotoCamera ? <DefectCameraButton onClick={() => onAddDefectPhotoCamera(target)} /> : null;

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
                      {cd.included !== false && (<span className="inline-flex items-center gap-1.5">{defectPhotoChip({ kind: "custom", id: cd.id }, Array.isArray(cd.photos) ? cd.photos.length : 0)}{defectCameraButton({ kind: "custom", id: cd.id })}{onReuseDefectPhoto && <button type="button" onClickCapture={(e) => { e.preventDefault(); }} onClick={(e) => { e.preventDefault(); e.stopPropagation(); onReuseDefectPhoto({ kind: "custom", id: cd.id }); }} className="mt-1.5 min-h-11 px-2.5 rounded-lg border border-ih-border-strong text-[12px] font-bold text-ih-fg-3 hover:border-ih-primary hover:text-ih-primary-text">{m.editor_addmedia_from_inspection()}</button>}</span>)}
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
                onCancel={resetDraft}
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
        <LeaveDefectPrompt
          testId="speedmode-leave-prompt"
          className="mt-2"
          onKeep={onKeepDefectComment}
          onExclude={onExcludeDefectComment}
        />
      )}

      {/* The three exits, semantics kept apart: [Continue] advances,
          [Skip] advances and re-queues once, [Ignore] persistently ignores
          this item's pause. [Ignore] hides once a defect comment exists. */}
      <div className="mt-2.5 flex gap-2">
        <Button variant="primary" size="sm" onClick={exit(onContinue)} className="h-auto min-h-11 px-3 py-1.5 text-[13px]">{m.common_continue()}</Button>
        {showSkip && (
          <Button variant="secondary" size="sm" onClick={exit(onSkip)} className="h-auto min-h-11 px-3 py-1.5 text-[13px]">{m.editor_speedmode_skip()}</Button>
        )}
        {showIgnore && (
          <Button variant="link" size="sm" onClick={exit(onIgnore)} className="h-auto px-1 py-1.5 text-[13px] text-ih-fg-3 underline decoration-ih-border-strong hover:text-ih-fg-1">{m.editor_defect_prompt_ignore()}</Button>
        )}
      </div>
    </div>
  );
}
