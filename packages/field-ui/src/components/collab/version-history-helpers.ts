import type { ResultsProjection } from "../../shared/results-doc.types";
import type { VersionSnapshotEntry } from "../../data-source-types";
import { formatShapedDate, type InspectionDateTimeFormat } from "../../shared/format-date";
import { m } from "../../i18n";

/**
 * Pure helpers for `VersionHistoryPanel`, split out when that file crossed
 * the 400-line gate. Pure movement: the bodies are byte-identical, and the
 * panel re-exports `formatRelativeTime` and `compositeKeysOnly`, so the
 * existing importers (including `DiscardedCopyNotice`) keep working.
 */
type SnapshotReason = NonNullable<VersionSnapshotEntry["reason"]>;

/** Human label for a snapshot's capture reason (surfaces the pre-merge boundary). */
export function reasonLabel(reason: SnapshotReason | undefined, byUserId: string | null): string {
    if (reason === "connect") return m.editor_collab_autosaved_before_reconnect();
    if (reason === "periodic") return m.editor_collab_autosaved();
    // 'manual' (or legacy/no reason): show the actor when known.
    return byUserId === null ? m.editor_collab_autosaved() : byUserId;
}

/**
 * Tiny dependency-free relative-time formatter ("just now", "2 minutes ago",
 * "3 hours ago", "5 days ago"). Falls back to an absolute date past a week.
 *
 * `timeZone` and `fmt` are REQUIRED for the fallback branch (#270). The old
 * `new Date(atMs).toLocaleDateString()` read the BROWSER's zone and locale, so
 * two collaborators on the same document could see two different dates against
 * the same snapshot — and this list is the one place they point at a version
 * and say "restore that one". Both resolve from the TENANT
 * (`useInspectionDateTimeFormat`) for exactly that reason.
 */
export function formatRelativeTime(
    atMs: number,
    now: number,
    timeZone: string,
    fmt: InspectionDateTimeFormat,
): string {
    const diffMs = now - atMs;
    if (!Number.isFinite(diffMs) || diffMs < 0) return m.editor_collab_just_now();
    const sec = Math.floor(diffMs / 1000);
    if (sec < 45) return m.editor_collab_just_now();
    const min = Math.floor(sec / 60);
    if (min < 60) return m.editor_collab_minutes_ago({ min, s: min === 1 ? "" : "s" });
    const hr = Math.floor(min / 60);
    if (hr < 24) return m.editor_collab_hours_ago({ hr, s: hr === 1 ? "" : "s" });
    const day = Math.floor(hr / 24);
    if (day < 7) return m.editor_collab_days_ago({ day, s: day === 1 ? "" : "s" });
    return formatShapedDate(atMs, timeZone, fmt);
}

/**
 * The editor's live ResultMap is DUAL-KEYED (each entry stored under both the
 * composite `unit:section:item` key AND the bare itemId — see
 * `results-binding.ts#readResultMap`). For diffing we want ONLY the composite
 * keys, which match a snapshot projection's keys; the bare-itemId aliases would
 * otherwise appear as spurious "added" findings.
 */
export function compositeKeysOnly(results: ResultsProjection): ResultsProjection {
    const out: ResultsProjection = {};
    for (const [key, value] of Object.entries(results)) {
        if (key.split(":").length >= 3) out[key] = value;
    }
    return out;
}
