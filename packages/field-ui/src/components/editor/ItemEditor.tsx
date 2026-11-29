import { useState, useMemo, useEffect, useRef } from "react";
import { Button } from "@core/shared-ui";
import { useCommentTypeahead } from "../../hooks/useCommentTypeahead";
import { flattenItemTabs, replaceFragmentBeforeCaret } from "../../shared/comment-typeahead";
import { CloneLastButton } from "./CloneLastButton";
import { ItemAttributesPanel, type ItemAttributeValue } from "./ItemAttributesPanel";
import { RatingButtonRow } from "./RatingButtonRow";
import type { CannedTabId, LibraryMatch } from "./CannedCommentTabs";
import type { StripPhoto } from "../media-studio/ItemPhotoStrip";
import { findRatingLevel } from "../../shared/rating-levels";
import { findRatingContradictions } from "../../shared/contradiction-lint";
import type { CustomDefect } from "../../shared/custom-defects";
import { ItemHeading } from "./ItemHeading";
import { FollowupPanel, hasCarriedBaseline } from "./FollowupPanel";
import { useFieldDataSource } from "../../context";
import { FormField, type TemplateItem } from "../form/FormField";
import { m } from "../../i18n";
import { useItemEditorUi } from "./item-editor-ui";
import { useNotesCommitOnLeave } from "../../hooks/useNotesCommitOnLeave";

import type { ItemEditorProps, ItemTabs } from "./item-editor-props";
import { FALLBACK_LEVELS } from "./item-editor-props";
import { ItemEditorNotes } from "./ItemEditorNotes";
import { ItemEditorPhotos } from "./ItemEditorPhotos";
import { ItemEditorCannedTabs } from "./ItemEditorCannedTabs";


/* ------------------------------------------------------------------ */
/* Component */
/* ------------------------------------------------------------------ */

export function ItemEditor({
 item,
 sectionTitle,
 result,
 ratingLevels,
 onRating,
 onNotes,
 onNotesBlur,
 onValue,
 onToggleCanned,
 onAddPhoto,
 onAddDefectPhoto,
 photoUploading,
 onAddCustomDefect,
 onToggleCustomDefect,
 defectStates,
 locationSuggestions,
 onDefectFields,
 missingFields,
 requiredDefectFields,
 categoryColor,
 defectCategories,
 onItemAttribute,
 onCloneLast,
 cloneDefaultScope,
 tagChipRow,
 onOpenSnippets, onOpenLibrary,
 onSearchLibrary,
 onSaveDefectToLibrary,
 queuedPreviews,
 attachedRepairItems,
 onAttachRepairItem,
 onDetachRepairItem,
 inspectionId,
 coverKey,
 onOpenPhoto,
 onReorderPhotos,
 onBulkDetachPhotos,
 moveTargets,
 onBulkMovePhotos,
 videoPosterUrl,
 pendingPhotoUrl,
 resultId,
 uiControl, notesFlushRef,
}: ItemEditorProps) {
 const { urls } = useFieldDataSource();
 const { activeTab, setActiveTab, defectQuery, setDefectQuery, customFormOpen, setCustomFormOpen, customTitle, setCustomTitle, customComment, setCustomComment, customCategory, setCustomCategory, customTrade, setCustomTrade, saveToLibrary, setSaveToLibrary } = useItemEditorUi(uiControl);
 const notesCommit = useNotesCommitOnLeave(item?.id, onNotesBlur, notesFlushRef);
 // Task 4 — inline comment typeahead on the notes textarea (Tier 1 item.tabs).
 const notesRef = useRef<HTMLTextAreaElement | null>(null);
 const [taOpen, setTaOpen] = useState(false);
 const [taQuery, setTaQuery] = useState("");
 const taEntries = useMemo(() => flattenItemTabs(item?.tabs as never), [item?.tabs]);
 const ta = useCommentTypeahead(taEntries, taQuery, { max: 8 });

 const insertPick = (commentText: string) => {
  const el = notesRef.current;
  const value = (result.notes as string) || "";
  const caret = el?.selectionStart ?? value.length;
  const next = replaceFragmentBeforeCaret(value, caret, commentText);
  notesCommit.track(next.value);
  onNotes(next.value);
  setTaOpen(false);
  setTaQuery("");
  requestAnimationFrame(() => {
   if (el) { el.focus(); el.setSelectionRange(next.caret, next.caret); }
  });
 };

 // Track H (IA-5 / migration step 3) — debounced whole-library search behind the Defects
 // tab search box. Defect-bucket hits sort first; imported-library rows
 // participate (that's the migration selling point — years of accumulated
 // language come along).
 const [libraryMatches, setLibraryMatches] = useState<LibraryMatch[]>([]);
 useEffect(() => {
 const q = defectQuery.trim();
 if (activeTab !== "defects" || q.length < 2 || !onSearchLibrary) {
 setLibraryMatches([]);
 return;
 }
 let cancelled = false;
 const t = setTimeout(() => {
 onSearchLibrary(q).then((rows) => {
 if (cancelled) return;
 const ranked = [...rows].sort((a, b) =>
 (a.severity === "significant" ? 0 : 1) - (b.severity === "significant" ? 0 : 1));
 setLibraryMatches(ranked.slice(0, 6));
 }).catch(() => { /* search is best-effort */ });
 }, 250);
 return () => { cancelled = true; clearTimeout(t); };
 }, [defectQuery, activeTab, onSearchLibrary]);

 if (!item) return null;

 const tabs = (item.tabs || {}) as ItemTabs;
 const hasTabs = item.type === "rich" && tabs && (
 (tabs.information && tabs.information.length > 0) ||
 (tabs.limitations && tabs.limitations.length > 0) ||
 (tabs.defects && tabs.defects.length > 0)
 );

 // Build a set of included canned IDs from the result state.
 // The result may store canned state as `result.tabs[tabName]` (array of { cannedId, included }).
 const getIncludedSet = (tabName: CannedTabId): Set<string> => {
 const included = new Set<string>();
 const templateEntries = (tabs[tabName] || []) as Array<{ id: string; default: boolean }>;
 const stateEntries = ((result.tabs as Record<string, Array<{ cannedId: string; included: boolean }>> | undefined)?.[tabName]) || [];
 const stateMap = new Map<string, boolean>();
 for (const s of stateEntries) {
 stateMap.set(s.cannedId, s.included);
 }
 for (const entry of templateEntries) {
 const stateVal = stateMap.get(entry.id);
 // If there is a state override, use it; otherwise use the template default
 const isIncluded = stateVal !== undefined ? stateVal : entry.default;
 if (isIncluded) included.add(entry.id);
 }
 return included;
 };


 const levels = ratingLevels && ratingLevels.length > 0 ? ratingLevels : FALLBACK_LEVELS;
 // Normalised lookup: legacy stored values ('DEF') resolve onto the system's
 // level ('Defect'), so highlights survive the id-scheme split (B-18).
 const activeLevel = findRatingLevel(levels, (result.rating as string) || null);

 // C-14b — included "all clear" narratives that contradict a Defect/Monitor
 // rating (e.g. the pre-checked "no visible defects" Condition line).
 const lintEntries = ([
 ...((tabs.information || []).map((e) => ({ ...e, tab: "information" as const }))),
 ...((tabs.limitations || []).map((e) => ({ ...e, tab: "limitations" as const }))),
 ]);
 const lintIncluded = new Set([
 ...getIncludedSet("information"),
 ...getIncludedSet("limitations"),
 ]);
 const contradictions = hasTabs
 ? findRatingContradictions({ level: activeLevel, entries: lintEntries, includedIds: lintIncluded })
  .map((hit) => hit as typeof hit & { tab: "information" | "limitations" })
 : [];

 // B-20 — field-authored custom defects already persisted on this item.
 const customDefects = (((result.customComments as { defects?: (CustomDefect & { photos?: Array<{ key: string }> })[] } | undefined)?.defects) ?? []);

 // FE-3 — photo count on a canned defect's STATE row (tabs.defects[].photos).
 const cannedDefectPhotoCount = (cannedId: string): number => {
 const rows = ((result.tabs as { defects?: Array<{ cannedId: string; photos?: unknown[] }> } | undefined)?.defects) ?? [];
 const row = Array.isArray(rows) ? rows.find((r) => r.cannedId === cannedId) : undefined;
 return Array.isArray(row?.photos) ? row.photos.length : 0;
 };

 // Shared per-defect photo chip (canned + custom rows). Stays tappable during an upload (the queue takes more batches); aria-busy, spinner as on the item add tile.
 const addPhotoIcon = (
 <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" /></svg>
 );
 const uploadingIcon = <svg data-testid="defect-photo-uploading" className="w-3.5 h-3.5 animate-spin text-ih-primary-text" fill="none" viewBox="0 0 24 24" aria-hidden="true"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" /></svg>;
 const defectPhotoChip = (target: { kind: "canned" | "custom"; id: string }, count: number) =>
 onAddDefectPhoto ? (
 <Button variant="ghost" size="sm" aria-busy={photoUploading ? true : undefined} aria-label={m.editor_item_add_defect_photo_aria()} icon={photoUploading ? uploadingIcon : addPhotoIcon}
 onClick={(e) => { e.preventDefault(); e.stopPropagation(); onAddDefectPhoto(target); }}
 className="mt-1.5 h-auto px-2 py-1 border border-dashed border-ih-border-strong text-ih-fg-3 hover:bg-transparent hover:border-ih-primary hover:text-ih-primary-text"
 >
 {count > 0 ? (count === 1 ? m.editor_item_defect_photo_count_one({ count }) : m.editor_item_defect_photo_count_other({ count })) : m.editor_item_add_photo()}
 </Button>
 ) : null;

 const submitCustomDefect = () => {
 const title = customTitle.trim();
 if (!title || !onAddCustomDefect) return;
 onAddCustomDefect({ title, comment: customComment.trim(), category: customCategory, trade: customTrade || null });
 // Track H (B-20 back-flow) — optionally flow the field-authored defect back into
 // the tenant library so the next inspection finds it in search. Best-effort:
 // library save failure must never block the defect itself (parent toasts).
 if (saveToLibrary && onSaveDefectToLibrary) {
 onSaveDefectToLibrary({ title, comment: customComment.trim(), category: customCategory });
 }
 setCustomTitle("");
 setCustomComment("");
 setCustomCategory("recommendation");
 setCustomTrade("");
 setSaveToLibrary(false);
 setCustomFormOpen(false);
 };

 // Visible canned tabs (only tabs with entries). A plain derivation, NOT a
 // hook: it sits after the `if (!item) return null` early return, so a useMemo
 // here would be a conditional hook (rules-of-hooks). The 3-id map is cheap.


 return (
 <div className="max-w-2xl space-y-6">
 <ItemHeading sectionTitle={sectionTitle} label={item.label} description={item.description} />

 {/* #119 — carried items only. Gated here, not inside: see hasCarriedBaseline. */}
 {hasCarriedBaseline(result) && <FollowupPanel inspectionId={inspectionId ?? ""} itemId={item.id} result={result} />}

 {/* Item attributes (equipment fields: brand, year, model, etc.) */}
 {item.attributes && item.attributes.length > 0 && (
 <ItemAttributesPanel
 itemId={item.id}
 attributes={item.attributes}
 values={(result.attributes as Record<string, ItemAttributeValue>) ?? {}}
 onChange={onItemAttribute ?? (() => {})}
 />
 )}

 {/* Clone last button */}
 {item.type === "rich" && onCloneLast && (
 <div className="flex justify-end mb-1">
 <CloneLastButton
 defaultScope={cloneDefaultScope ?? 'rating_notes'}
 onClone={onCloneLast}
 />
 </div>
 )}

 {/* Rating buttons — driven by the rating system's levels (C-14a):
 full words on ≥sm, abbreviation on narrow, always-on semantic colour. */}
 {item.type === "rich" && (
 <RatingButtonRow levels={levels} activeLevel={activeLevel} onRating={onRating} />
 )}

 {/* Module B — non-rich typed inputs (text/number/boolean/select/
 multi_select/textarea/date). photo_only is owned by the Photos strip
 below, so we skip FormField's placeholder for it. Rich is handled above. */}
 {item.type !== "rich" && item.type !== "photo_only" && (
 <div>
 <FormField
 item={{
 id: item.id,
 label: item.label,
 type: item.type as TemplateItem["type"],
 ...(item.description !== undefined ? { description: item.description } : {}),
 ...(item.options !== undefined ? { options: item.options } : {}),
 }}
 value={(result.value ?? "") as string | boolean | number}
 onChange={(val) => onValue?.(val)}
 />
 </div>
 )}

 {/* C-14b — contradiction lint: the rating says defect/monitor while an
 included canned narrative still claims "no visible defects". */}
 {contradictions.length > 0 && (
 <div className="rounded-lg border border-ih-watch/40 bg-ih-watch-bg px-3 py-2">
 <p className="text-[12px] font-bold text-ih-watch-fg">
 {contradictions.length === 1 ? m.editor_item_contradiction_one() : m.editor_item_contradiction_other({ count: contradictions.length })}
 </p>
 <ul className="mt-1 space-y-1">
 {contradictions.map((hit) => (
 <li key={hit.id} className="flex items-center justify-between gap-2 text-[12px] text-ih-watch-fg">
 <span className="truncate">{m.editor_item_contradiction_item({ title: hit.title })}</span>
 <Button
 variant="link" size="sm"
 onClick={() => onToggleCanned?.(hit.tab, hit.id, false)}
 className="shrink-0 h-auto px-0 py-0 text-[11px] text-ih-watch-fg underline decoration-ih-watch hover:text-ih-fg-1"
 >
 {m.editor_item_uncheck()}
 </Button>
 </li>
 ))}
 </ul>
 </div>
 )}

 <ItemEditorNotes
  notes={(result.notes as string) || ""}
  itemId={item.id}
  itemLabel={item.label}
  sectionTitle={sectionTitle}
  notesRef={notesRef}
  notesCommit={notesCommit}
  taEntries={taEntries}
  ta={ta}
  taQuery={taQuery}
  taOpen={taOpen}
  setTaQuery={setTaQuery}
  setTaOpen={setTaOpen}
  insertPick={insertPick}
  onNotes={onNotes}
  onNotesBlur={onNotesBlur}
  onOpenSnippets={onOpenSnippets}
  onOpenLibrary={onOpenLibrary}
  resultId={resultId}
  tagChipRow={tagChipRow}
 />


 <ItemEditorCannedTabs
  hasTabs={hasTabs ?? false}
  tabs={tabs}
  getIncludedSet={getIncludedSet}
  activeTab={activeTab}
  onChangeTab={setActiveTab}
  defectQuery={defectQuery}
  onDefectQueryChange={setDefectQuery}
  resultAttributes={result.attributes as Record<string, unknown> | undefined}
  onToggleCanned={onToggleCanned}
  defectStates={defectStates}
  locationSuggestions={locationSuggestions}
  onDefectFields={onDefectFields}
  missingFields={missingFields}
  requiredDefectFields={requiredDefectFields}
  defectPhotoChip={defectPhotoChip}
  cannedDefectPhotoCount={cannedDefectPhotoCount}
  categoryColor={categoryColor}
  libraryMatches={libraryMatches}
  customDefects={customDefects}
  onToggleCustomDefect={onToggleCustomDefect}
  onAddCustomDefect={onAddCustomDefect}
  customFormOpen={customFormOpen}
  customTitle={customTitle}
  customComment={customComment}
  customCategory={customCategory}
  customTrade={customTrade}
  customCategories={defectCategories}
  saveToLibrary={saveToLibrary}
  showSaveToLibrary={!!onSaveDefectToLibrary}
  onCustomTitleChange={setCustomTitle}
  onCustomCommentChange={setCustomComment}
  onCustomCategoryChange={setCustomCategory}
  onCustomTradeChange={setCustomTrade}
  onSaveToLibraryChange={setSaveToLibrary}
  setCustomFormOpen={setCustomFormOpen}
  onSubmitCustomDefect={submitCustomDefect}
  attachedRepairItems={attachedRepairItems}
  onAttachRepairItem={onAttachRepairItem}
  onDetachRepairItem={onDetachRepairItem}
  itemId={item.id}
 />


 <ItemEditorPhotos
  itemId={item.id}
  inspectionId={inspectionId}
  coverKey={coverKey}
  photos={(result.photos as StripPhoto[]) ?? []}
  queuedPreviews={queuedPreviews}
  photoUploading={photoUploading}
  onAddPhoto={onAddPhoto}
  onOpenPhoto={onOpenPhoto}
  onReorderPhotos={onReorderPhotos}
  onBulkDetachPhotos={onBulkDetachPhotos}
  moveTargets={moveTargets}
  onBulkMovePhotos={onBulkMovePhotos}
  videoPosterUrl={videoPosterUrl}
  pendingPhotoUrl={pendingPhotoUrl}
  photoUrl={(k) => urls.photo(inspectionId ?? "", k, "thumb")}
 />
 </div>
 );
}
