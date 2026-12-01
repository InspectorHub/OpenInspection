import { useMemo } from "react";
import type { useInspectionState } from "../../hooks/useInspection";
import { findOrphanItems } from "../../shared/summary-check";
import { useReadOnly } from "../../read-only";
import { m } from "../../i18n";

type EditorState = ReturnType<typeof useInspectionState>;

/**
 * Rating-model scheme v11.6, §2 — the orphan notice: after a release, an
 * in-progress inspection can hold ratings that are no longer in the
 * template's standard (snapshot-less + freeze-less inspections fall back
 * to the default five-level; both-present inspections keep the embedded
 * standard). The values are kept, shown raw and neutral, and retained on
 * save — this banner only says how many there are, with [View] jumping
 * to the first one. Live-updated within a session (a re-rating that
 * lands on a level clears its row). Normal editor only, not SpeedMode;
 * read-only mode shows no banner.
 */
export function OrphanNoticeBar({ state }: { state: EditorState }) {
 const readOnly = useReadOnly();
 const { sections, getResult, ratingLevels, selectSectionById, setActiveItemId } = state;
 const orphans = useMemo(() => {
  const items = sections.flatMap((sec) =>
  sec.items.map((item) => ({
  id: item.id,
  sectionId: sec.id,
  label: item.label,
  ratingOptions: item.ratingOptions,
  ratingCustom: item.ratingCustom,
  ...(item.tabs !== undefined
  ? { tabs: item.tabs as { defects?: Array<{ id: string; category?: string; default?: boolean }> } }
  : {}),
  })),
  );
  return findOrphanItems({
  items,
  standardLevels: ratingLevels,
  getResult: (itemId, sectionId) => getResult(itemId, sectionId),
  });
 }, [sections, getResult, ratingLevels]);
 if (readOnly || orphans.length === 0) return null;
 return (
  <div data-testid="orphan-notice" className="px-3 py-2 bg-ih-watch-bg border-b border-ih-watch/40 flex items-center justify-between gap-3">
  <p className="text-[13px] text-ih-watch-fg">
  {m.editor_orphan_notice({ count: orphans.length })}
  </p>
  <button
  type="button"
  data-testid="orphan-notice-view"
  onClick={() => {
  if (orphans.length === 0) return;
  const firstOrphan = orphans[0];
  selectSectionById(firstOrphan.sectionId);
  setActiveItemId(firstOrphan.itemId);
  }}
  className="shrink-0 px-2 py-1 text-[13px] font-bold text-ih-watch-fg underline decoration-ih-watch hover:text-ih-fg-1"
  >
  {m.editor_orphan_notice_view()}
  </button>
  </div>
 );
}
