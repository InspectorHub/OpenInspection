import type { TemplateSection } from "./types";
import { SectionPreview } from "./SectionPreview";
import { m } from "~/paraglide/messages";

/**
 * #519 — the whole template in authoring order, not just the active section.
 * Reuses the section preview so the field rendering cannot drift from the
 * single-section view; the report-only flags are called out in place.
 */
export function TemplateFullPreview({ sections }: { sections: TemplateSection[] }) {
  if (sections.length === 0) {
    return <p className="text-[13px] text-ih-fg-3 p-4">{m.templates_edit_empty_add_section()}</p>;
  }
  return (
    <div className="space-y-5">
      {sections.map((section, idx) => (
        <section key={section.id} className="bg-ih-bg-card border border-ih-border rounded-lg p-4">
          {idx > 0 && section.alwaysPageBreak && (
            <p className="mb-2 text-[10px] font-bold uppercase tracking-wide text-ih-fg-3">
              {m.templates_preview_page_break()}
            </p>
          )}
          <h3 className="text-[15px] font-bold text-ih-fg-1">{section.title}</h3>
          {section.disclaimerText && (
            <p className="mt-1 text-[11px] text-ih-fg-3 whitespace-pre-line">{section.disclaimerText}</p>
          )}
          <div className="mt-3">
            <SectionPreview section={section} />
          </div>
        </section>
      ))}
    </div>
  );
}
