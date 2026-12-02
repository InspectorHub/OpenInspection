import React, { useState } from "react";
import { Button } from "@core/shared-ui";
import { RatingSegment, type RatingOption, type RatingTone } from "../editor-shared/RatingSegment";
import { ConfirmDialog } from "../ConfirmDialog";
import { m } from "../../i18n";
import { safeCssColor } from "../../lib/readable-text";

/** One level the batch bar offers, with its per-selection severity. */
export interface BatchBarLevel {
  id: string;
  label?: string;
  severity?: string;
  isDefect?: boolean;
  /** How many of the selected items count this level as defect. */
  defectCount?: number;
}

interface BatchActionBarProps {
  count: number;
  ratingLevels: BatchBarLevel[];
  getRatingColor: (id: string) => string;
  onSelectAll: () => void;
  onClear: () => void;
  onSetRating: (levelId: string) => void;
  onExit: () => void;
  /**
   * Rating-model scheme v11.6, §2 — the intersection is smaller than the
   * full set: the bar says so, or the missing buttons look like a bug.
   */
  ratingNote?: string;
  /**
   * Rating-model scheme v11.6, §2 — the intersection is empty: batch
   * rating is disabled and the bar states the reason.
   */
  emptyReason?: string;
}

/**
 * Consolidated batch-mode action bar (D5).
 * Renders a full-width bottom bar when the user has one or more items
 * selected in batch mode. Contains: selected count, Select all / Clear,
 * rating buttons (up to 5 levels), and an Exit button.
 *
 * The per-rating background colour comes from getRatingColor(level.id) which
 * returns a dynamic CSS colour string derived from tenant config — this is the
 * only inline style in the component and is intentional (dynamic data, not a
 * static token violation).
 *
 * Rating-model scheme v11.6, §2 — the buttons show only the levels the
 * selected items share, each in the most severe tone among the selected
 * items (defect wins). A level that counts as defect for any selected item
 * asks first: the confirmation names how many items count as defect, not
 * the selected total.
 */
export function BatchActionBar({
  count,
  ratingLevels,
  getRatingColor,
  onSelectAll,
  onClear,
  onSetRating,
  onExit,
  ratingNote,
  emptyReason,
}: BatchActionBarProps) {
  // A level that counts as defect for any selected item confirms before it
  // applies — the confirmation names the defect-counted items, not the
  // selected total.
  const [confirmLevel, setConfirmLevel] = useState<BatchBarLevel | null>(null);

  // Numbered tiles, coloured per-tenant via getRatingColor — `color` wins over
  // the (unused) tone token on every tile, unconditionally, mirroring the
  // former always-on inline `style={{ background: getRatingColor(...) }}`.
  // The tone still matters: a level with no data colour of its own (a custom
  // word) renders in its most-severe tone, defect first.
  const toneFor = (level: BatchBarLevel): RatingTone => {
    if (level.isDefect === true || level.severity === "significant") return "bad";
    if (level.severity === "marginal") return "warn";
    if (level.severity === "good") return "ok";
    return "neutral";
  };
  const batchRatings: RatingOption[] = ratingLevels.map((level, idx) => ({
    value: level.id,
    label: String(idx + 1),
    tone: toneFor(level),
    color: safeCssColor(getRatingColor(level.id)) ?? undefined,
  }));
  const requestRating = (levelId: string) => {
    const level = ratingLevels.find((l) => l.id === levelId);
    if (!level) return;
    if ((level.defectCount ?? 0) > 0) {
      setConfirmLevel(level);
      return;
    }
    onSetRating(levelId);
  };

  return (
    <div className="flex items-center gap-2 bg-ih-bg-card border-t border-ih-border px-4 py-2">
      {/* Selected count */}
      <span
        data-testid="batch-count"
        className="text-[11px] font-bold text-ih-fg-2 whitespace-nowrap"
      >
        {m.editor_batch_selected_count({ count })}
      </span>

      <div className="w-px h-4 bg-ih-border flex-shrink-0" aria-hidden="true" />

      {/* Select all / Clear */}
      <Button variant="link" size="sm" onClick={onSelectAll}>
        {m.editor_batch_select_all()}
      </Button>
      <Button variant="link" size="sm" onClick={onClear}>
        {m.common_clear()}
      </Button>

      <div className="w-px h-4 bg-ih-border flex-shrink-0" aria-hidden="true" />

      {/* Rating buttons — dynamic per-tenant colour via RatingSegment's
          per-option `color` override (wins over the tone token, applies
          regardless of selection — same pattern as the former inline style). */}
      <RatingSegment
        ratings={batchRatings}
        value={null}
        onChange={requestRating}
        size="sm"
        ariaLabel={m.editor_batch_set_rating_aria()}
        disabled={emptyReason !== undefined}
      />

      {/* The intersection note, and the empty-intersection reason. */}
      {ratingNote && (
        <span data-testid="batch-rating-note" className="text-[11px] text-ih-fg-3 whitespace-nowrap">
          {ratingNote}
        </span>
      )}
      {emptyReason && (
        <span data-testid="batch-empty-reason" className="text-[11px] font-bold text-ih-fg-3 whitespace-nowrap">
          {emptyReason}
        </span>
      )}

      {/* Exit batch mode */}
      <Button variant="ghost" size="sm" onClick={onExit} className="ml-auto">
        {m.editor_batch_exit()}
      </Button>

      <ConfirmDialog
        open={confirmLevel !== null}
        title={m.editor_batch_defect_confirm_title()}
        message={confirmLevel ? m.editor_batch_defect_confirm_message({ defectCount: confirmLevel.defectCount ?? 0, selected: count }) : ""}
        confirmLabel={m.editor_batch_defect_confirm_apply()}
        tone="danger"
        onConfirm={() => {
          if (confirmLevel) onSetRating(confirmLevel.id);
          setConfirmLevel(null);
        }}
        onCancel={() => setConfirmLevel(null)}
      />
    </div>
  );
}
