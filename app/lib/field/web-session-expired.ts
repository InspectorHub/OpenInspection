/**
 * Sign-in expiry signal for the editor.
 *
 * The transport and the media uploader are where an expired sign-in first shows (a redirect to
 * the login page instead of JSON, or a 401). They report it here; the editor's blocking screen
 * subscribes through the data source's `auth` member. The sign-in action returns to the exact
 * editor address (path + query, so the open section/item survive) via the login `returnTo`.
 */

const listeners = new Set<() => void>();

/** Tell every subscriber the sign-in has expired. Safe to call repeatedly. */
export function reportSessionExpired(): void {
    for (const cb of [...listeners]) cb();
}

export function onSessionExpired(cb: () => void): () => void {
    listeners.add(cb);
    return () => {
        listeners.delete(cb);
    };
}

/** The login address that returns to `current` (a same-origin path + query) after signing in. */
export function signInUrl(current: string): string {
    return `/login?returnTo=${encodeURIComponent(current)}`;
}

export function webSignIn(): void {
    window.location.assign(signInUrl(`${window.location.pathname}${window.location.search}`));
}
