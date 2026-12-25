import type { EditorRatingLevel } from "../../shared/rating-levels";
import { RatingSegment, type RatingOption, type RatingTone } from "../editor-shared/RatingSegment";
import { m } from "../../i18n";

/* Severity → RatingSegment tone. `good`/`marginal`/`significant` map to the
 * ok/warn/bad tone tokens (readable in direct sunlight per field eval
 * FE/C-14a); any other severity — including the pre-migration `minor` tier's
 * inverse-fill treatment, or an absent severity — falls back to `neutral`,
 * mirroring the old SEVERITY_STYLES[r.severity ?? "minor"] ?? .minor default. */
const SEVERITY_TONE: Record<string, RatingTone> = {
  good: "ok",
  marginal: "warn",
  significant: "bad",
};

function toneFor(severity: string | undefined): RatingTone {
  return SEVERITY_TONE[severity ?? ""] ?? "neutral";
}

export interface RatingButtonRowProps {
  levels: EditorRatingLevel[];
  activeLevel: EditorRatingLevel | null | undefined;
  onRating: (rating: string) => void;
}

/* Rating buttons — driven by the rating system's levels (C-14a). Delegates to
   the shared RatingSegment radiogroup (consolidates the hand-rolled tile
   copies across RatingButtonRow/BatchActionBar/SpeedMode). Same rating
   `value`s (level `id`) and `onRating` callback as before; now carries
   radiogroup a11y semantics (role="radio"/aria-checked + roving tabindex +
   Arrow/Home/End key support) in place of the former plain-button +
   aria-pressed markup. */
export function RatingButtonRow({ levels, activeLevel, onRating }: RatingButtonRowProps) {
  const ratings: RatingOption[] = levels.map((r, idx) => {
    const full = r.label ?? r.name ?? r.id;
    return {
      value: r.id,
      label: full,
      shortLabel: r.abbreviation ?? full,
      tone: toneFor(r.severity),
      hint: String(idx + 1),
    };
  });

  return (
    // FE-4 — gap-3 (12px) between rating buttons: adjacent mis-taps were the
    // top field complaint. The grid keeps its 7rem minimum at EVERY width
    // and wraps instead of squeezing: a tile is therefore always wide
    // enough for the full label ("Satisfactory", "Not Inspected") on
    // desktop and phone alike, never the abbreviation. The old `sm:flex
    // sm:flex-nowrap` row forced five tiles into whatever width the
    // editor column had — in a narrow drawer each tile fell under
    // RatingSegment's 6.5rem full-label threshold and the desktop showed
    // abbreviations. That threshold is unchanged: it is what keeps a
    // tile that somehow ends up narrow from painting its label over its
    // neighbour, and the wrapping grid is what keeps tiles from ending
    // up narrow in the first place.
    <div data-shortcut-scope>
      <RatingSegment
        ratings={ratings}
        value={activeLevel?.id ?? null}
        onChange={onRating}
        ariaLabel={m.editor_rating_aria()}
        className="grid grid-cols-[repeat(auto-fit,minmax(7rem,1fr))] gap-3"
      />
    </div>
  );
}
