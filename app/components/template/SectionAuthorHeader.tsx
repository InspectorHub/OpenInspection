import type { TemplateSection } from "./types";
import { m } from "~/paraglide/messages";

export interface SectionAuthorHeaderProps {
  section: TemplateSection;
  activeSection: number;
  renameSection: (idx: number, title: string) => void;
  updateSections: (fn: (s: TemplateSection[]) => TemplateSection[]) => void;
}

/** Section title + item count + disclaimer + page-break inline editors, shown above the item nav column. */
export function SectionAuthorHeader({ section, activeSection, renameSection, updateSections }: SectionAuthorHeaderProps) {
  return (
    <div className="p-3 border-b border-ih-border space-y-2 shrink-0">
      {/* Section title inline edit */}
      <div className="flex items-center gap-2">
        <input
          value={section.title}
          onChange={(e) => renameSection(activeSection, e.target.value)}
          className="text-[18px] font-bold bg-transparent border-b-2 border-transparent focus:border-ih-primary outline-none flex-1 text-ih-fg-1"
        />
        <span className="text-[11px] text-ih-fg-3">{m.templates_row_items({ count: section.items.length })}</span>
      </div>

      {/* Section disclaimer */}
      <input
        value={section.disclaimerText || ""}
        onChange={(e) => updateSections((s) => { s[activeSection].disclaimerText = e.target.value; return s; })}
        placeholder={m.templates_section_disclaimer_placeholder()}
        className="w-full text-[16px] text-ih-fg-3 bg-transparent border-b border-transparent focus:border-ih-border-strong outline-none"
      />

      {/* Page break before this section in the published report. The flag
          was carried through save, preview and rendering with no control
          that could set it (#523); the serializer already writes it. */}
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={!!section.alwaysPageBreak}
          onChange={(e) => {
            const checked = e.target.checked;
            updateSections((s) => { s[activeSection].alwaysPageBreak = checked; return s; });
          }}
          className="accent-ih-primary"
        />
        <span className="text-[12px] text-ih-fg-3">{m.templates_preview_page_break()}</span>
      </label>
    </div>
  );
}
