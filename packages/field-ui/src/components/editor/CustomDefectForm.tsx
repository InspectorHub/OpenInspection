import { Button, Pill, RadioCardGroup, type RadioCardOption } from "@core/shared-ui";
import { BUILT_IN_DEFECT_CATEGORIES, type CustomDefectCategory } from "../../shared/custom-defects";
import { DEFECT_TRADE_OPTIONS, type DefectTrade } from "../../shared/defect-fields";
import { m } from "../../i18n";

export interface CustomDefectFormProps {
  title: string;
  comment: string;
  category: CustomDefectCategory;
  /** IA-85 — the trade, from the same vocabulary the canned defect row offers
   *  (`DefectFieldsRow`). `''` is "not picked": trade is optional here because
   *  the publish gate does not read custom defects. */
  trade: DefectTrade | "";
  saveToLibrary: boolean;
  /** When set, renders the "Save to my library" checkbox (Track H B-20 back-flow). */
  showSaveToLibrary: boolean;
  /** #514 — `edit` submits "Save changes" for a saved defect; `add` (default)
   *  submits "Add" for a new one. The caller owns which defect is being
   *  edited; the form only labels the submit. */
  mode?: "add" | "edit";
  /**
   * Rating-model scheme v11.6, §3 — Speed Mode never moves focus: the
   * inline defect form must not focus its title on open (the default stays
   * true for the ordinary editor, where a keyboard rating opens the form
   * deliberately). Defaults to true. Named focusTitle (not autoFocus) so the
   * form's own autoFocus attribute stays the only one the a11y rule sees.
   */
  focusTitle?: boolean;
  /** IA-59 — the tenant's configured defect categories, offered alongside the
   *  three built-in seeds so field-added defects can use a custom category.
   *  `drivesSummary` marks the categories that put the note into the report
   *  summary; the picker badges those (see `categoryDrivesSummary` below). */
  categories?: Array<{ id: string; name: string; drivesSummary?: boolean }>;
  onTitleChange: (value: string) => void;
  onCommentChange: (value: string) => void;
  onCategoryChange: (value: CustomDefectCategory) => void;
  onTradeChange: (value: DefectTrade | "") => void;
  onSaveToLibraryChange: (value: boolean) => void;
  onCancel: () => void;
  onSubmit: () => void;
}

/**
 * Whether a category puts a defect note into the report summary, for the
 * picker's "In summary" badge. A tenant-configured row wins when the
 * category matches it by id or name; otherwise the seed rule applies —
 * among the three built-ins only `safety` drives the summary (rating-model
 * scheme v11.6, §4). A configured row without the flag defaults to
 * driving, mirroring the report side (`categoryDrivesSummary` in
 * shared/summary-check.ts). Computed per category, never hardcoded to
 * Safety, so company-defined custom categories behave correctly too.
 */
function categoryDrivesSummary(
  value: string,
  categories: Array<{ id: string; name: string; drivesSummary?: boolean }> | undefined,
): boolean {
  const row = (categories ?? []).find(
    (c) => c.id === value || c.name.trim().toLowerCase() === value.trim().toLowerCase(),
  );
  if (row) return row.drivesSummary ?? true;
  return value === "safety";
}

/* B-20 — inline add form for a field-authored custom defect. */
export function CustomDefectForm({
  title,
  comment,
  category,
  trade,
  saveToLibrary,
  showSaveToLibrary,
  mode = "add",
  focusTitle = true,
  categories,
  onTitleChange,
  onCommentChange,
  onCategoryChange,
  onTradeChange,
  onSaveToLibraryChange,
  onCancel,
  onSubmit,
}: CustomDefectFormProps) {
  // The category picker: a native <select> cannot show a badge per option,
  // so this is the design system's RadioCardGroup — "Use when an option
  // needs a description or a badge" (docs/develop/design-system.md §3) —
  // with the existing `Pill` in its non-semantic `neutral` tone. Colour
  // already carries meanings here (rating hues), so the badge must not add
  // another one; its text carries the meaning on its own.
  const categoryOptions: RadioCardOption[] = [
    { value: "safety", title: m.editor_customdefect_category_safety() },
    { value: "recommendation", title: m.editor_customdefect_category_recommendation() },
    { value: "maintenance", title: m.editor_customdefect_category_maintenance() },
    // IA-59 — tenant's configured categories, minus the three built-ins
    // (matched by name, case-insensitive) so nothing shows up twice.
    ...(categories ?? [])
      .filter((c) => !BUILT_IN_DEFECT_CATEGORIES.includes(c.name.trim().toLowerCase() as (typeof BUILT_IN_DEFECT_CATEGORIES)[number]))
      .map((c) => ({ value: c.id, title: c.name })),
  ].map((o) => ({
    ...o,
    ...(categoryDrivesSummary(o.value, categories)
      ? { badge: <Pill tone="neutral">{m.editor_customdefect_category_in_summary()}</Pill> }
      : {}),
  }));
  return (
    <div className="p-2.5 rounded-lg border border-dashed border-ih-border-strong space-y-2">
      <input
        value={title}
        onChange={(e) => onTitleChange(e.target.value)}
        placeholder={m.editor_customdefect_title_placeholder()}
        aria-label={m.editor_customdefect_title_aria()}
        autoFocus={focusTitle}
        className="w-full h-9 px-3 rounded-lg border border-ih-border bg-ih-bg-card text-[16px] focus:shadow-ih-focus focus:border-ih-primary outline-none"
      />
      <textarea
        value={comment}
        onChange={(e) => onCommentChange(e.target.value)}
        placeholder={m.editor_customdefect_narrative_placeholder()}
        aria-label={m.editor_customdefect_narrative_aria()}
        className="w-full h-16 px-3 py-2 rounded-lg border border-ih-border bg-ih-bg-card text-[16px] resize-none focus:shadow-ih-focus focus:border-ih-primary outline-none"
      />
      <RadioCardGroup
        name="custom-defect-category"
        legend={m.editor_customdefect_category_aria()}
        value={category}
        onChange={(value) => onCategoryChange(value as CustomDefectCategory)}
        options={categoryOptions}
      />
      <div className="flex items-center flex-wrap gap-2">
        {/* IA-85 — same vocabulary and same control as the canned defect row
            (DefectFieldsRow), so one list of defects reads as one list.
            The PLACEHOLDER differs on purpose: the canned row prints a visible
            `TRADE` label above its select and can say "— select —", while this
            compact form has no label rail, so a bare "— select —" would sit
            beside a self-describing category box saying nothing about itself. */}
        <select
          value={trade}
          onChange={(e) => onTradeChange(e.target.value as DefectTrade | "")}
          aria-label={m.editor_defect_trade_label()}
          className="h-8 px-2 rounded-lg border border-ih-border bg-ih-bg-card text-[16px] outline-none"
        >
          <option value="">{m.editor_customdefect_trade_placeholder()}</option>
          {DEFECT_TRADE_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
        {/* Track H (B-20 back-flow) — default OFF so one-off findings don't pollute the library */}
        {showSaveToLibrary && (
          <label className="flex items-center gap-1.5 text-[11px] text-ih-fg-3 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={saveToLibrary}
              onChange={(e) => onSaveToLibraryChange(e.target.checked)}
              className="w-3.5 h-3.5 rounded border-ih-border-strong text-ih-primary focus:ring-ih-primary/30"
            />
            {m.editor_customdefect_save_to_library()}
          </label>
        )}
        <span className="flex-1" />
        <Button
          variant="ghost"
          size="sm"
          onClick={onCancel}
        >
          {m.common_cancel()}
        </Button>
        <Button
          variant="primary"
          size="sm"
          onClick={onSubmit}
          disabled={!title.trim()}
        >
          {mode === "edit" ? m.editor_customdefect_save() : m.editor_customdefect_add()}
        </Button>
      </div>
    </div>
  );
}
