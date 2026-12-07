/*
 * The phone stack's first two levels (#489): the inspection level (the
 * section list) and the section level (that section's items). The item
 * level is the existing item editor; the stack is one screen at a time,
 * and the position lives in the URL (see `usePhonePositionUrl`), so back
 * walks up a level and a reload lands where the inspector was.
 *
 * The list rows are 56px targets within thumb reach; a section row shows
 * how much of it is rated, so the inspector can see where the work is
 * without opening it.
 */
import { m } from "../i18n";
import type { EditorPage } from "./FieldEditor.page";

export function PhoneStack({ page }: { page: EditorPage }) {
  const { state, phoneSectionId, setPhoneSectionId, itemListEl } = page;

  if (phoneSectionId) {
    const section = state.sections.find((s) => s.id === phoneSectionId) ?? state.currentSection;
    return (
      <div data-testid="phone-stack" data-level="section">
        <button
          type="button"
          onClick={() => setPhoneSectionId(null)}
          className="min-h-11 touch-manipulation flex items-center gap-1 px-1 text-[15px] font-bold text-ih-primary-text"
        >
          <span aria-hidden="true">‹</span> {m.editor_route_drawer_sections()}
        </button>
        <h2 className="mt-1 mb-3 px-1 text-[17px] font-bold text-ih-fg-1">{section?.title ?? ""}</h2>
        {itemListEl}
      </div>
    );
  }

  return (
    <div data-testid="phone-stack" data-level="inspection">
      <h2 className="mb-3 px-1 text-[17px] font-bold text-ih-fg-1">{m.editor_route_drawer_sections()}</h2>
      <ul className="space-y-2">
        {state.sections.map((section, idx) => {
          const progress = state.sectionProgress(section.id);
          return (
            <li key={section.id}>
              <button
                type="button"
                onClick={() => {
                  state.setCurrentSectionIdx(idx);
                  state.setActiveItemId(null);
                  setPhoneSectionId(section.id);
                }}
                className="min-h-14 w-full touch-manipulation flex items-center gap-3 rounded-xl border border-ih-border bg-ih-bg-card px-3 py-2 text-left"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-bold text-ih-fg-1">{section.title}</span>
                  <span className="block text-[12px] text-ih-fg-3">
                    {m.editor_shared_section_rated({ rated: progress.rated, total: progress.total })}
                  </span>
                </span>
                <span aria-hidden="true" className="shrink-0 text-[18px] text-ih-fg-3">›</span>
              </button>
            </li>
          );
        })}
      </ul>
      <button
        type="button"
        onClick={() => state.setActiveView("property")}
        className="mt-3 min-h-11 w-full touch-manipulation rounded-xl border border-ih-border bg-ih-bg-card px-3 text-left text-[15px] font-bold text-ih-fg-1"
      >
        {m.editor_shared_inspection_details()}
      </button>
    </div>
  );
}
