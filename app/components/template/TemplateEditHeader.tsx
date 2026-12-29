// Template editor header: statutory-form banner, toolbar (name, preview, rating
// system, save) and the property-type / appearance bar. Split out of
// ./template-edit.tsx (app/routes) at the 400-line ceiling.
// Behavior-preserving move: no logic changed, only the module boundary.
import type { ComponentProps } from "react";
import { Link } from "react-router";
import { CLIENT_PROFILE_LIST } from "~/lib/report-style/profiles-client";
import { Icon, Button, Banner } from "@core/shared-ui";
import { ThemeSegmentControl } from "~/components/sidebar/ThemeSegmentControl";
import { textInputSize } from "~/lib/text-input-width";
import { TemplatePropertyTypePanel } from "~/components/template/TemplatePropertyTypePanel";
import { m } from "~/paraglide/messages";
import type { PropertyType, TemplateSection } from "~/components/template/types";
import { SerialBackfillBanner, addSerialAttributes } from "~/components/template/SerialBackfillBanner";

export interface TemplateEditHeaderProps {
  statutoryFormId: string | null;
  templateName: string;
  onTemplateNameChange: (name: string) => void;
  /** #524 — the version acknowledged by the last successful save. */
  version: number;
  previewMode: boolean;
  onTogglePreview: () => void;
  onOpenRatingSystem: () => void;
  onSave: () => void;
  /** #519 — apply this template to an existing inspection as a new report. */
  onApplyToInspection: () => void;
  saving: boolean;
  /** #480 — the editor holds changes the last save did not include. The
   *  button shows the persistent dirty/saved state; a successful save clears
   *  it by re-baselining (see template-edit.tsx), not by a timer. */
  dirty: boolean;
  propertyType: PropertyType | undefined;
  commercialSubtype: string | undefined;
  onPropertyTypeChange: ComponentProps<typeof TemplatePropertyTypePanel>["onChange"];
  /** #479 — NC summary-page opt-in (G.S. 143-151.58(a1)). */
  ncSummary: boolean;
  onNcSummaryChange: (value: boolean) => void;
  /** #556 — generic summary-page opt-in. */
  summaryPage: boolean;
  onSummaryPageChange: (value: boolean) => void;
  defaultProfileId: string;
  onDefaultProfileIdChange: (id: string) => void;
  /** The save error from the guarded submit, if any. */
  saveError?: string;
  /** The template's sections, for the serial-field backfill banner. Absent: no banner. */
  sections?: TemplateSection[];
  /** Replace the sections (the serial backfill's one tap); saves with the template. */
  onSectionsChange?: (sections: TemplateSection[]) => void;
}

export function TemplateEditHeader(props: TemplateEditHeaderProps) {
  const {
    statutoryFormId, templateName, onTemplateNameChange, version,
    previewMode, onTogglePreview, onOpenRatingSystem, onSave, onApplyToInspection, saving, dirty,
    propertyType, commercialSubtype, onPropertyTypeChange,
    ncSummary, onNcSummaryChange,
    summaryPage, onSummaryPageChange,
    defaultProfileId, onDefaultProfileIdChange, saveError, sections, onSectionsChange,
  } = props;
  return (
    <>
      {/* A platform-supplied statutory template. Said once, at the top, rather
          than disabling forty controls individually: the server refuses every
          structural write on this template, so the honest thing is to tell the
          reader why before they try, not after. `info` because nothing is
          wrong — this is whose template it is. */}
      {statutoryFormId ? (
        <Banner tone="info">
          This template produces the official form{" "}
          <span className="font-mono">{statutoryFormId}</span> and is supplied with the
          software. Its structure is read-only. Duplicate it to build your own version.
        </Banner>
      ) : null}
      {/* Equipment items that record brand/model but predate the serial
          field: one tap adds it. Never on a statutory template, whose
          structure the server refuses to change. */}
      {!statutoryFormId && sections && onSectionsChange ? (
        <SerialBackfillBanner
          sections={sections}
          onAdd={() => onSectionsChange(addSerialAttributes(sections))}
        />
      ) : null}
      {/* Toolbar */}
      {/* #522 — wrap instead of overflowing: at phone/tablet widths the name
          and the actions cannot share one 48px row. min-h keeps the desktop
          row exactly as tall as before when everything fits on one line. */}
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 min-h-12 px-4 py-1 border-b border-ih-border bg-ih-bg-card shrink-0">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <Link to="/library/templates" className="inline-flex items-center gap-1 shrink-0 text-ih-fg-3 hover:text-ih-fg-2 text-[13px]"><Icon name="chevL" size={14} /> {m.templates_breadcrumb_current()}</Link>
          {/* F38 — this was `w-48`: a 192px box for a name that is routinely
              longer. "Standard Residential Inspection" rendered as "Standard
              Residential Inspec", clipped by 31px with `text-overflow: clip`,
              so there was not even an ellipsis to say something was missing —
              while ~600px of toolbar sat empty to the right of it.

              `size` asks the input to be as wide as its CONTENT, which is the
              actual requirement ("I can read the name I am editing"), floored
              so an empty name is still a visible target and capped so a very
              long one cannot push the toolbar's buttons around. `min-w-0`
              lets it give that width back when the toolbar is genuinely
              short of room. */}
          <input
            value={templateName}
            onChange={(e) => onTemplateNameChange(e.target.value)}
            size={textInputSize(templateName)}
            aria-label={m.templates_name_label()}
            className="text-[16px] font-bold bg-transparent border-b border-transparent focus:border-ih-primary outline-none text-ih-fg-1 min-w-0 max-w-full"
          />
          <span className="text-[10px] font-mono text-ih-fg-3">v{version}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {/* Shared theme control (xl+; the phone/tablet drawers are for sections
              and items, not theme — #522). */}
          <ThemeSegmentControl className="hidden xl:flex" />
          {/* Bespoke: active "watch" tone would fight Button's ghost hover/selected treatment. */}
          <button
            onClick={() => onTogglePreview()}
            className={`min-h-7 py-1 px-3 rounded-md text-[12px] font-bold text-center transition-colors ${previewMode ? "bg-ih-watch-bg text-ih-watch-fg" : "bg-ih-bg-muted text-ih-fg-2"}`}
          >
            {previewMode ? m.templates_edit_exit_preview() : m.templates_edit_preview()}
          </button>
          <Button variant="secondary" size="sm" onClick={() => onOpenRatingSystem()}>
            {m.templates_edit_rating_system()}
          </Button>
          <Button variant="secondary" size="sm" onClick={onApplyToInspection}>
            {m.templates_apply_title()}
          </Button>
          {/* #480 — persistent save state: an amber dot + "Save" while dirty,
              "Saving..." in flight, "Saved" once the last save re-baselined.
              The dot's title joins the button's accessible name (Chromium reads
              "Unsaved changes Save"), so the dirty state is announced; the text —
              "Save" vs "Saved" — carries the state visually. The button stays
              clickable when clean (a deliberate re-save), so a dirty computation
              that ever reads clean cannot strand the owner with no way to save. */}
          <Button variant="primary" size="sm" onClick={onSave} pending={saving} aria-busy={saving || undefined}>
            {dirty && !saving && (
              <span
                title={m.templates_edit_unsaved_changes()}
                className="mr-1.5 inline-block h-2 w-2 rounded-full bg-ih-watch-fg"
              />
            )}
            {saving ? m.templates_edit_saving() : dirty ? m.common_save() : m.templates_edit_saved()}
          </Button>
        </div>
      </header>

      <div className="flex flex-wrap items-center min-h-10 px-4 py-1 border-b border-ih-border bg-ih-bg-card shrink-0 gap-x-4 gap-y-1 overflow-x-auto">
        <TemplatePropertyTypePanel
          propertyType={propertyType}
          commercialSubtype={commercialSubtype}
          onChange={onPropertyTypeChange}
        />
        {/* #479 — NC summary-page opt-in (G.S. 143-151.58(a1)): reports from
            this template carry the summary page first. Sits with the other
            template-level settings in this toolbar row. */}
        <label className="flex items-center gap-2 text-[12px] text-ih-fg-3 whitespace-nowrap" title={m.templates_edit_nc_summary_help()}>
          <input
            type="checkbox"
            checked={ncSummary}
            onChange={(e) => onNcSummaryChange(e.target.checked)}
            className="accent-ih-primary"
            data-testid="template-nc-summary"
          />
          {m.templates_edit_nc_summary_label()}
        </label>
        {/* #556 — generic summary-page opt-in: the same first-page defect
            list without the NC citation and statement. Sits next to the NC
            checkbox; when both are on, the NC variant wins. */}
        <label className="flex items-center gap-2 text-[12px] text-ih-fg-3 whitespace-nowrap" title={m.templates_edit_summary_page_help()}>
          <input
            type="checkbox"
            checked={summaryPage}
            onChange={(e) => onSummaryPageChange(e.target.checked)}
            className="accent-ih-primary"
            data-testid="template-summary-page"
          />
          {m.templates_edit_summary_page_label()}
        </label>
        <label className="flex min-w-0 max-w-full items-center gap-2 text-[12px] text-ih-fg-3" title={m.templates_edit_appearance_help()}>
          {m.templates_edit_appearance_label()}
          <select
            value={defaultProfileId}
            onChange={(e) => onDefaultProfileIdChange(e.target.value)}
            className="h-7 min-w-0 max-w-full px-2 rounded-md border border-ih-border bg-ih-bg-card text-ih-fg-1 text-[16px] focus:border-ih-primary focus:shadow-ih-focus outline-none"
            data-testid="template-default-profile"
          >
            <option value="">{m.templates_edit_appearance_inherit()}</option>
            {CLIENT_PROFILE_LIST.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </label>
      </div>

      {saveError && (
        // #524 — a failed save must offer a way back, not just a sentence.
        <div className="px-4 py-2 bg-ih-bad-bg text-ih-bad-fg text-[12px] font-medium flex items-center justify-between gap-3">
          <span>{saveError}</span>
          <Button variant="ghost" size="sm" onClick={onSave} pending={saving}>{m.common_retry()}</Button>
        </div>
      )}
    </>
  );
}
