import { useEffect, useState } from "react";
import { Card } from "@core/shared-ui";
import type { ImportProgress } from "~/hooks/useOfflinePackageImport";
import { m } from "~/paraglide/messages";

/**
 * Progress of an import that sends its parts one after another. Counted in
 * inspections (a fixed number the package names), not in parts: the number of
 * parts grows while it runs, because a refusal cuts the named inspection away
 * and the rest is sent again.
 *
 * #516 — it also shows how long the run has been going (ticking from
 * `startedAt` on a local 1 s interval, so the page need not re-render on
 * every tick from the hook), how many requests have been sent, and what the
 * part in flight is waiting on: a part that failed is retried up to five
 * times, and a part that hit another import holding the same inspection waits
 * for that import to finish before it is sent again — the inspector sees it
 * is still working, not stuck.
 */
function formatElapsed(ms: number): string {
    const totalSeconds = Math.max(0, Math.floor(ms / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

export function ImportProgressPanel({ progress }: { progress: ImportProgress }) {
    const percent = Math.round((progress.done / progress.total) * 100);
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const timer = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, []);

    return (
        <Card className="p-5 space-y-3" data-testid="offline-package-progress">
            <h2 className="text-[15px] font-bold text-ih-fg-1">{m.offline_import_progress_heading()}</h2>
            <p className="text-[14px] text-ih-fg-1" aria-live="polite">
                {m.offline_import_progress_inspections({ done: progress.done, total: progress.total })}
            </p>
            <div
                role="progressbar"
                aria-label={m.offline_import_progress_aria()}
                aria-valuemin={0}
                aria-valuemax={progress.total}
                aria-valuenow={progress.done}
                className="h-2 w-full rounded-full bg-ih-bg-muted overflow-hidden"
            >
                <div className="h-full bg-ih-primary transition-[width] motion-reduce:transition-none" style={{ width: `${Math.max(percent, 4)}%` }} />
            </div>
            <p className="text-[13px] text-ih-fg-2">
                {m.offline_import_progress_counts({ imported: progress.imported, held: progress.heldBack })}
            </p>
            <p className="text-[13px] text-ih-fg-2">
                {m.offline_import_progress_elapsed({ elapsed: formatElapsed(now - progress.startedAt) })}
                {" · "}
                {m.offline_import_progress_requests({ count: progress.requests })}
            </p>
            {progress.retry && (
                <p className="text-[13px] text-ih-fg-2" role="status">
                    {progress.retry.waitingForKey
                        ? m.offline_import_progress_retry_key()
                        : m.offline_import_progress_retry({ attempt: progress.retry.attempt, max: progress.retry.maxAttempts })}
                </p>
            )}
            <p className="text-[12px] text-ih-fg-3">{m.offline_import_progress_note()}</p>
        </Card>
    );
}
