// Notes field of ItemEditor: header, textarea with comment typeahead, AI-assist
// panel and the tag chip row. Split out of ./ItemEditor.tsx at the 400-line
// ceiling. Behavior-preserving move: no logic changed, only the module boundary.
import type { ComponentProps, RefObject } from "react";
import { CommentTypeahead } from "./CommentTypeahead";
import { NotesFieldHeader } from "./NotesFieldHeader";
import { AiAssistPanel } from "./AiAssistPanel";
import { fragmentBeforeCaret } from "../../shared/comment-typeahead";
import { shouldTriggerSlash } from "../../shared/slash-trigger";
import type { useCommentTypeahead } from "../../hooks/useCommentTypeahead";
import type { useNotesCommitOnLeave } from "../../hooks/useNotesCommitOnLeave";
import type { ItemEditorProps } from "./item-editor-props";
import { m } from "../../i18n";

export interface ItemEditorNotesProps {
  notes: string;
  itemId: string;
  itemLabel: string;
  sectionTitle: string | undefined;
  notesRef: RefObject<HTMLTextAreaElement | null>;
  notesCommit: ReturnType<typeof useNotesCommitOnLeave>;
  taEntries: ComponentProps<typeof CommentTypeahead>["entries"];
  ta: ReturnType<typeof useCommentTypeahead>;
  taQuery: string;
  taOpen: boolean;
  setTaQuery: (q: string) => void;
  setTaOpen: (open: boolean) => void;
  insertPick: (commentText: string) => void;
  onNotes: ItemEditorProps["onNotes"];
  onNotesBlur: ItemEditorProps["onNotesBlur"];
  onOpenSnippets?: ItemEditorProps["onOpenSnippets"];
  onOpenLibrary?: ItemEditorProps["onOpenLibrary"];
  resultId?: ItemEditorProps["resultId"];
  tagChipRow?: React.ReactNode;
}

export function ItemEditorNotes(props: ItemEditorNotesProps) {
  const { notes, itemId, itemLabel, sectionTitle, notesRef, notesCommit, taEntries, ta, taQuery, taOpen, setTaQuery, setTaOpen, insertPick, onNotes, onNotesBlur, onOpenSnippets, onOpenLibrary, resultId, tagChipRow } = props;
  return (
    <>
 {/* Notes field. The "Recommended comments" trigger lives in the header
     ABOVE the textarea, never floated inside it — see NotesFieldHeader. */}
 <div>
 <NotesFieldHeader
  fieldId="notes-textarea" charCount={(notes).length}
  canInsertCanned={taEntries.length > 0}
  suggestionsOpen={taOpen} onOpenLibrary={onOpenLibrary}
  onOpenSuggestions={() => { setTaQuery(""); setTaOpen(true); notesRef.current?.focus(); }}
 />
 <div className="relative">
 <textarea
  id="notes-textarea" {...notesCommit.composition}
  ref={notesRef}
  value={notes}
  onChange={(e) => {
   notesCommit.track(e.target.value);
   onNotes(e.target.value);
   const frag = fragmentBeforeCaret(e.target.value, e.target.selectionStart ?? 0);
   setTaQuery(frag);
   setTaOpen(frag.trim().length >= 2);
  }}
  onBlur={(e) => { notesCommit.settle(); onNotesBlur(e.target.value, itemId); setTaOpen(false); }}
  onKeyDown={(e) => {
   if (taOpen && ta.matches.length > 0) {
    if (e.key === "ArrowDown") { e.preventDefault(); ta.move(1); return; }
    if (e.key === "ArrowUp") { e.preventDefault(); ta.move(-1); return; }
    if (e.key === "Enter" || e.key === "Tab") {
     const pick = ta.current(); if (pick) { e.preventDefault(); insertPick(pick.comment); return; }
    }
    if (e.key === "Escape") { e.preventDefault(); setTaOpen(false); return; }
   }
   if (
    onOpenSnippets && e.key === '/' &&
    !e.nativeEvent.isComposing &&
    shouldTriggerSlash(e.currentTarget.value, e.currentTarget.selectionStart ?? 0)
   ) {
    e.preventDefault();
    onOpenSnippets();
   }
  }}
  placeholder={onOpenSnippets ? m.editor_item_notes_placeholder() : m.editor_item_notes_placeholder_no_library()}
  className="w-full h-28 px-3 py-2 rounded-lg border border-ih-border bg-ih-bg-card text-[13px] resize-none focus:shadow-ih-focus focus:border-ih-primary outline-none"
 />
 <CommentTypeahead
  entries={taEntries}
  matches={ta.matches}
  query={taQuery}
  open={taOpen}
  selectedIndex={ta.selectedIndex}
  onHoverIndex={ta.setSelectedIndex}
  onPick={insertPick}
  onClose={() => setTaOpen(false)}
 />
 </div>
 {/* #61 — sits BELOW the textarea on purpose: the model's draft and the
     inspector's own words stay visible at the same time, and the draft only
     becomes the note once the review is on file.

     Mounted only when there IS an artifact. The panel refuses on a null
     `resultId` too (that is its own invariant, and where the spec pins it);
     this outer check is about not mounting a provider-subscribed component
     with nothing to offer — `AiAssistPanel` reads the data source, which throws
     outside a provider, and several ItemEditor specs render this tree
     bare on purpose. */}
 {resultId && (
  <AiAssistPanel
   notes={notes}
   context={`${sectionTitle} — ${itemLabel}`}
   resultId={resultId}
   onAccept={(text) => { onNotes(text); notesCommit.settle(); onNotesBlur(text, itemId); }}
  />
 )}
 {tagChipRow}
 </div>
    </>
  );
}
