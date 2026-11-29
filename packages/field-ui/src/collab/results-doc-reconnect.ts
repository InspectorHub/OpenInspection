/**
 * Reconnect timing for the results-doc connection (`results-doc-connection.ts`):
 * exponential backoff, the pending-timer guard and the `window 'online'`
 * reopen. The host object reads the connection's live state (destroyed /
 * restoring / locked / socket) so this module stays free of the connection
 * itself. Split out for line-count reasons; behaviour is unchanged.
 */
import { reconnectDelayMs } from './results-doc-backoff';

/** Live state the reconnect timing reads through, never owns. */
export interface ReconnectHost {
    isDestroyed: () => boolean;
    isRestoring: () => boolean;
    isLocked: () => boolean;
    hasLiveSocket: () => boolean;
    reopen: () => void;
}

/**
 * Create the reconnect timing for one connection. `noteSynced` resets the
 * backoff once a fresh step2 arrives, so a flapping connection that briefly
 * syncs starts its backoff over rather than compounding from a stale count.
 */
export function createReconnector(host: ReconnectHost) {
    // On an unexpected socket close (not destroyed, not mid-restore) we reopen
    // with exponential backoff; a `window 'online'` event reopens immediately and
    // resets the backoff. `reconnectAttempts` resets to 0 once a fresh step2
    // (synced) arrives, so a flapping connection that briefly syncs starts its
    // backoff over rather than compounding from a stale count.
    let reconnectAttempts = 0;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    /** Clear any pending reconnect timer (idempotent). */
    function clearReconnectTimer(): void {
        if (reconnectTimer !== null) {
            clearTimeout(reconnectTimer);
            reconnectTimer = null;
        }
    }

    /**
     * Schedule a reconnect after the current backoff delay, unless one is already
     * scheduled, the connection is destroyed, or a restore is in flight (the
     * restore path resyncs on the still-open socket and must not race a reopen).
     */
    function scheduleReconnect(): void {
        if (host.isDestroyed() || host.isRestoring() || host.isLocked()) return;
        if (reconnectTimer !== null) return; // a reopen is already pending
        const delay = reconnectDelayMs(reconnectAttempts);
        reconnectAttempts += 1;
        reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            if (host.isDestroyed() || host.isRestoring()) return;
            // Only reopen if there is no live/connecting socket.
            if (host.hasLiveSocket()) return;
            host.reopen();
        }, delay);
    }

    /**
     * `window 'online'` handler: the network just came back. Reset the backoff and
     * reopen now (cancelling any pending delayed reopen) so field merges + the
     * media-queue drain happen with no wait.
     */
    function handleOnline(): void {
        if (host.isDestroyed() || host.isLocked()) return;
        reconnectAttempts = 0;
        clearReconnectTimer();
        if (host.hasLiveSocket()) return;
        host.reopen();
    }

    function noteSynced(): void {
        reconnectAttempts = 0;
    }

    return { clearReconnectTimer, scheduleReconnect, handleOnline, noteSynced };
}
