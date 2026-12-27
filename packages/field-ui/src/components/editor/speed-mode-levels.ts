/* B-18 — the old hardcoded SAT/MON/DEF buttons emitted ids the route's
 * `ratingLevels.findIndex(l => l.id === rating)` could never match, so
 * TAPPING a rating in Speed Mode was a silent no-op (only keyboard worked).
 * Buttons now render from the inspection's actual levels; this fallback
 * mirrors the server's fallback ids for the no-levels edge. */
export const SPEED_FALLBACK_LEVELS: Array<{ id: string; label?: string; name?: string; abbreviation?: string; severity?: string }> = [
  { id: "Satisfactory", label: "Satisfactory", severity: "good" },
  { id: "Monitor", label: "Monitor", severity: "marginal" },
  { id: "Defect", label: "Defect", severity: "significant" },
  { id: "Not Inspected", label: "N/I", severity: "minor" },
  { id: "Not Present", label: "N/P", severity: "minor" },
];

export function ratingButtonClass(severity: string | undefined, isActive: boolean): string {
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
