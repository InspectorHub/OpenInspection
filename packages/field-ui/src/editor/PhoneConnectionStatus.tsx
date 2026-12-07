/*
 * The phone's connection line (#490).
 *
 * The phone — the device actually in the dead zone — showed no "Offline /
 * Reconnecting" state: the save indicator was the only signal, and it
 * vanished after 2s. This line sits under the phone AppBar and says, in
 * one place, whether the device is online and whether the day's photos
 * actually left it: offline with a queued count, a drain in progress with
 * a count ("Uploading 3 of 12 photos…"), or a stalled queue with a Retry
 * that re-runs the drain. It renders nothing when online with an empty
 * queue — there is nothing to say then.
 *
 * Presentational: the caller owns the online subscription, the queued
 * count (results) and the drain status (useMediaDrain). Colours reuse the
 * save indicator's meanings (amber = held here, red = offline/error) and
 * invent no new ones.
 */
import { m } from "../i18n";
import type { MediaDrainStatus } from "../hooks/useMediaDrain";

export function PhoneConnectionStatus({ online, queued, drain, onRetry }: {
  online: boolean;
  /** Photos still in the local pending store. */
  queued: number;
  drain: MediaDrainStatus;
  /** Re-run the drain (only offered while online with a queue). */
  onRetry: () => void;
}) {
  if (online && !drain.draining && queued === 0) return null;

  const countText = (count: number, one: (inputs: { count: number }) => string, other: (inputs: { count: number }) => string) =>
    count === 1 ? one({ count }) : other({ count });

  if (!online) {
    return (
      <div data-testid="phone-connection-status" data-state="offline" role="status" className="flex items-center gap-2 rounded-lg border border-ih-border bg-ih-bg-card px-3 py-2 text-[12px] font-bold text-ih-bad-fg">
        <span className="w-2 h-2 shrink-0 rounded-full bg-ih-bad" aria-hidden="true" />
        <span>
          {queued > 0
            ? countText(queued, (inputs) => m.editor_connection_offline_queued_one(inputs), (inputs) => m.editor_connection_offline_queued_other(inputs))
            : m.editor_connection_offline()}
        </span>
      </div>
    );
  }

  if (drain.draining) {
    const done = drain.uploaded + drain.failed;
    return (
      <div data-testid="phone-connection-status" data-state="draining" role="status" className="flex items-center gap-2 rounded-lg border border-ih-border bg-ih-bg-card px-3 py-2 text-[12px] font-bold text-ih-watch-fg">
        <span className="w-2 h-2 shrink-0 rounded-full bg-ih-watch animate-pulse" aria-hidden="true" />
        <span>
          {drain.total > 0
            ? m.editor_connection_uploading({ done, total: drain.total })
            : m.media_strip_uploading()}
        </span>
      </div>
    );
  }

  return (
    <div data-testid="phone-connection-status" data-state="waiting" role="status" className="flex items-center gap-2 rounded-lg border border-ih-border bg-ih-bg-card px-3 py-2 text-[12px] font-bold text-ih-watch-fg">
      <span className="w-2 h-2 shrink-0 rounded-full bg-ih-watch" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        {countText(queued, (inputs) => m.editor_connection_waiting_one(inputs), (inputs) => m.editor_connection_waiting_other(inputs))}
      </span>
      <button
        type="button"
        onClick={onRetry}
        className="min-h-11 shrink-0 touch-manipulation rounded-lg border border-ih-border-strong bg-ih-bg-card px-3 text-[12px] font-bold text-ih-fg-1"
      >
        {m.editor_connection_retry()}
      </button>
    </div>
  );
}
