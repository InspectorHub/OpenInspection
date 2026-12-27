import { Fragment } from "react";
import { TabStrip, Button } from "@core/shared-ui";
import { CannedCommentRow } from "../editor-shared/CannedCommentRow";
import { DefectFieldsRow, type DefectFieldsValue } from "./DefectFieldsRow";
import { RepairItemsPanel } from "./RepairItemsPanel";
import { CustomDefectForm } from "./CustomDefectForm";
import type { AttachedRepairItem } from "../../hooks/useFindings";
import { renderTemplate } from "../../shared/mustache";
import { stripHtml } from "../../shared/strip-html";
import {
  DEFECT_TRADE_LABELS,
  DEFECT_DEADLINE_LABELS,
  DEFECT_TIMEFRAME_LABELS,
} from "../../shared/defect-fields";
import type { CustomDefect, CustomDefectCategory } from "../../shared/custom-defects";
import type { DefectTrade } from "../../shared/defect-fields";
import { m } from "../../i18n";

/* ------------------------------------------------------------------ */
/* Canned comment types */
/* ------------------------------------------------------------------ */

export interface CannedInfoComment {
  id: string;
  title: string;
  comment: string;
  default: boolean; defaultWhen?: 'always' | 'when-satisfactory';
}

export interface CannedDefect {
  id: string;
  title: string;
  category: string;
  location: string;
  comment: string;
  photos: string[];
  default: boolean; defaultWhen?: 'always' | 'when-satisfactory';
}

/** Track H — a tenant-library search hit (shape mirrors CommentEntry in
 *  useCannedComments; kept structural so this component stays hook-free). */
export interface LibraryMatch {
  id?: string;
  text: string;
  severity: string;
  category?: string | null;
  section?: string | null;
}

export type CannedTabId = "information" | "limitations" | "defects";

export interface CannedCommentTabsProps {
  visibleTabs: Array<{ id: CannedTabId; label: string; count?: number }>;
  activeTab: CannedTabId;
  onChangeTab: (id: CannedTabId) => void;

  /** All raw entries for the active tab (pre-search-filter). */
  rawTabEntries: Array<CannedInfoComment | CannedDefect>;
  /** Entries for the active tab after the Defects-tab search filter. */
  currentTabEntries: Array<CannedInfoComment | CannedDefect>;
  /** Included canned IDs for the active tab. */
  includedSet: Set<string>;

  defectQuery: string;
  onDefectQueryChange: (value: string) => void;

  /** result.attributes — Mustache vars for canned-comment prose. */
  resultAttributes: Record<string, unknown> | undefined;

  onToggleCanned?: (tabName: string, cannedId: string, included: boolean) => void;
  defectStates?: Map<string, DefectFieldsValue>;
  locationSuggestions?: string[];
  onDefectFields?: (cannedId: string, patch: Partial<DefectFieldsValue>) => void;
  missingFields?: Map<string, { location: boolean; trade: boolean }>;
  requiredDefectFields?: { location: boolean; trade: boolean };

  /** Renders the per-defect "add photo" chip (closes over onAddDefectPhoto/photoUploading). */
  defectPhotoChip: (target: { kind: "canned" | "custom"; id: string }, count: number) => React.ReactNode;
  /** Photo count on a canned defect's STATE row. */
  cannedDefectPhotoCount: (cannedId: string) => number;

  /** Authoring unification Plan-4 module K — one tenant-wide lookup (keyed by
   *  BOTH defect_categories.name and .id) resolving a defect's `category` to
   *  its configured color. Forwarded to every CannedCommentRow's chip so the
   *  configured color renders in the editor, not just the report. */
  categoryColor?: Map<string, string>;

  /** Track H (IA-5 / migration step 3) — whole-library hits under the same search box. */
  libraryMatches: LibraryMatch[];
  /** #495 — inserts a tapped library hit as a saved custom defect at once
   *  (one-tap insert, edit-after-insert via the row's Edit button) instead
   *  of seeding the add form. */
  onInsertFromLibrary: (match: LibraryMatch) => void;

  /** Field-authored custom defects already persisted on this item. */
  customDefects: Array<CustomDefect & { photos?: Array<{ key: string }> }>;
  onToggleCustomDefect?: (customId: string, included: boolean) => void;
  /** #514 — opens the form pre-filled from a saved custom defect. When
   *  unset the rows show no Edit button (the write path is not wired). */
  onEditCustomDefect?: (defect: CustomDefect & { photos?: Array<{ key: string }> }) => void;
  /** #514 — the saved custom defect the open form is editing, or null for a
   *  new one. Drives the form's submit label and hides the library checkbox. */
  editingCustomDefectId?: string | null;

  /** B-20 — add a field-authored custom defect. When unset the form is hidden. */
  onAddCustomDefect?: (input: { title: string; comment: string; category: CustomDefectCategory; trade?: DefectTrade | null; location?: string; sourceCannedId?: string; sourceCustomId?: string }) => void;
  customFormOpen: boolean;
  /** Opens the custom-defect form (seeds title from query when no matches). */
  onOpenCustomForm: () => void;
  /** CustomDefectForm controlled props (state owned by ItemEditor). */
  customTitle: string;
  customComment: string;
  customCategory: CustomDefectCategory;
  /** IA-85 — the picked trade; `''` when the inspector picked none. */
  customTrade: DefectTrade | "";
  /** IA-59 — tenant defect categories offered in the custom-defect dropdown.
   *  `drivesSummary` marks the categories the picker badges "In summary". */
  customCategories?: Array<{ id: string; name: string; drivesSummary?: boolean }>;
  saveToLibrary: boolean;
  showSaveToLibrary: boolean;
  onCustomTitleChange: (value: string) => void;
  onCustomCommentChange: (value: string) => void;
  onCustomCategoryChange: (value: CustomDefectCategory) => void;
  onCustomTradeChange: (value: DefectTrade | "") => void;
  onSaveToLibraryChange: (value: boolean) => void;
  onCancelCustomForm: () => void;
  onSubmitCustomDefect: () => void;

  /** Task 6 — attach repair items (snapshot estimate + contractor) to this finding. */
  attachedRepairItems?: AttachedRepairItem[];
  onAttachRepairItem?: (snap: AttachedRepairItem) => void;
  onDetachRepairItem?: (recommendationId: string) => void;
}

export function CannedCommentTabs({
  visibleTabs,
  activeTab,
  onChangeTab,
  rawTabEntries,
  currentTabEntries,
  includedSet,
  defectQuery,
  onDefectQueryChange,
  resultAttributes,
  onToggleCanned,
  defectStates,
  locationSuggestions,
  onDefectFields,
  missingFields,
  requiredDefectFields,
  defectPhotoChip,
  cannedDefectPhotoCount,
  categoryColor,
  libraryMatches,
  onInsertFromLibrary,
  customDefects,
  onToggleCustomDefect,
  onEditCustomDefect,
  editingCustomDefectId,
  onAddCustomDefect,
  customFormOpen,
  onOpenCustomForm,
  customTitle,
  customComment,
  customCategory,
  customTrade,
  customCategories,
  saveToLibrary,
  showSaveToLibrary,
  onCustomTitleChange,
  onCustomCommentChange,
  onCustomCategoryChange,
  onCustomTradeChange,
  onSaveToLibraryChange,
  onCancelCustomForm,
  onSubmitCustomDefect,
  attachedRepairItems,
  onAttachRepairItem,
  onDetachRepairItem,
}: CannedCommentTabsProps) {
  // #486 — cut the per-defect capture tax: when a defect is toggled ON
  // with no location stored, prefill it from another included defect on
  // this item (same roof, same attic — the location is usually shared).
  // The inspector can still edit it; the prefill only saves the typing.
  const toggleEntry = (entryId: string, next: boolean) => {
    onToggleCanned?.(activeTab, entryId, next);
    if (activeTab !== 'defects' || !next) return;
    if (defectStates?.get(entryId)?.location?.trim()) return;
    for (const [id, v] of defectStates?.entries() ?? []) {
      if (id === entryId || !includedSet.has(id)) continue;
      if (v.location?.trim()) {
        onDefectFields?.(entryId, { location: v.location });
        return;
      }
    }
  };

  // A Copy of a defect renders directly under its source row, not at the
  // bottom of the tab: an off-screen copy read as "the red line won't
  // clear" because the original still looked unfinished. The copy is a
  // plain custom defect carrying a source marker; when the source row is
  // filtered out by search the copy falls back to the bottom list so it
  // never disappears.
  const copiesOf = (key: "sourceCannedId" | "sourceCustomId", id: string) =>
    customDefects.filter((cd) => cd[key] === id);
  const visibleCannedIds = new Set(currentTabEntries.map((e) => e.id));
  const bottomCustomDefects = customDefects.filter((cd) =>
    !(cd.sourceCannedId && visibleCannedIds.has(cd.sourceCannedId)) &&
    !(cd.sourceCustomId && customDefects.some((o) => o.id === cd.sourceCustomId && !(o.sourceCannedId && visibleCannedIds.has(o.sourceCannedId)))));

  const scrollToCopy = (sourceId: string) => {
    // The copy lands after the doc round-trip; poll briefly for its row.
    let tries = 0;
    const tick = () => {
      const rows = document.querySelectorAll(`[data-defect-copy-of="${CSS.escape(sourceId)}"]`);
      const last = rows[rows.length - 1];
      if (last) { last.scrollIntoView({ block: "nearest", behavior: "smooth" }); return; }
      if (++tries < 20) setTimeout(tick, 100);
    };
    setTimeout(tick, 50);
  };
  const copyButton = (onCopy: () => void, sourceId: string) => onAddCustomDefect ? (
    <button
      type="button"
      aria-label={m.editor_defect_copy_aria()}
      onClickCapture={(e) => { e.preventDefault(); }}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); onCopy(); scrollToCopy(sourceId); }}
      className="mt-1.5 min-h-11 px-2.5 rounded-lg border border-ih-border-strong text-[12px] font-bold text-ih-fg-3 hover:border-ih-primary hover:text-ih-primary-text"
    >
      {m.editor_defect_copy()}
    </button>
  ) : null;
  const copyCustom = (cd: CustomDefect & { photos?: Array<{ key: string }> }) => {
    onAddCustomDefect?.({
      title: cd.title, comment: cd.comment ?? "", category: cd.category,
      trade: cd.trade ?? null, ...(cd.location ? { location: cd.location } : {}),
      sourceCustomId: cd.id,
    });
  };
  const renderCustomDefect = (cd: CustomDefect & { photos?: Array<{ key: string }> }): React.ReactNode => (
    <div key={cd.id} data-defect-copy-of={cd.sourceCannedId ?? cd.sourceCustomId ?? undefined}>

      <CannedCommentRow
        key={cd.id}
        as="label"
        selected={cd.included !== false}
        title={cd.title}
        category={cd.category}
        categoryColor={categoryColor?.get(cd.category)}
        extraBadge={
          <span className="ml-1.5 text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-full bg-ih-primary-tint text-ih-primary-text">
            {m.editor_canned_custom_badge()}
          </span>
        }
        leading={
          <span className="min-w-11 min-h-11 flex items-center justify-center">
            <input
              type="checkbox"
              checked={cd.included !== false}
              onChange={() => onToggleCustomDefect?.(cd.id, !(cd.included !== false))}
              className="w-4 h-4 rounded border-ih-border-strong text-ih-primary focus:ring-ih-primary/30"
            />
          </span>
        }
        // #514 — a saved custom defect can be fixed in place instead
        // of deleted and re-typed. The row is a <label>, so the click
        // must not reach the checkbox (same guard as the photo chip).
        // The preventDefault runs on capture: the label's activation
        // fires while the click bubbles through it, before React's
        // bubble-phase handler would run.
        trailing={onEditCustomDefect ? (
          <button
            type="button"
            aria-label={m.editor_customdefect_edit_aria({ title: cd.title })}
            onClickCapture={(e) => { e.preventDefault(); }}
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); onEditCustomDefect(cd); }}
            className="shrink-0 text-[11px] font-bold text-ih-primary-text hover:text-ih-primary-600 px-1 py-0.5"
          >
            {m.editor_customdefect_edit()}
          </button>
        ) : undefined}
        bodySlot={
          // IA-85 — the comment AND the trade. A canned defect shows its
          // trade in a labelled control on the row; a custom one showed
          // nothing, so an inspector who had just picked one could not
          // see what they picked, let alone notice a wrong one.
          // Read-only here: there is no edit surface for a saved custom
          // defect yet, and showing the value is the prerequisite for it.
          (cd.comment || cd.trade) ? (
            <>
              {cd.comment && (
                <p className="text-[12px] mt-0.5 leading-relaxed text-ih-fg-3">{cd.comment}</p>
              )}
              {/* fg-3, not fg-4: fg-4 measured 2.64:1 against the selected
                  row's tinted background at 11px, under the 4.5:1 AA floor
                  for small text, while the comment line above measures 4.9.
                  `gate -- contrast` cannot see this — it reads the stylesheet,
                  not a background composited from a row tint at runtime. */}
              {cd.trade && DEFECT_TRADE_LABELS[cd.trade] && (
                <p className="text-[11px] mt-0.5 text-ih-fg-3">
                  {m.editor_customdefect_trade_summary({ trade: DEFECT_TRADE_LABELS[cd.trade] })}
                </p>
              )}
            </>
          ) : null
        }
      >
        {/* FE-3 — photo pinned to this custom defect */}
        {cd.included !== false && (
          <div className="flex items-center gap-1.5">
            {defectPhotoChip({ kind: "custom", id: cd.id }, Array.isArray(cd.photos) ? cd.photos.length : 0)}
            {copyButton(() => copyCustom(cd), cd.id)}
          </div>
        )}
      </CannedCommentRow>
      {copiesOf("sourceCustomId", cd.id).map((copy) => renderCustomDefect(copy))}
    </div>
  );
  return (
    <div>
      {/* Tab strip (shared Design System component) */}
      <div className="mb-3">
        <TabStrip
          tabs={visibleTabs}
          activeId={activeTab}
          onChange={(id) => onChangeTab(id as CannedTabId)}
        />
      </div>

      {/* B-20 — searchable canned comments, on every tab (#495): the
          inspector hunts for wording with one thumb whatever the tab. The
          whole-library search below still only runs on Defects. */}
      {rawTabEntries.length > 0 && (
        <input
          type="search"
          value={defectQuery} inputMode="search" enterKeyHint="search" autoComplete="off" autoCorrect="off"
          onChange={(e) => onDefectQueryChange(e.target.value)}
          placeholder={activeTab === "defects" ? m.editor_canned_search_placeholder() : m.editor_canned_search_placeholder_all()}
          aria-label={activeTab === "defects" ? m.editor_canned_search_aria() : m.editor_canned_search_aria_all()}
          className="w-full h-9 px-3 mb-2 rounded-lg border border-ih-border bg-ih-bg-card text-[16px] focus:shadow-ih-focus focus:border-ih-primary outline-none placeholder:text-ih-fg-4"
        />
      )}

      {/* Tab content: list of canned comments with toggles */}
      <div className="space-y-1.5">
        {currentTabEntries.length === 0 ? (
          <p className="text-[13px] text-ih-fg-3 text-center py-8">
            {defectQuery.trim()
              ? activeTab === "defects"
                ? m.editor_canned_no_match({ query: defectQuery.trim() })
                : m.editor_canned_no_match_tab({ query: defectQuery.trim() })
              : m.editor_canned_no_prebuilt()}
          </p>
        ) : (
          currentTabEntries.map((entry) => {
            const isIncluded = includedSet.has(entry.id);
            const isDefectIncluded = activeTab === "defects" && isIncluded;
            const st = isDefectIncluded ? (defectStates?.get(entry.id) ?? {}) : null;
            const attrEntries = resultAttributes && typeof resultAttributes === "object"
              ? Object.entries(resultAttributes as Record<string, unknown>) : [];
            const attrVars: Record<string, string | null> = {};
            for (const [k, v] of attrEntries) {
              if (v === null || v === undefined) attrVars[k] = null;
              else if (typeof v === "string") attrVars[k] = v.length > 0 ? v : null;
              else if (typeof v === "number" && Number.isFinite(v)) attrVars[k] = String(v);
              else if (typeof v === "boolean") attrVars[k] = v ? "yes" : "no";
              else attrVars[k] = null;
            }
            const vars = st ? {
              location:  st.location ?? null,
              trade:     st.trade     ? DEFECT_TRADE_LABELS[st.trade]         : null,
              deadline:  st.deadline  ? DEFECT_DEADLINE_LABELS[st.deadline]   : null,
              timeframe: st.timeframe ? DEFECT_TIMEFRAME_LABELS[st.timeframe] : null,
              ...attrVars,
            } : null;
            return (
              <Fragment key={entry.id}>
              <CannedCommentRow
                as="label"
                selected={isIncluded}
                title={entry.title}
                // #488 — the chip shows the EFFECTIVE category: the
                // per-defect override when one is set, else the template's.
                category={"category" in entry ? (st?.category ?? (entry as CannedDefect).category) || undefined : undefined}
                categoryColor={"category" in entry ? categoryColor?.get(st?.category ?? (entry as CannedDefect).category) : undefined}
                leading={
                  // #492 — the 16px checkbox alone is a 16px target at arm's
                  // length; the wrapper is the 44px hit area (the row is a
                  // label, so the whole row already toggles — this just makes
                  // the box itself tappable).
                  <span className="min-w-11 min-h-11 flex items-center justify-center">
                    <input
                      type="checkbox"
                      checked={isIncluded}
                      onChange={() => toggleEntry(entry.id, !isIncluded)}
                      className="w-4 h-4 rounded border-ih-border-strong text-ih-primary focus:ring-ih-primary/30"
                    />
                  </span>
                }
                bodySlot={
                  <p className={`text-[11px] mt-0.5 leading-relaxed ${isIncluded ? "text-ih-fg-3" : "text-ih-fg-3"}`}>
                    {/* #491 — imported comments can carry <p> wrappers; the
                        preview renders text, so strip them (before the
                        Mustache step, so {{vars}} still resolve). */}
                    {vars ? renderTemplate(stripHtml(entry.comment), vars) : stripHtml(entry.comment)}
                  </p>
                }
              >
                {isDefectIncluded && (
                  <>
                    <DefectFieldsRow
                      cannedId={entry.id}
                      value={st!}
                      locationSuggestions={locationSuggestions ?? []}
                      onChange={onDefectFields ?? (() => {})}
                      locationRequired={(requiredDefectFields?.location ?? false) || missingFields?.get(entry.id)?.location}
                      tradeRequired={(requiredDefectFields?.trade ?? false) || missingFields?.get(entry.id)?.trade}
                      categories={customCategories}
                      defaultCategory={"category" in entry ? (entry as CannedDefect).category || undefined : undefined}
                    />
                    {/* FE-3 — photo pinned to THIS defect, not the item */}
                    <div className="flex items-center gap-1.5">
                      {defectPhotoChip({ kind: "canned", id: entry.id }, cannedDefectPhotoCount(entry.id))}
                      {copyButton(() => onAddCustomDefect?.({
                        title: entry.title,
                        comment: stripHtml(entry.comment),
                        category: (st?.category ?? ("category" in entry ? (entry as CannedDefect).category : undefined)) || "recommendation",
                        trade: st?.trade ?? null,
                        ...(st?.location ? { location: st.location } : {}),
                        sourceCannedId: entry.id,
                      }), entry.id)}
                    </div>
                  </>
                )}
              </CannedCommentRow>
              {activeTab === "defects" && copiesOf("sourceCannedId", entry.id).map((copy) => renderCustomDefect(copy))}
              </Fragment>
            );
          })
        )}

        {/* Track H (IA-5 / migration step 3) — whole-library hits under the same search box.
            #495 — tapping one INSERTS it as a saved custom defect at once
            (title from the first sentence, narrative = full text); the
            inspector edits it afterwards with the row's Edit button if the
            wording needs work. A library comment is language, not a finished
            defect — but seed-then-submit cost a second pass on every hit, so
            the edit moved to after the insert. Hidden when the add path is
            not wired: without it the tap would do nothing. */}
        {activeTab === "defects" && onAddCustomDefect && libraryMatches.length > 0 && (
          <div className="pt-1">
            <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-ih-fg-3 px-1 pb-1">
              {m.editor_canned_from_library()}
            </div>
            <div className="space-y-1.5">
              {libraryMatches.map((match, i) => (
                <button
                  key={match.id ?? `lib-${i}`}
                  type="button"
                  onClick={() => onInsertFromLibrary(match)}
                  className="w-full text-left p-2.5 rounded-lg bg-ih-bg-app/50 hover:bg-ih-bg-muted border border-dashed border-ih-border transition-colors"
                >
                  <p className="text-[12px] leading-relaxed text-ih-fg-2 line-clamp-2">{stripHtml(match.text)}</p>
                  <span className="text-[10px] text-ih-fg-3">
                    {match.severity !== "all" ? match.severity : m.editor_canned_any_severity()}
                    {match.section ? ` · ${match.section}` : ""} · {m.editor_canned_tap_to_add()}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* B-20 — field-authored custom defects + inline add form */}
        {activeTab === "defects" && (
          <>
            {bottomCustomDefects.map((cd) => renderCustomDefect(cd))}

            {onAddCustomDefect && (
              customFormOpen ? (
                <CustomDefectForm
                  title={customTitle}
                  comment={customComment}
                  category={customCategory}
                  trade={customTrade}
                  categories={customCategories}
                  saveToLibrary={saveToLibrary}
                  // #514 — an edit writes back to the same defect; the
                  // library back-flow is add-only, so the checkbox hides.
                  showSaveToLibrary={showSaveToLibrary && !editingCustomDefectId}
                  mode={editingCustomDefectId ? "edit" : "add"}
                  onTitleChange={onCustomTitleChange}
                  onCommentChange={onCustomCommentChange}
                  onCategoryChange={onCustomCategoryChange}
                  onTradeChange={onCustomTradeChange}
                  onSaveToLibraryChange={onSaveToLibraryChange}
                  onCancel={onCancelCustomForm}
                  onSubmit={onSubmitCustomDefect}
                />
              ) : (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={onOpenCustomForm}
                  className="w-full h-auto py-2.5 justify-start border border-dashed border-ih-border-strong text-ih-fg-3 hover:bg-transparent hover:border-ih-primary hover:text-ih-primary-text"
                >
                  {m.editor_canned_add_custom()}
                </Button>
              )
            )}
          </>
        )}

        {/* Task 6 — attach repair items (snapshot estimate + contractor) to this
            finding. Only on the Defects tab; only when the parent wires the callbacks. */}
        {activeTab === "defects" && onAttachRepairItem && onDetachRepairItem && (
          <RepairItemsPanel
            attached={attachedRepairItems ?? []}
            onAttach={onAttachRepairItem}
            onDetach={onDetachRepairItem}
          />
        )}
      </div>
    </div>
  );
}
