// Canned comments tabs of ItemEditor (including the custom-defect form and
// attached repair items). Split out of ./ItemEditor.tsx at the 400-line
// ceiling. Behavior-preserving move: no logic changed, only the module boundary.
import type { ComponentProps } from "react";
import { CannedCommentTabs, type CannedInfoComment, type CannedDefect, type CannedTabId } from "./CannedCommentTabs";
import { CustomDefectForm } from "./CustomDefectForm";
import { CANNED_TAB_IDS, cannedTabLabel, type ItemEditorProps, type ItemTabs } from "./item-editor-props";
import { filterCannedEntries, deriveDefectTitle } from "../../shared/custom-defects";

type TabsProps = ComponentProps<typeof CannedCommentTabs>;

export interface ItemEditorCannedTabsProps {
  hasTabs: boolean;
  tabs: ItemTabs;
  getIncludedSet: (tabName: CannedTabId) => Set<string>;
  activeTab: TabsProps["activeTab"];
  onChangeTab: TabsProps["onChangeTab"];
  defectQuery: TabsProps["defectQuery"];
  onDefectQueryChange: TabsProps["onDefectQueryChange"];
  resultAttributes: TabsProps["resultAttributes"];
  onToggleCanned: TabsProps["onToggleCanned"];
  defectStates: TabsProps["defectStates"];
  locationSuggestions: TabsProps["locationSuggestions"];
  onDefectFields: TabsProps["onDefectFields"];
  missingFields: TabsProps["missingFields"];
  requiredDefectFields: TabsProps["requiredDefectFields"];
  defectPhotoChip: TabsProps["defectPhotoChip"];
  cannedDefectPhotoCount: TabsProps["cannedDefectPhotoCount"];
  categoryColor: TabsProps["categoryColor"];
  libraryMatches: TabsProps["libraryMatches"];
  customDefects: TabsProps["customDefects"];
  onToggleCustomDefect: TabsProps["onToggleCustomDefect"];
  /** #514 — opens the form pre-filled from a saved custom defect. */
  onEditCustomDefect?: TabsProps["onEditCustomDefect"];
  editingCustomDefectId: TabsProps["editingCustomDefectId"];
  /** The setter for the id above — ItemEditor's own state, not a
   *  CannedCommentTabs prop (the tabs only read which defect is being
   *  edited); declared directly instead of via TabsProps. */
  setEditingCustomDefectId: (id: string | null) => void;
  onAddCustomDefect: TabsProps["onAddCustomDefect"];
  customFormOpen: TabsProps["customFormOpen"];
  customTitle: TabsProps["customTitle"];
  customComment: TabsProps["customComment"];
  customCategory: TabsProps["customCategory"];
  customTrade: TabsProps["customTrade"];
  customCategories: TabsProps["customCategories"];
  saveToLibrary: TabsProps["saveToLibrary"];
  showSaveToLibrary: TabsProps["showSaveToLibrary"];
  onCustomTitleChange: TabsProps["onCustomTitleChange"];
  onCustomCommentChange: TabsProps["onCustomCommentChange"];
  onCustomCategoryChange: TabsProps["onCustomCategoryChange"];
  onCustomTradeChange: TabsProps["onCustomTradeChange"];
  onSaveToLibraryChange: TabsProps["onSaveToLibraryChange"];
  setCustomFormOpen: (open: boolean) => void;
  onSubmitCustomDefect: TabsProps["onSubmitCustomDefect"];
  attachedRepairItems: TabsProps["attachedRepairItems"];
  onAttachRepairItem?: ItemEditorProps["onAttachRepairItem"];
  onDetachRepairItem?: ItemEditorProps["onDetachRepairItem"];
  itemId: string;
}

export function ItemEditorCannedTabs(props: ItemEditorCannedTabsProps) {
  const { hasTabs, tabs, getIncludedSet, activeTab, onChangeTab, defectQuery, onDefectQueryChange, resultAttributes, onToggleCanned, defectStates, locationSuggestions, onDefectFields, missingFields, requiredDefectFields, defectPhotoChip, cannedDefectPhotoCount, categoryColor, libraryMatches, customDefects, onToggleCustomDefect, onEditCustomDefect, editingCustomDefectId, setEditingCustomDefectId, onAddCustomDefect, customFormOpen, customTitle, customComment, customCategory, customTrade, customCategories, saveToLibrary, showSaveToLibrary, onCustomTitleChange, onCustomCommentChange, onCustomCategoryChange, onCustomTradeChange, onSaveToLibraryChange, setCustomFormOpen, onSubmitCustomDefect, attachedRepairItems, onAttachRepairItem, onDetachRepairItem, itemId } = props;

  // Visible canned tabs (only tabs with entries). A plain derivation, NOT a
  // hook: it sits after the `if (!item) return null` early return, so a useMemo
  // here would be a conditional hook (rules-of-hooks). The 3-id map is cheap.
  const visibleTabs = CANNED_TAB_IDS
    .filter((id) => ((tabs[id] || []) as unknown[]).length > 0)
    .map((id) => ({ id, label: cannedTabLabel(id), count: getIncludedSet(id).size || undefined }));

  const rawTabEntries = (tabs[activeTab] || []) as Array<CannedInfoComment | CannedDefect>;
  // #495 — the search box is one consistent search, not a Defects-tab
  // extra: Information and Limitations filter by the same query, with the
  // same substring match over title + comment. (The whole-library search
  // below still only runs on the Defects tab: library hits are defects.)
  const currentTabEntries =
    defectQuery.trim()
      ? filterCannedEntries(rawTabEntries, defectQuery)
      : rawTabEntries;
  const includedSet = getIncludedSet(activeTab);

  return (
    <>
 {/* Canned comments tabs */}
 {hasTabs && (
 <CannedCommentTabs
 visibleTabs={visibleTabs}
 activeTab={activeTab}
 onChangeTab={onChangeTab}
 rawTabEntries={rawTabEntries}
 currentTabEntries={currentTabEntries}
 includedSet={includedSet}
 defectQuery={defectQuery}
 onDefectQueryChange={onDefectQueryChange}
 resultAttributes={resultAttributes}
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
 onInsertFromLibrary={(match) => {
  // #495 — one-tap insert instead of seed-then-submit: the library hit
  // becomes a saved custom defect immediately, and the inspector edits it
  // afterwards with the row's Edit button (#514) if the wording needs
  // work. The category follows the hit's severity the way the seed did:
  // a significant library comment is a Safety defect, anything else a
  // Recommendation. No library back-flow: it came FROM the library.
  if (!onAddCustomDefect) return;
  onAddCustomDefect({
   title: deriveDefectTitle(match.text),
   comment: match.text,
   category: match.severity === "significant" ? "safety" : "recommendation",
   trade: null,
  });
 }}
 customDefects={customDefects}
 onToggleCustomDefect={onToggleCustomDefect}
 onEditCustomDefect={onEditCustomDefect}
 editingCustomDefectId={editingCustomDefectId}
 onAddCustomDefect={onAddCustomDefect}
 customFormOpen={customFormOpen}
 onOpenCustomForm={() => {
  // A fresh add, never an edit: a cancelled edit leaves no target behind.
  setEditingCustomDefectId(null);
  if (defectQuery.trim() && currentTabEntries.length === 0) {
   onCustomTitleChange(defectQuery.trim());
  }
  setCustomFormOpen(true);
 }}
 customTitle={customTitle}
 customComment={customComment}
 customCategory={customCategory}
 customTrade={customTrade}
 customCategories={customCategories}
 saveToLibrary={saveToLibrary}
 showSaveToLibrary={showSaveToLibrary}
 onCustomTitleChange={onCustomTitleChange}
 onCustomCommentChange={onCustomCommentChange}
 onCustomCategoryChange={onCustomCategoryChange}
 onCustomTradeChange={onCustomTradeChange}
 onSaveToLibraryChange={onSaveToLibraryChange}
 onCancelCustomForm={() => { setEditingCustomDefectId(null); setCustomFormOpen(false); }}
 onSubmitCustomDefect={onSubmitCustomDefect}
 attachedRepairItems={attachedRepairItems}
 onAttachRepairItem={onAttachRepairItem ? (snap) => onAttachRepairItem(itemId, snap) : undefined}
 onDetachRepairItem={onDetachRepairItem ? (rid) => onDetachRepairItem(itemId, rid) : undefined}
 />
 )}
 {/* Rating-model scheme v11.6, §3 — a tab-less item has no canned tabs,
     so the defects panel (and its custom-defect form) never renders. The
     Defect prompt's [Add note] — and the keyboard auto-open — must still
     open the form: render it standalone while it is open. */}
 {!hasTabs && customFormOpen && onAddCustomDefect && (
 <CustomDefectForm
  title={customTitle}
  comment={customComment}
  category={customCategory}
  trade={customTrade}
  categories={customCategories}
  saveToLibrary={saveToLibrary}
  showSaveToLibrary={showSaveToLibrary && !editingCustomDefectId}
  mode={editingCustomDefectId ? "edit" : "add"}
  onTitleChange={onCustomTitleChange}
  onCommentChange={onCustomCommentChange}
  onCategoryChange={onCustomCategoryChange}
  onTradeChange={onCustomTradeChange}
  onSaveToLibraryChange={onSaveToLibraryChange}
  onCancel={() => { setEditingCustomDefectId(null); setCustomFormOpen(false); }}
  onSubmit={onSubmitCustomDefect}
 />
 )}
    </>
  );
}
