import { useMemo } from "react";
import { ReportSectionBlock } from "~/components/portal/sections/report/ReportSectionBlock";
import { m } from "~/paraglide/messages";
import {
  previewAnnotationKey,
  templateDraftToReportSections,
  type PreviewAnnotation,
} from "./template-preview-adapter";
import type { RatingSystem, TemplateSection } from "./types";

/**
 * #519 — the whole template as a report, not just the active section.
 *
 * The draft (unsaved edits included) goes through the draft→report adapter
 * and renders with the client report's own `ReportSectionBlock`: real
 * page-break pagination, sub-item nesting and disclaimer blocks, in the
 * report's own width. Authoring facts the report cannot show ride along as
 * annotation chips under each card, so previewing never hides them.
 */
/** The full-width preview pane: both editor rails yield and the report
 *  renders centred at the client report's own width (`max-w-4xl`, the same
 *  column `ReportView` uses). Nothing in it is editable. */
export function TemplatePreviewPane(props: {
  sections: TemplateSection[];
  ratingSystem: RatingSystem;
}) {
  return (
    <div className="flex-1 overflow-y-auto">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6">
        <TemplateFullPreview {...props} />
      </div>
    </div>
  );
}

function TemplateFullPreview({
  sections,
  ratingSystem,
}: {
  sections: TemplateSection[];
  ratingSystem: RatingSystem;
}) {
  const preview = useMemo(
    () => templateDraftToReportSections(sections, ratingSystem),
    [sections, ratingSystem],
  );
  if (sections.length === 0) {
    return <p className="text-[13px] text-ih-fg-3 p-4">{m.templates_edit_empty_add_section()}</p>;
  }
  return (
    <div data-testid="template-full-preview">
      {preview.sections.map((section, idx) => (
        <div key={section.id}>
          {section.alwaysPageBreak && (
            <div className="my-4 flex items-center gap-3 text-[10px] font-semibold uppercase tracking-wide text-ih-fg-3" aria-label={m.templates_preview_page_break()}>
              <span className="h-px flex-1 bg-ih-border" />
              {m.templates_preview_page_break()}
              <span className="h-px flex-1 bg-ih-border" />
            </div>
          )}
        <ReportSectionBlock
          section={section}
          sectionIdx={idx}
          filter="all"
          showEstimates={false}
          showPhotos={false}
          mediaVisible={() => false}
          renderMediaTile={() => null}
          repairItems={{}}
          onToggleRepairItem={() => {}}
          renderItemAnnotation={(item) => {
            const annotation = preview.annotations.get(previewAnnotationKey(section.id, item.id));
            return annotation ? <AnnotationChips annotation={annotation} /> : null;
          }}
        />
        </div>
      ))}
    </div>
  );
}

function AnnotationChips({ annotation }: { annotation: PreviewAnnotation }) {
  const chips: string[] = [];
  if (annotation.required) chips.push(m.templates_item_required());
  if (annotation.safety) chips.push(m.templates_item_safety());
  if (annotation.type) chips.push(m.templates_preview_annotation_type({ type: annotation.type }));
  if (annotation.ratingOptions.length > 0) {
    chips.push(m.templates_preview_annotation_rating_options({ options: annotation.ratingOptions.join(" · ") }));
  }
  if (annotation.customRating) chips.push(m.templates_preview_annotation_custom_rating());
  if (annotation.defaultRatingLabel) {
    chips.push(m.templates_preview_annotation_default_rating({ label: annotation.defaultRatingLabel }));
  }
  if (annotation.choices.length > 0) {
    chips.push(m.templates_preview_annotation_choices({ choices: annotation.choices.join(" · ") }));
  }
  if (annotation.attributes.length > 0) {
    chips.push(m.templates_preview_annotation_attributes({ attributes: annotation.attributes.join(" · ") }));
  }
  for (const comment of annotation.defaultComments) {
    const tab = comment.tab === "information"
      ? m.templates_preview_tab_information()
      : m.templates_preview_tab_limitations();
    chips.push(comment.scope === "when-satisfactory"
      ? m.templates_preview_annotation_default_comment_when_satisfactory({ tab, title: comment.title })
      : m.templates_preview_annotation_default_comment({ tab, title: comment.title }));
  }
  if (annotation.defaultRecommendation) {
    chips.push(`${m.templates_item_default_recommendation()}: ${annotation.defaultRecommendation}`);
  }
  if (chips.length === 0 && !annotation.description) return null;
  return (
    <div data-testid="template-preview-annotation" className="mt-1.5 px-1">
      {annotation.description && (
        <p className="text-[11px] text-ih-fg-3 mb-1">{annotation.description}</p>
      )}
      <div className="flex flex-wrap gap-1">
        {chips.map((chip) => (
          <span
            key={chip}
            className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-ih-bg-muted text-ih-fg-2"
          >
            {chip}
          </span>
        ))}
      </div>
    </div>
  );
}
