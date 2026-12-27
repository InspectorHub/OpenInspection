import { useState, useEffect, useCallback, useRef, type ReactNode } from 'react';
import { Icon, Button, useDialogBehavior, useLayer } from '@core/shared-ui';
import { usePointerGesture } from '../../hooks/usePointerGesture';
import { MobileBottomDrawer } from '../MobileBottomDrawer';
import { SpeedModeUndoToast } from './SpeedModeUndoToast';
import { SpeedModeInlineArea, type SpeedInlineDefect } from './SpeedModeInlineArea';
import type { SpeedPause } from '../../hooks/useSpeedRating';
import type { CustomDefectCategory } from '../../shared/custom-defects';
import type { DefectTrade } from '../../shared/defect-fields';
import { shouldShowSpeedModeCoach, markSpeedModeCoached } from '../../shared/speedmode-coach';
import { ratingUndoMessage } from '../editor-shared/rating-undo';
import { m } from "../../i18n";

/** The touch Prev and Next buttons: at least 44px high, and no double-tap zoom delay. */
const TOUCH_NAV = "min-h-11 touch-manipulation";

interface JumpToSection {
  id: string;
  title?: string;
  name?: string;
  items?: Array<{ id: string; label?: string; name?: string }>;
}

interface SpeedModeProps {
  item: { id: string; label: string; type: string } | null;
  sectionTitle: string;
  result: Record<string, unknown>;
  onRating: (rating: string) => void;
  onPrev: () => void;
  onNext: () => void;
  onExit: () => void;
  currentIndex: number;
  totalCount: number;
  // New optional props for gestures + jump-to
  onNextItem?: () => void;
  onPrevItem?: () => void;
  onJumpTo?: (sectionId: string, itemId: string) => void;
  /**
   * #493 — the section the current item belongs to. With `onJumpTo`, the
   * "Add note / photo" button drops out of Speed Mode into the item editor
   * at this item (notes, defects and photos all live there).
   */
  sectionId?: string;
  ratingLevels?: Array<{ id: string; label?: string; name?: string; abbreviation?: string; severity?: string }>;
  sections?: JumpToSection[];
  /**
   * A touch layout (phone, tablet): the overlay uses the dynamic viewport and the safe area, and the rating
   * tiles become a bottom row of 56px targets within thumb reach. Off on desktop, whose markup is unchanged.
   */
  touch?: boolean;
  /**
   * Whether a rating tap also calls `onNext`. Default true. A host whose rating handler already takes the rated
   * item out of the queue (so the cursor already points at the next one) passes false; calling `onNext` as well
   * would skip an item.
   */
  advanceOnRate?: boolean;
  /**
   * Reverts a rating by item id. When given, the Undo toast survives the item change a rating causes and reverts
   * the item that was rated; without it Undo calls `onRating` with the previous value for the item on screen and
   * is cleared as soon as that item changes.
   */
  onUndoRating?: (itemId: string, previous: string | null) => void;
  /**
   * Every item is rated. The overlay stays up, showing "all rated" in place of the tiles, so the last rating can
   * still be undone from its toast; `item` is then the item that was rated last.
   */
  finished?: boolean;
  /**
   * The Undo toast's state, held by the host. Given, the toast survives this component being remounted (a
   * rotation across a layout breakpoint moves Speed mode to another tree); absent, it is kept in here.
   */
  pendingUndo?: SpeedUndo | null;
  onPendingUndoChange?: (undo: SpeedUndo | null) => void;
  /**
   * Rating-model scheme v11.6, §2 — this item carries its own rating words:
   * the button row gets a group-level visual distinction (outline + tint),
   * not just a badge, because inspectors tap by position.
   */
  isCustom?: boolean;
  /**
   * Rating-model scheme v11.6, §3 — the pause: a defect or monitor rating
   * stopped the queue on this item and the inline area is up.
   */
  paused?: SpeedPause | null;
  onContinue?: () => void;
  onSkip?: () => void;
  onIgnore?: () => void;
  onCollapseForm?: () => void;
  onExpandForm?: () => void;
  /** Field-authored custom defects already on this item (defect area rows). */
  customDefects?: SpeedInlineDefect[];
  /** `drivesSummary` marks the categories the defect form badges "In summary". */
  defectCategories?: Array<{ id: string; name: string; drivesSummary?: boolean }>;
  onAddCustomDefect?: (input: { title: string; comment: string; category: CustomDefectCategory; trade?: DefectTrade | null }) => void;
  onToggleCustomDefect?: (customId: string, included: boolean) => void;
  onAddDefectPhoto?: (target: { kind: "canned" | "custom"; id: string }) => void; onAddDefectPhotoCamera?: (target: { kind: "canned" | "custom"; id: string }) => void; onReuseDefectPhoto?: (target: { kind: "canned" | "custom"; id: string }) => void;
  photoUploading?: boolean;
  onNotesChange?: (notes: string) => void;
  onNotesCommit?: (notes: string) => void;
  /** A defect comment already exists: the inline [Ignore] hides. */
  hasDefectComment?: boolean;
  /** The leave-defect prompt for this item (Defect → non-defect with an
   *  included defect comment). */
  leavePrompt?: boolean;
  onKeepDefectComment?: () => void;
  onExcludeDefectComment?: () => void;
  /**
   * Rating-model scheme v11.6, §4 — the summary count, rendered inside
   * Speed Mode (the header bar sits under this overlay). The host passes
   * the shared count bar; tapping a row jumps out of Speed Mode.
   */
  summaryBar?: ReactNode;
  /**
   * The pause area, built by the host. The editor builds one area for both
   * quick-rating surfaces (this overlay and the mobile checklist's inline
   * rows) so the defect form, photo entry and exits cannot drift apart;
   * a host that does not pass it gets the area built from the pause props
   * below, as before.
   */
  pauseArea?: ReactNode;
}

export interface SpeedUndo { message: string; onUndo: () => void; keep?: boolean }

/* B-18 — the old hardcoded SAT/MON/DEF buttons emitted ids the route's
 * `ratingLevels.findIndex(l => l.id === rating)` could never match, so
 * TAPPING a rating in Speed Mode was a silent no-op (only keyboard worked).
 * Buttons now render from the inspection's actual levels; this fallback
 * mirrors the server's fallback ids for the no-levels edge. */
const SPEED_FALLBACK_LEVELS: Array<{ id: string; label?: string; name?: string; abbreviation?: string; severity?: string }> = [
  { id: "Satisfactory", label: "Satisfactory", severity: "good" },
  { id: "Monitor", label: "Monitor", severity: "marginal" },
  { id: "Defect", label: "Defect", severity: "significant" },
  { id: "Not Inspected", label: "N/I", severity: "minor" },
  { id: "Not Present", label: "N/P", severity: "minor" },
];

function ratingButtonClass(severity: string | undefined, isActive: boolean): string {
  if (!isActive) {
    return "bg-ih-bg-muted text-ih-fg-2 hover:bg-ih-border border border-ih-border";
  }
  switch (severity) {
    case "good":        return "bg-ih-ok text-ih-fg-inverse ring-4 ring-ih-ok/50";
    case "marginal":    return "bg-ih-watch text-ih-fg-inverse ring-4 ring-ih-watch/50";
    case "significant": return "bg-ih-bad text-ih-fg-inverse ring-4 ring-ih-bad/50";
    default:            return "bg-ih-bg-inverse text-ih-fg-inverse ring-4 ring-ih-fg-4/30";
  }
}

export function SpeedMode({
  item,
  sectionTitle,
  result,
  onRating,
  onPrev,
  onNext,
  onExit,
  currentIndex,
  totalCount,
  onNextItem,
  onPrevItem,
  onJumpTo,
  sectionId,
  ratingLevels,
  sections,
  touch = false,
  advanceOnRate = true,
  onUndoRating,
  finished = false,
  pendingUndo: hostUndo,
  onPendingUndoChange,
  isCustom = false,
  paused,
  onContinue,
  onSkip,
  onIgnore,
  onCollapseForm,
  onExpandForm,
  customDefects,
  defectCategories,
  onAddCustomDefect,
  onToggleCustomDefect,
  onAddDefectPhoto, onAddDefectPhotoCamera, onReuseDefectPhoto,
  photoUploading,
  onNotesChange,
  onNotesCommit,
  hasDefectComment = false,
  leavePrompt = false,
  onKeepDefectComment,
  onExcludeDefectComment,
  summaryBar,
  pauseArea,
}: SpeedModeProps) {
  const [showJumpTo, setShowJumpTo] = useState(false);
  const [ownUndo, setOwnUndo] = useState<SpeedUndo | null>(null);
  const hosted = onPendingUndoChange !== undefined;
  const pendingUndo = hosted ? (hostUndo ?? null) : ownUndo;
  const setPendingUndo = hosted ? onPendingUndoChange : setOwnUndo;
  const undoRef = useRef(pendingUndo);
  undoRef.current = pendingUndo;

  // IA-17 — one-time coach mark on first Speed Mode entry (device-level).
  // Read in an effect (not the initializer) so SSR markup stays stable.
  const [showCoach, setShowCoach] = useState(false);
  useEffect(() => {
    if (shouldShowSpeedModeCoach()) setShowCoach(true);
  }, []);
  const dismissCoach = useCallback(() => {
    setShowCoach(false);
    markSpeedModeCoached();
  }, []);
  // Any keypress while the coach is up dismisses it (the key still does its
  // normal job — we only listen, never swallow).
  useEffect(() => {
    if (!showCoach) return;
    window.addEventListener('keydown', dismissCoach);
    return () => window.removeEventListener('keydown', dismissCoach);
  }, [showCoach, dismissCoach]);

  const gesture = usePointerGesture({
    onSwipeLeft:  () => onNextItem?.(),
    onSwipeRight: () => onPrevItem?.(),
    onLongPress:  () => setShowJumpTo(true),
  });

  // Clear pending undo whenever the active item changes
  useEffect(() => {
    if (undoRef.current && !undoRef.current.keep) setPendingUndo(null);
  }, [item?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // The shared dialog behaviour: it joins the layer stack for Escape and scroll lock (so a dialog opened
  // from here sits above and Escape closes only the top layer), moves focus into the overlay on open and
  // hands it back to the control that opened it on close. Tab is NOT wrapped on keydown: Tab / Shift+Tab are
  // Speed Mode's next/prev shortcuts (useKeyboard), so focus is contained instead (trapTab: false).
  const rootRef = useRef<HTMLDivElement>(null);
  useDialogBehavior(!!item, onExit, rootRef, rootRef, { trapTab: false });

  // Rating-model scheme v11.6, §3 — the pause belongs to the item on
  // screen; a stale pause for another item never renders its area.
  const pausedForItem = paused && item && paused.itemId === item.id ? paused : null;
  // Escape collapses the inline form only — the layer sits above Speed
  // Mode's own dialog layer, so a first Escape collapses and a second one
  // exits. No layer while the form is collapsed: Escape exits as before.
  useLayer(pausedForItem?.formOpen === true, { onEscape: () => onCollapseForm?.() });

  // Rating-model scheme v11.6, §3 — [Continue] is the default button:
  // Enter advances while paused, unless focus is in a field (where Enter
  // types) or on a button (which handles Enter itself). Stopping
  // propagation keeps the window-level hotkey from opening the editor.
  const onRootKeyDown = (e: React.KeyboardEvent) => {
    if (!pausedForItem || e.key !== "Enter") return;
    const target = e.target as HTMLElement;
    const tag = target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable) return;
    if (target.closest("button")) return;
    e.preventDefault();
    e.stopPropagation();
    onContinue?.();
  };

  if (!item) return null;

  const levels = ratingLevels && ratingLevels.length > 0 ? ratingLevels : SPEED_FALLBACK_LEVELS;

  const handleRatingWithUndo = (newRating: string) => {
    // An empty string (an old document's cleared rating) is no rating: undo must write null, not ''.
    const prevRating: string | null = (result?.rating as string | null) || null;
    onRating(newRating);

    const message = ratingUndoMessage(levels, newRating, prevRating);
    const ratedId = item.id;
    setPendingUndo({
      message,
      keep: onUndoRating !== undefined,
      onUndo: () => {
        if (onUndoRating) onUndoRating(ratedId, prevRating);
        else onRating((prevRating ?? '') as string);
      },
    });
  };

  // The host-built pause area wins; without one, build it from the pause
  // props (the pre-existing host contract).
  const shownPauseArea = pauseArea ?? (pausedForItem && onAddCustomDefect && onContinue && onSkip && onIgnore && onCollapseForm && onExpandForm && onNotesChange && onNotesCommit ? (
    <SpeedModeInlineArea
      key={item.id}
      itemId={item.id}
      kind={pausedForItem.kind}
      formOpen={pausedForItem.formOpen}
      customDefects={customDefects ?? []}
      defectCategories={defectCategories}
      onAddCustomDefect={onAddCustomDefect}
      onToggleCustomDefect={onToggleCustomDefect}
      onAddDefectPhoto={onAddDefectPhoto} onAddDefectPhotoCamera={onAddDefectPhotoCamera} onReuseDefectPhoto={onReuseDefectPhoto}
      photoUploading={photoUploading}
      notes={typeof result.notes === "string" ? (result.notes as string) : ""}
      onNotesChange={onNotesChange}
      onNotesCommit={onNotesCommit}
      hasDefectComment={hasDefectComment}
      leavePrompt={leavePrompt}
      onKeepDefectComment={onKeepDefectComment}
      onExcludeDefectComment={onExcludeDefectComment}
      onContinue={onContinue}
      onSkip={onSkip}
      onIgnore={onIgnore}
      onExpandForm={onExpandForm}
    />
  ) : null);

  const tiles = levels.map((r, idx) => {
    const label = r.label ?? r.name ?? r.id;
    return (
      <button
        key={r.id}
        onClick={() => { handleRatingWithUndo(r.id); if (advanceOnRate) onNext(); }}
        className={`${touch ? "flex-1 min-w-[5.5rem] min-h-14 touch-manipulation break-words px-1" : "w-20 h-20"} rounded-xl text-sm font-bold transition-all ${ratingButtonClass(r.severity, result.rating === r.id)}`}
      >
        {(r.abbreviation ?? label).split(" ")[0]}
        <span className="block text-[10px] opacity-50 mt-1">{idx + 1}</span>
      </button>
    );
  });

  return (
    // The overlay root is a focusable dialog (role="dialog", tabIndex={-1}) that owns Enter-to-advance; the
    // handler belongs here, not on a child, because focus must stay on the rating row while the inline area
    // is open (§3).
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={m.editor_speedmode_aria_label()}
      tabIndex={-1}
      onKeyDown={onRootKeyDown}
      // Focus now lives in the dialog, so the single-key shortcuts (0 clear, N not applicable, P photo) must be
      // allowed from it; they are otherwise scoped to <body> and data-shortcut-scope containers.
      data-shortcut-scope=""
      style={{ outline: 'none' }}
      className={`fixed inset-0 z-[100] bg-ih-bg-card flex flex-col${touch ? " h-dvh pt-[env(safe-area-inset-top)] pb-[max(1rem,env(safe-area-inset-bottom))]" : ""}`}
    >
      {/* Top bar */}
      <div className={`h-12 flex items-center justify-between px-4 border-b border-ih-border${touch ? " gap-2 shrink-0" : ""}`}>
        <span className={`text-[12px] text-ih-fg-3 font-bold uppercase tracking-wide${touch ? " truncate min-w-0" : ""}`}>{sectionTitle}</span>
        <span className="flex items-center gap-2 shrink-0">
          <span className={`text-[12px] text-ih-fg-3 font-mono${touch ? " shrink-0" : ""}`}>{finished ? "" : `${currentIndex + 1} / ${totalCount}`}</span>
          {summaryBar}
          <Button variant="ghost" size="sm" onClick={onExit} className={touch ? "min-h-11 shrink-0 touch-manipulation" : undefined}>{m.editor_speedmode_exit()}</Button>
        </span>
      </div>

      {/* Item — gesture surface wraps the title/status area, NOT the rating buttons */}
      <div className={`flex-1 flex flex-col items-center justify-center ${touch ? "min-h-0 min-w-0 px-4 overflow-y-auto" : "px-8"}`}>
        <div
          className="touch-none select-none w-full flex flex-col items-center pb-6"
          {...gesture}
        >
          <h2 className={`text-2xl font-bold text-ih-fg-1 mb-2 text-center${touch ? " min-w-0 max-w-full line-clamp-2 break-words" : ""}`}>{finished ? m.editor_speedmode_all_rated() : item.label}</h2>
          {!finished && (
            <p className="text-[11px] text-ih-fg-3 uppercase tracking-wide">
              {m.editor_speedmode_gesture_hint()}
            </p>
          )}
        </div>

        {/* Large rating buttons (kept outside gesture surface so taps fire cleanly).
            Rating-model scheme v11.6, §2 — a custom item's button row is a
            visually distinct group (outline + tint), not just a badge. */}
        {!touch && !finished && (
          <div className={isCustom ? "rounded-xl border-2 border-ih-primary/60 bg-ih-primary-tint/40 p-2" : undefined}>
            <div className="flex gap-3 flex-wrap justify-center">{tiles}</div>
            {isCustom && (
              <p data-testid="speedmode-custom-badge" className="mt-2 text-center text-[11px] font-bold text-ih-fg-3">{m.editor_item_custom_badge()}</p>
            )}
          </div>
        )}

        {/* Rating-model scheme v11.6, §3 — the inline pause area: the
            defect area (note + photo) or the notes area, with its three
            exits. It sits between the rating row and the nav so Tab from a
            tile reaches its first field. */}
        {pausedForItem && !finished && shownPauseArea && (
          <div className={`w-full flex justify-center ${touch ? "mt-3 px-1" : "mt-6"}`}>
            {shownPauseArea}
          </div>
        )}

        {/* Nav */}
        {!finished && <div className={`flex gap-4 ${touch ? "mt-2" : "mt-8"}`}>
          <Button variant="secondary" onClick={onPrev} disabled={currentIndex === 0} className={touch ? TOUCH_NAV : undefined} icon={<Icon name="chevL" size={16} />}>{m.editor_speedmode_prev()}</Button>
          <Button variant="secondary" onClick={onNext} disabled={currentIndex >= totalCount - 1} className={touch ? TOUCH_NAV : undefined}>{m.common_next()} <Icon name="chevR" size={16} /></Button>
        </div>}
        {/* #493 — one tap out of Speed Mode into the item editor at this item,
            where notes, canned defects and photos all live. Speed Mode's own
            overlay only carries the pause form; anything else needs the item. */}
        {!finished && onJumpTo && sectionId && (
          <div className={touch ? "mt-3" : "mt-4"}>
            <Button
              variant="secondary"
              onClick={() => onJumpTo(sectionId, item.id)}
              className={touch ? TOUCH_NAV : undefined}
            >
              {m.editor_speedmode_add_note_photo()}
            </Button>
          </div>
        )}
      </div>

      {/* Touch: the Undo toast takes its own row ABOVE the tiles, so a tap meant for a tile cannot land on Undo. */}
      {touch && (
        <SpeedModeUndoToast pending={pendingUndo} onDismiss={() => setPendingUndo(null)} placement="inline" />
      )}

      {/* Touch: the rating row sits at the bottom, in thumb reach, outside the gesture surface */}
      {touch && !finished && (
        <div data-testid="speedmode-ratings" className={`flex flex-wrap gap-2 px-4 pt-3 shrink-0${isCustom ? " rounded-xl border-2 border-ih-primary/60 bg-ih-primary-tint/40" : ""}`}>
          {tiles}
        </div>
      )}
      {touch && !finished && isCustom && (
        <p data-testid="speedmode-custom-badge" className="mt-1 px-4 text-[11px] font-bold text-ih-fg-3">{m.editor_item_custom_badge()}</p>
      )}

      {/* Footer */}
      {!touch && <div className="h-10 flex items-center justify-center text-[11px] text-ih-fg-3 border-t border-ih-border">
        {m.editor_speedmode_footer_press()} <kbd className="mx-1 px-1.5 py-0.5 bg-ih-bg-muted rounded text-[10px] font-mono border border-ih-border">Z</kbd> {m.editor_speedmode_footer_or()} <kbd className="mx-1 px-1.5 py-0.5 bg-ih-bg-muted rounded text-[10px] font-mono border border-ih-border">Esc</kbd> {m.editor_speedmode_footer_exit()}
      </div>}

      {/* IA-17 — first-run coach mark: tap anywhere (or press any key) to dismiss */}
      {showCoach && (
        <div
          className="absolute inset-0 z-10 bg-ih-backdrop flex items-center justify-center cursor-pointer"
          onPointerDown={dismissCoach}
          data-testid="speedmode-coach"
          role="status"
          aria-label={m.editor_speedmode_coach_aria()}
        >
          <div className="mx-6 max-w-sm rounded-xl border border-ih-border bg-ih-bg-card px-6 py-5 text-ih-fg-2 shadow-ih-popover">
            <h3 className="text-[15px] font-bold text-ih-fg-1 mb-3">{m.editor_speedmode_coach_title()}</h3>
            <ul className="space-y-2 text-[13px]">
              <li className="flex items-center gap-3">
                <kbd className="px-1.5 py-0.5 bg-ih-bg-muted rounded text-[11px] font-mono border border-ih-border shrink-0">1–5</kbd>
                <span>{m.editor_speedmode_coach_rate()}</span>
              </li>
              <li className="flex items-center gap-3">
                <span className="text-[16px] shrink-0" aria-hidden="true">⇄</span>
                <span>{m.editor_speedmode_coach_swipe()}</span>
              </li>
              <li className="flex items-center gap-3">
                <span className="text-[16px] shrink-0" aria-hidden="true">⊙</span>
                <span>{m.editor_speedmode_coach_longpress()}</span>
              </li>
            </ul>
            <p className="mt-4 text-[11px] text-ih-fg-3">{m.editor_speedmode_coach_start()}</p>
          </div>
        </div>
      )}

      {/* Undo toast (touch layouts render theirs inline, above the tiles) */}
      {!touch && (
        <SpeedModeUndoToast
          pending={pendingUndo}
          onDismiss={() => setPendingUndo(null)}
        />
      )}

      {/* Jump-to drawer */}
      <MobileBottomDrawer
        open={showJumpTo}
        onClose={() => setShowJumpTo(false)}
        title={m.editor_speedmode_jumpto_title()}
        heightFraction={0.85}
      >
        <div className="p-2 text-[13px]">
          {sections && sections.length > 0 ? (
            sections.map((sec) => {
              const secTitle = sec.title || sec.name || sec.id;
              const items = sec.items || [];
              return (
                <div key={sec.id} className="mb-3">
                  <div className="px-2 py-1 text-[11px] uppercase tracking-wide font-bold text-ih-fg-3">
                    {secTitle}
                  </div>
                  {items.length === 0 ? (
                    <div className="px-3 py-1 text-[12px] text-ih-fg-3 italic">{m.editor_speedmode_no_items()}</div>
                  ) : (
                    <ul>
                      {items.map((it) => {
                        const itLabel = it.label || it.name || it.id;
                        const isActive = it.id === item.id;
                        return (
                          <li key={it.id}>
                            <button
                              onClick={() => {
                                onJumpTo?.(sec.id, it.id);
                                setShowJumpTo(false);
                              }}
                              className={`w-full text-left px-3 py-2 rounded hover:bg-ih-bg-muted ${
                                isActive ? 'bg-ih-bg-muted font-bold text-ih-primary-text' : 'text-ih-fg-1'
                              }`}
                            >
                              {itLabel}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              );
            })
          ) : (
            <div className="p-4 text-ih-fg-3 italic">
              {m.editor_speedmode_sections_unavailable()}
            </div>
          )}
        </div>
      </MobileBottomDrawer>
    </div>
  );
}
