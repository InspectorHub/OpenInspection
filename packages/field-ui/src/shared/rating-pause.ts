/**
 * Whether rating a level pauses for a note — the one decision every
 * quick-rating surface shares (Speed Mode's queue and the mobile
 * checklist's inline rows). Split out of rating-levels.ts for the
 * file-size ratchet; rating-levels re-exports both names.
 */
import type { EditorRatingLevel } from './rating-levels';

/**
 * §3 — is a level a Monitor (a pausing non-defect level)? The Monitor
 * ignore (`monitorPauseDismissed`) only applies to these: a defect level
 * always pauses, a plain level never does.
 */
export function isMonitorLevel(level: EditorRatingLevel | undefined): level is EditorRatingLevel {
  return (
    level !== undefined &&
    level.isDefect !== true &&
    level.severity !== 'significant' &&
    level.pausesAdvance === true
  );
}

/**
 * §3 — does rating this level pause for a note, and which kind? One
 * decision for every quick-rating surface: Speed Mode's queue and the
 * mobile checklist's inline rows both stop on a defect or monitor level
 * and expand the same inline area, unless the inspector already ignored
 * that pause for this item (`defectPromptDismissed` /
 * `monitorPauseDismissed`, persisted per item). A plain level never
 * pauses. Returns null when the rating just lands.
 */
export function ratingPauseKind(
  level: EditorRatingLevel | undefined,
  result: Record<string, unknown> | undefined,
): 'defect' | 'monitor' | null {
  if (!level) return null;
  const isDefect = level.isDefect === true || level.severity === 'significant';
  if (isDefect) return result?.defectPromptDismissed === true ? null : 'defect';
  if (isMonitorLevel(level)) return result?.monitorPauseDismissed === true ? null : 'monitor';
  return null;
}
