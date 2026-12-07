import { formatTime } from "@core/field-ui/shared/format";

/**
 * The time of a schedule collision, for the warning that names it (#511).
 *
 * An address alone does not let the inspector judge whether the overlap is
 * real. The stored instant is the authority when the row has one; otherwise
 * the time on the row's stored date; otherwise nothing — a warning that
 * cannot name a time shows the address alone rather than a guessed one.
 */
export function conflictTimeRange(
    conflict: { startMs: number | null; endMs: number | null; date: string },
    opts: { locale: string; timeZone: string },
): string | null {
    // A date-only row ("2026-06-08") parses as midnight, which is not a time
    // anyone set — only fall back to the date string when it carries one.
    const dateCarriesTime = conflict.date.length >= 16;
    const start = conflict.startMs ?? (dateCarriesTime ? Date.parse(conflict.date) : NaN);
    if (!Number.isFinite(start)) return null;
    const startText = formatTime(start, { locale: opts.locale, timeZone: opts.timeZone });
    if (!startText) return null;
    const end = conflict.endMs;
    if (end == null || !Number.isFinite(end)) return startText;
    const endText = formatTime(end, { locale: opts.locale, timeZone: opts.timeZone });
    return endText ? `${startText} – ${endText}` : startText;
}
