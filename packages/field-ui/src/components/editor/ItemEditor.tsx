import { useState, useMemo, useEffect, useRef } from "react";
import { Button } from "@core/shared-ui";
import { useCommentTypeahead } from "../../hooks/useCommentTypeahead";
import { flattenItemTabs, replaceFragmentBeforeCaret } from "../../shared/comment-typeahead";
import { CloneLastButton } from "./CloneLastButton"; import { DefectCameraButton } from "./DefectCameraButton";
import { ItemAttributesPanel, type ItemAttributeValue } from "./ItemAttributesPanel";
import { EquipmentCheckPanel } from "./EquipmentCheckPanel";
import { NameplateIdentifyPanel } from "./NameplateIdentifyPanel";
import { RatingButtonRow } from "./RatingButtonRow";
import { LeaveDefectPrompt } from "./LeaveDefectPrompt";
import type { CannedTabId, LibraryMatch } from "./CannedCommentTabs";
import type { StripPhoto } from "../media-studio/ItemPhotoStrip";
import { findRatingLevel, resolveItemLevels, hasRatingCustom, orphanIsDefect, isMonitorLevel } from "../../shared/rating-levels";
import { createCustomLimitation, includedLimitationCount, requiresLimitation } from "../../shared/limitations";
import type { CustomCommentEntry } from "../../shared/results-doc.types";
import { LimitationsPanel } from "../editor-shared/LimitationsPanel";
import { MobileBottomDrawer } from "../MobileBottomDrawer";
import { assessItemSummary } from "../../shared/summary-check";
import { ratingIsGood, resolveCannedIncluded } from "../../shared/default-inclusion";
import { findRatingContradictions } from "../../shared/contradiction-lint";
import type { CustomDefect } from "../../shared/custom-defects";
import { ItemHeading } from "./ItemHeading";
import { FollowupPanel, hasCarriedBaseline } from "./FollowupPanel";
import { useFieldDataSource } from "../../context";
import { FormField, type TemplateItem } from "../form/FormField";
import { m } from "../../i18n";
import { useItemEditorUi } from "./item-editor-ui";
import { useNotesCommitOnLeave } from "../../hooks/useNotesCommitOnLeave";

import { FALLBACK_LEVELS, type ItemEditorProps, type ItemTabs } from "./item-editor-props";
import { ItemEditorNotes } from "./ItemEditorNotes";
import { ItemEditorPhotos } from "./ItemEditorPhotos";
import { ItemEditorCannedTabs } from "./ItemEditorCannedTabs";

/* ------------------------------------------------------------------ */
/* Component */
/* ------------------------------------------------------------------ */

export function ItemEditor({
 item,
 sectionTitle,
 sectionId, unitId,
 result,
 ratingLevels,
 onRating,
 onNotes,
 onNotesBlur,
 onValue,
 onToggleCanned,
 onAddPhoto,
 onAddPhotoChooser,
 onAddDefectPhoto, onAddDefectPhotoCamera, onReuseDefectPhoto,
 photoUploading,
 onAddCustomDefect,
 onUpdateCustomDefect,
 onToggleCustomDefect,
 onAddCustomLimitation,
 onToggleCustomLimitation,
 defectStates,
 locationSuggestions,
 onDefectFields,
 missingFields,
 requiredDefectFields,
 categoryColor,
 defectCategories,
 lastRatingSource,
 onDismissDefectPrompt,
 onClearDefectIgnore,
 onDismissMonitorPause,
 onClearMonitorIgnore,
 leaveDefectPrompt,
 onKeepDefectComment,
 onExcludeDefectComment,
 onItemAttribute,
 onAddAttributes,
 nameplateTemplateEligibility,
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
 const { activeTab, setActiveTab, defectQuery, setDefectQuery, customFormOpen, setCustomFormOpen, editingCustomDefectId, setEditingCustomDefectId, customTitle, setCustomTitle, customComment, setCustomComment, customCategory, setCustomCategory, customTrade, setCustomTrade, saveToLibrary, setSaveToLibrary } = useItemEditorUi(uiControl);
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

 // Rating-model scheme v11.6, §2 — this item's own levels: the standard
 // levels, or the item's override words mapped through the shared resolver.
 const standardLevels = ratingLevels && ratingLevels.length > 0 ? ratingLevels : FALLBACK_LEVELS;
 const levels = resolveItemLevels(standardLevels, item ?? {});
 const isCustom = hasRatingCustom(item ?? {});
 // Normalised lookup: legacy stored values ('DEF') resolve onto the system's
 // level ('Defect'), so highlights survive the id-scheme split (B-18).
 const activeLevel = findRatingLevel(levels, (result.rating as string) || null);

 // Rating-model scheme v11.6, §3/§4 — this item's summary-check
 // assessment: the Defect prompt, the Monitor ignore and the C-14b
 // priority all read this one derivation (same as the header count).
 const summaryAssessment = assessItemSummary(
  { id: item?.id ?? '', sectionId: sectionId ?? '', label: item?.label ?? '', ratingOptions: item?.ratingOptions, ratingCustom: item?.ratingCustom, tabs: (item?.tabs ?? {}) as { defects?: Array<{ id: string; category?: string; default?: boolean; defaultWhen?: "always" | "when-satisfactory" }> } },
  result,
  levels,
  defectCategories ?? [],
 );
 const isMonitorRated = isMonitorLevel(activeLevel);
 // The Defect prompt: rated defect, no defect comment at all, not ignored.
 // (A comment that exists but does not drive the summary is a [Check category]
 // row in the count list / publish checklist, not this prompt.)
 const showDefectPrompt =
  summaryAssessment.isDefectRated &&
  !summaryAssessment.hasDrivingDefect &&
  !summaryAssessment.hasAnyDefect &&
  !summaryAssessment.defectIgnored;
 // The ignored prompt leaves a marker on the card: tap to re-open it.
 const showDefectIgnoredMarker =
  summaryAssessment.isDefectRated &&
  !summaryAssessment.hasDrivingDefect &&
  !summaryAssessment.hasAnyDefect &&
  summaryAssessment.defectIgnored;

 // NI reason: Not Inspected needs a recorded limitation (included template/custom count).
 const customLimitations = ((result.customComments as { limitations?: CustomCommentEntry[] } | undefined)?.limitations ?? []);
 const limitationState = new Map((((result.tabs as { limitations?: Array<{ cannedId: string; included?: boolean }> } | undefined)?.limitations) ?? []).map((l) => [l.cannedId, l.included] as const));
 const templateLimitations = (((item?.tabs as ItemTabs | undefined)?.limitations ?? []) as Array<{ id: string; default?: boolean; defaultWhen?: "always" | "when-satisfactory" }>);
 // An explicit included state whose canned entry left the template still counts.
 const templateLimitationsIncluded = templateLimitations.filter((l) => resolveCannedIncluded(l, limitationState.get(l.id), ratingIsGood(levels, (result.rating as string) || null))).length + [...limitationState].filter(([id, included]) => included === true && !templateLimitations.some((l) => l.id === id)).length;
 const needsNiReason = requiresLimitation(activeLevel) && includedLimitationCount(templateLimitationsIncluded, customLimitations) === 0;
 const [niSheetOpen, setNiSheetOpen] = useState(false);

 // Rating-model scheme v11.6, §3 — the defect area follows the rating.
 // Rating Defect auto-expands the defects tab; a keyboard rating also
 // opens the custom-defect form (its title input auto-focuses). Rating
 // away from Defect collapses an area this rating auto-opened — a tab
 // the inspector opened by hand stays where they put it.
 const prevRatingRef = useRef<string | null>((result.rating as string) || null);
 const autoExpandedRef = useRef<{ itemId: string; tab: CannedTabId } | null>(null);
 useEffect(() => {
  const rating = (result.rating as string) || null;
  const prev = prevRatingRef.current;
  prevRatingRef.current = rating;
  if (rating === prev || !item) return;
  const level = findRatingLevel(levels, rating);
  const prevLevel = findRatingLevel(levels, prev);
  if (prevLevel?.isDefect === true && level?.isDefect !== true) {
   if (autoExpandedRef.current?.itemId === item.id && activeTab === 'defects') {
    setActiveTab(autoExpandedRef.current.tab);
   }
   autoExpandedRef.current = null;
  }
  if (level?.isDefect === true && prevLevel?.isDefect !== true) {
   if (activeTab !== 'defects') {
    autoExpandedRef.current = { itemId: item.id, tab: activeTab };
    setActiveTab('defects');
   }
   // Same prompt flow as the [Add note] button above: a keyboard rating
   // to Defect opens the form with the prompt showing, so the note
   // defaults to Safety (user decision 2026-12-06).
   if (lastRatingSource === 'keyboard') { setCustomCategory('safety'); setCustomFormOpen(true); }
  }
  // The effect answers a rating change, not a tab change: `activeTab` is
  // read, not watched.
  // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [result.rating]);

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
 const templateEntries = (tabs[tabName] || []) as Array<{ id: string; default: boolean; defaultWhen?: "always" | "when-satisfactory" }>;
 const stateEntries = ((result.tabs as Record<string, Array<{ cannedId: string; included: boolean }>> | undefined)?.[tabName]) || [];
 const stateMap = new Map<string, boolean>();
 for (const s of stateEntries) {
 stateMap.set(s.cannedId, s.included);
 }
 for (const entry of templateEntries) {
 const stateVal = stateMap.get(entry.id);
 // Explicit switch wins; untouched entries follow the shared default rule.
 const isIncluded = resolveCannedIncluded(entry, stateVal, ratingIsGood(levels, (result.rating as string) || null));
 if (isIncluded) included.add(entry.id);
 }
 return included;
 };

 // Rating-model scheme v11.6, §2 — an orphan rating that hits the §8
 // defect keywords still counts as a defect rating for the C-14b lint.
 const orphanLintLevel = (() => {
  const rating = (result.rating as string) || "";
  if (!rating || activeLevel) return undefined;
  return orphanIsDefect(rating) ? { id: rating, isDefect: true } : undefined;
 })();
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
 ? findRatingContradictions({ level: activeLevel ?? orphanLintLevel, entries: lintEntries, includedIds: lintIncluded })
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
 <span className="inline-flex items-center gap-1.5"> <Button variant="ghost" size="sm" aria-busy={photoUploading ? true : undefined} aria-label={m.editor_item_add_defect_photo_aria()} icon={photoUploading ? uploadingIcon : addPhotoIcon}
 onClick={(e) => { e.preventDefault(); e.stopPropagation(); onAddDefectPhoto(target); }}
 className="mt-1.5 h-auto min-h-11 px-2 py-1 border border-dashed border-ih-border-strong text-ih-fg-3 hover:bg-transparent hover:border-ih-primary hover:text-ih-primary-text"
 >
 {count > 0 ? (count === 1 ? m.editor_item_defect_photo_count_one({ count }) : m.editor_item_defect_photo_count_other({ count })) : m.editor_item_add_photo()}
 </Button>
 {onAddDefectPhotoCamera && <DefectCameraButton onClick={() => onAddDefectPhotoCamera(target)} />} {onReuseDefectPhoto && <button type="button" onClickCapture={(e) => { e.preventDefault(); }} onClick={(e) => { e.preventDefault(); e.stopPropagation(); onReuseDefectPhoto(target); }} className="mt-1.5 min-h-11 px-2.5 rounded-lg border border-ih-border-strong text-[12px] font-bold text-ih-fg-3 hover:border-ih-primary hover:text-ih-primary-text">{m.editor_addmedia_from_inspection()}</button>}</span>
 ) : null;

 const submitCustomDefect = () => {
 const title = customTitle.trim();
 if (!title) return;
 // #514 — the form is the edit surface for a saved custom defect: when it
 // was opened for one, the submit updates that defect (same id) instead of
 // adding a second one. The save-to-library back-flow is add-only — the
 // defect came from the field, not the library, and editing must not
 // silently write a second library row.
 if (editingCustomDefectId && onUpdateCustomDefect) {
 const edited = customDefects.find((cd) => cd.id === editingCustomDefectId);
 onUpdateCustomDefect({ id: editingCustomDefectId, title, comment: customComment.trim(), category: customCategory, trade: customTrade || null, included: edited?.included !== false });
 } else if (onAddCustomDefect) {
 onAddCustomDefect({ title, comment: customComment.trim(), category: customCategory, trade: customTrade || null });
 // Track H (B-20 back-flow) — optionally flow the field-authored defect back into
 // the tenant library so the next inspection finds it in search. Best-effort:
 // library save failure must never block the defect itself (parent toasts).
 if (saveToLibrary && onSaveDefectToLibrary) {
 onSaveDefectToLibrary({ title, comment: customComment.trim(), category: customCategory });
 }
 }
 setCustomTitle("");
 setCustomComment("");
 setCustomCategory("recommendation");
 setCustomTrade("");
 setSaveToLibrary(false);
 setEditingCustomDefectId(null);
 setCustomFormOpen(false);
 };

 // #514 — open the form pre-filled from a saved custom defect. The trade
 // falls back to '' (not picked) and the library back-flow is off: this
 // defect already exists, so nothing about it is new to the library.
 const openEditCustomDefect = (defect: CustomDefect & { photos?: Array<{ key: string }> }) => {
 setCustomTitle(defect.title);
 setCustomComment(defect.comment ?? "");
 setCustomCategory(defect.category);
 setCustomTrade(defect.trade ?? "");
 setSaveToLibrary(false);
 setEditingCustomDefectId(defect.id);
 setCustomFormOpen(true);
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

 {/* Equipment age decoding + recall check, under the attributes it reads and above the rating; renders itself off without recognised brand/model/serial fields. */}
 {item.attributes && item.attributes.length > 0 && <EquipmentCheckPanel inspectionId={inspectionId} unitId={unitId} sectionId={sectionId} itemId={item.id} itemLabel={item.label} sectionTitle={sectionTitle} attributes={item.attributes} values={(result.attributes as Record<string, ItemAttributeValue>) ?? {}} customDefects={customDefects} defectCategories={defectCategories} categoryColor={categoryColor} onItemAttribute={onItemAttribute} onAddCustomDefect={onAddCustomDefect} onUpdateCustomDefect={onUpdateCustomDefect ? (input) => onUpdateCustomDefect({ ...input, category: input.category as never }) : undefined} onToggleCustomDefect={onToggleCustomDefect} />}
 {/* Nameplate reading entry: renders only when the host provides resources.nameplateIdentify (BYO key) and the item has equipment fields and photos. */}
 {item.attributes && item.attributes.length > 0 && <NameplateIdentifyPanel inspectionId={inspectionId ?? ""} itemId={item.id} itemLabel={item.label} attributes={item.attributes} values={(result.attributes as Record<string, ItemAttributeValue>) ?? {}} photos={((result.photos as StripPhoto[]) ?? []).filter((photo) => photo.mediaType !== "video").map((photo) => ({ photoId: photo.key }))} onItemAttribute={onItemAttribute ? (id, attributeId, value) => onItemAttribute(id, attributeId, value) : undefined} onAddAttributes={onAddAttributes} templateEligibility={nameplateTemplateEligibility} />}

 {/* Clone last button */}
 {item.type === "rich" && onCloneLast && (
 <div className="flex justify-end mb-1">
 <CloneLastButton
 defaultScope={cloneDefaultScope ?? 'rating_notes'}
 onClone={onCloneLast}
 />
 </div>
 )}

 {/* Rating buttons — driven by this item's levels (C-14a):
 full words on ≥sm, abbreviation on narrow, always-on semantic colour. */}
 {item.type === "rich" && (
 <div>
 <RatingButtonRow levels={levels} activeLevel={activeLevel} onRating={onRating} />
 {/* Rating-model scheme v11.6, §7 — a custom item says so on its card. */}
 {isCustom && (
 <p data-testid="item-custom-badge" className="mt-1.5 inline-block px-2 py-0.5 rounded-full border border-ih-border-strong text-[11px] font-bold text-ih-fg-3">
 {m.editor_item_custom_badge()}
 </p>
 )}
 </div>
 )}

 {/* Rating-model scheme v11.6, §3 — the leave-defect prompt: rated
 Defect, now rated something else, with an included defect comment that
 will still reach the summary. Repeats on every Defect→non-defect
 transition; leaving the item dismisses it as "keep". */}
 {leaveDefectPrompt && (
 <LeaveDefectPrompt testId="leave-defect-prompt" onKeep={onKeepDefectComment} onExclude={onExcludeDefectComment} />
 )}

 {/* Rating-model scheme v11.6, §3 — the Defect prompt: rated defect with
 no defect comment. Inline, non-blocking, ignorable per item. When a
 C-14b contradiction also holds, only this prompt shows — but ignoring
 it does not suppress C-14b, and adding a comment re-evaluates C-14b
 immediately (both are derived from the same render state). */}
 {showDefectPrompt && (
 <div data-testid="defect-prompt" className="rounded-lg border border-ih-bad/40 bg-ih-bad-bg px-3 py-2">
 <p className="text-[12px] font-bold text-ih-bad-fg">{m.editor_defect_prompt_text()}</p>
 {contradictions.length > 0 && (
 <p className="mt-1 text-[12px] text-ih-bad-fg">
 {m.editor_defect_prompt_overlap()}
 {' '}
 {contradictions.map((hit) => (
 <Button
 key={hit.id}
 variant="link" size="sm"
 onClick={() => onToggleCanned?.(hit.tab, hit.id, false)}
 className="h-auto px-0 py-0 text-[12px] text-ih-bad-fg underline decoration-ih-bad hover:text-ih-fg-1"
 >
 {m.editor_defect_prompt_overlap_uncheck()}
 </Button>
 ))}
 </p>
 )}
 <div className="mt-1.5 flex gap-2">
 {/* User decision 2026-12-06 — a note started from this prompt defaults
     to Safety: only `safety` drives the report summary among the seed
     categories, so a prompt note must clear the item's pending state. The
     global custom-defect default stays `recommendation`
     (makeCustomDefect); only this prompt flow overrides it. */}
 <Button variant="secondary" size="sm" onClick={() => { setCustomCategory('safety'); setActiveTab('defects'); setCustomFormOpen(true); }} className="h-auto px-2 py-1 text-[12px]">{m.editor_defect_prompt_add()}</Button>
 <Button variant="link" size="sm" onClick={() => onDismissDefectPrompt?.()} className="h-auto px-0 py-1 text-[12px] text-ih-bad-fg underline decoration-ih-bad hover:text-ih-fg-1">{m.editor_defect_prompt_ignore()}</Button>
 </div>
 </div>
 )}

 {/* Rating-model scheme v11.6, §3 — an ignored Defect prompt leaves a
 marker on the card: tap to re-open it. */}
 {showDefectIgnoredMarker && (
 <div>
 <Button data-testid="defect-ignored-marker" variant="link" size="sm" onClick={() => onClearDefectIgnore?.()} className="h-auto px-0 py-0 text-[11px] text-ih-fg-3 underline decoration-ih-border-strong hover:text-ih-fg-1">
 {m.editor_defect_prompt_ignored_marker()}
 </Button>
 </div>
 )}

 {/* NI reason (phone-ni-reason, NCHILLC's fork): rated Not Inspected with
 no limitation recorded. A skipped reason stays in sight here instead of
 surfacing only at publish; tapping opens the reason sheet (standard
 one-tap reasons + free text), and the Limitations tab remains the
 template-limitation path. */}
 {needsNiReason && !niSheetOpen && (
 <div>
 <Button data-testid="ni-reason-needed" variant="secondary" size="sm" onClick={() => setNiSheetOpen(true)} className="min-h-11 w-full justify-between h-auto px-3 py-2 text-[15px] font-bold border-ih-watch/40 bg-ih-watch-bg text-ih-watch-fg">
 <span>{m.editor_ni_reason_needed()}</span>
 <span>{m.editor_ni_reason_add()}</span>
 </Button>
 </div>
 )}
 {niSheetOpen && item && (
 <MobileBottomDrawer open onClose={() => setNiSheetOpen(false)} title={m.editor_ni_reason_title({ label: item.label })} heightFraction={0.6}>
 <div className="p-4">
 <LimitationsPanel
 entries={customLimitations}
 onAdd={(title) => onAddCustomLimitation?.(createCustomLimitation(title))}
 onToggle={(id, included) => onToggleCustomLimitation?.(id, included)}
 required
 />
 </div>
 </MobileBottomDrawer>
 )}

 {/* Rating-model scheme v11.6, §3 — a Monitor rating pauses the advance;
 the card offers "don't pause on this item" (per-item, per-inspection),
 and a paused-ignore leaves a marker that re-opens the pause. */}
 {isMonitorRated && !summaryAssessment.monitorIgnored && (
 <div>
 <Button data-testid="monitor-no-pause" variant="link" size="sm" onClick={() => onDismissMonitorPause?.()} className="h-auto px-0 py-0 text-[11px] text-ih-fg-3 underline decoration-ih-border-strong hover:text-ih-fg-1">
 {m.editor_monitor_no_pause()}
 </Button>
 </div>
 )}
 {isMonitorRated && summaryAssessment.monitorIgnored && (
 <div>
 <Button data-testid="monitor-no-pause-marker" variant="link" size="sm" onClick={() => onClearMonitorIgnore?.()} className="h-auto px-0 py-0 text-[11px] text-ih-fg-3 underline decoration-ih-border-strong hover:text-ih-fg-1">
 {m.editor_monitor_no_pause_marker()}
 </Button>
 </div>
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
 included canned narrative still claims "no visible defects". Suppressed
 only while the Defect prompt is showing — never by ignoring it. */}
 {contradictions.length > 0 && !showDefectPrompt && (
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
  onEditCustomDefect={onUpdateCustomDefect ? openEditCustomDefect : undefined}
  editingCustomDefectId={editingCustomDefectId}
  setEditingCustomDefectId={setEditingCustomDefectId}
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
  onAddPhotoChooser={onAddPhotoChooser}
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
