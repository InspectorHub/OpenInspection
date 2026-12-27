import { useRef, type ReactNode } from "react";
import { SegmentedControl } from "@core/shared-ui";
import { m } from "../../i18n";
import { RatingSegment, ratingToneForSeverity, type RatingOption } from "./RatingSegment";
import {
  findRatingLevel,
  hasRatingCustom,
  resolveItemLevels,
  type EditorRatingLevel,
  type ItemRatingWords,
} from "../../shared/rating-levels";

/**
 * Mobile list rating beside Speed Mode. Present only on the touch layouts
 * (phone checklist, tablet pane, phone Items drawer) in fill mode outside
 * batch selection; absent — desktop, author mode, read-only, an older
 * host — the list renders exactly as it always has. `mode` is the
 * remembered preference: 'speed' is the plain checklist (Speed Mode's own
 * entry points are unchanged), 'inline' expands each rich row with its
 * rating levels. The layered Next under the switch walks this section
 * first (the Up next marker), then the whole report (`nextSection`).
 */
export interface MobileRatingListProps {
  mode: "inline" | "speed";
  onModeChange: (mode: "inline" | "speed") => void;
  /** The template's rating levels (ratingSystem); per-item overrides resolve against these, row by row. */
  levels: EditorRatingLevel[];
  onRate: (itemId: string, rating: string) => void;
  /** Extra content under a row in inline mode (the defect/monitor pause area, the leave-defect prompt). */
  renderItemExtra?: (itemId: string) => ReactNode;
  /** The next section with unrated items, once this section is done. Null when there is none. */
  nextSection?: { title: string; unrated: number; onOpen: () => void } | null;
  /** This section still has unrated items, but search/filter hides every one of them. */
  sectionHasHiddenUnrated?: boolean;
  /** Every rated item in the report is rated. */
  allRated?: boolean;
}

/**
 * Up next: the first unrated rich item THIS list is showing. The list
 * arrives already searched/filtered, so the marker can never point at a
 * row the inspector cannot see; unrated rows hidden by the filter are
 * named by the header line instead (`sectionHasHiddenUnrated`).
 */
export function useUpNextItem(
  inlineRating: MobileRatingListProps | undefined,
  items: ReadonlyArray<{ id: string; label: string; type: string }>,
  scopedResult: (itemId: string) => Record<string, unknown>,
) {
  const upNextItem = inlineRating
    ? items.find((item) => item.type === "rich" && !scopedResult(item.id).rating)
    : undefined;
  const rowRefs = useRef(new Map<string, HTMLDivElement>());
  const scrollToItem = (itemId: string) => {
    const row = rowRefs.current.get(itemId);
    row?.scrollIntoView({ block: "center", behavior: "smooth" });
    // Land on the row's rating group (its checked tile, or the first) so
    // the next tap or keypress rates the item Up next named.
    row?.querySelector<HTMLElement>('[role="radio"][tabindex="0"]')?.focus({ preventScroll: true });
  };
  return { upNextItem, rowRefs, scrollToItem };
}

/**
 * The mode switch and, in list rating, the layered Next line under it:
 * this section's Up next first, then the hidden-by-filter note, then the
 * next section with unrated items, then all-rated.
 */
export function MobileRatingHeader({
  ratingSwitch,
  inlineRating,
  upNextItem,
  onUpNext,
}: {
  ratingSwitch: MobileRatingListProps;
  inlineRating: MobileRatingListProps | undefined;
  upNextItem: { id: string; label: string } | undefined;
  onUpNext: (itemId: string) => void;
}) {
  return (
    <div className="px-2 pt-2">
      <SegmentedControl
        size="md"
        ariaLabel={m.editor_rating_mode_aria()}
        className="flex w-full [&>button]:min-h-11 [&>button]:touch-manipulation"
        options={[
          { value: "inline", label: m.editor_rating_mode_list() },
          { value: "speed", label: m.editor_rating_mode_speed() },
        ]}
        value={ratingSwitch.mode}
        onChange={(value) => ratingSwitch.onModeChange(value === "inline" ? "inline" : "speed")}
      />
      {inlineRating && (
        <div className="pt-2 text-[13px]">
          {upNextItem ? (
            <button
              type="button"
              onClick={() => onUpNext(upNextItem.id)}
              className="min-h-11 w-full touch-manipulation rounded-lg border border-ih-border bg-ih-bg-card px-3 text-left font-bold text-ih-primary-text"
            >
              {m.editor_inline_up_next_item({ label: upNextItem.label })}
            </button>
          ) : inlineRating.sectionHasHiddenUnrated ? (
            <p className="px-1 py-2 text-ih-fg-3">{m.editor_inline_hidden_unrated()}</p>
          ) : inlineRating.nextSection ? (
            <button
              type="button"
              onClick={inlineRating.nextSection.onOpen}
              className="min-h-11 w-full touch-manipulation rounded-lg border border-ih-border bg-ih-bg-card px-3 text-left font-bold text-ih-primary-text"
            >
              {m.editor_inline_next_section({ section: inlineRating.nextSection.title, count: inlineRating.nextSection.unrated })}
            </button>
          ) : inlineRating.allRated ? (
            <p className="px-1 py-2 font-bold text-ih-fg-2">{m.editor_speedmode_all_rated()}</p>
          ) : null}
        </div>
      )}
    </div>
  );
}

/**
 * One row's rating levels in list rating: full words wrapping (never an
 * abbreviation), each tile a 56px touch target so a gloved tap lands on
 * one level of one row. A custom item's group is outlined and badged, as
 * in Speed Mode, because inspectors tap by position. Levels are the
 * template ratingSystem, or the item's override words resolved against
 * it — the same resolver as the item editor and Speed Mode, so a word
 * means the same in every row.
 */
export function InlineRatingRow({
  inlineRating,
  item,
  rating,
}: {
  inlineRating: MobileRatingListProps;
  item: { id: string; label: string } & ItemRatingWords;
  rating: unknown;
}) {
  const levels = resolveItemLevels(inlineRating.levels, item);
  const custom = hasRatingCustom(item);
  return (
    <div className="px-3 pb-3">
      <div className={custom ? "rounded-xl border-2 border-ih-primary/60 bg-ih-primary-tint/40 p-2" : undefined}>
        <RatingSegment
          ratings={levels.map((level): RatingOption => ({
            value: level.id,
            label: level.label ?? level.name ?? level.id,
            tone: ratingToneForSeverity(level.severity),
          }))}
          value={findRatingLevel(levels, typeof rating === "string" ? rating : null)?.id ?? null}
          onChange={(next) => inlineRating.onRate(item.id, next)}
          size="touch"
          ariaLabel={m.editor_inline_rating_aria({ label: item.label })}
          className="grid grid-cols-[repeat(auto-fit,minmax(6rem,1fr))] gap-2"
        />
        {custom && (
          <p className="mt-2 text-[11px] font-bold text-ih-fg-3">{m.editor_item_custom_badge()}</p>
        )}
      </div>
      {inlineRating.renderItemExtra?.(item.id)}
    </div>
  );
}
