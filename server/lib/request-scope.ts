/**
 * Per-outer-request memo shared by the in-process API calls a page render
 * fans out (see workers/app.ts). One `GET /inspections/:id` issues 15
 * `app.fetch()` calls, and Hono runs the whole `app.use('*')` chain on every
 * one of them — so the same JWT was verified 16 times and the same tenant
 * config read 15 times. This is where that work is shared.
 *
 * SECURITY: the scope reaches middleware only through an env that server code
 * builds itself: `workers/app.ts` for the in-process self-binding, and the
 * offline import for its replays (credential lookups only, see
 * `createCredentialScope`). External HTTP
 * requests go through `toApi`, which passes the plain `c.env`, so `memoOnce`
 * falls through to the factory and per-request verification is unchanged.
 * Memoisation is unreachable from outside BY CONSTRUCTION, not by a flag.
 */

/** Env key carrying the scope. Not a Worker binding — injected at the seam. */
export const REQUEST_SCOPE = '__requestScope' as const;

/**
 * Env key carrying a scope for read-only reference data shared across one
 * offline import's replays (see `createRequestScope`). The import replays
 * each queued write as its own in-process call, and resolving the creation
 * standard per replay would re-read the same template binding and tenant
 * default for every inspection in the package (offline-import budget).
 *
 * The data shared here is READ data the replay never writes: no replay
 * creates or edits a rating system or a template, so the standard one replay
 * resolves is the one the next would resolve — the same argument the
 * credential scope makes for overrides. A concurrent external edit mid-import
 * is picked up by the NEXT import, not mid-package; within one package every
 * create shares one standard, which is the coherent outcome for one package.
 * Deliberately separate from REQUEST_SCOPE: that scope is credential-only by
 * design, and a rating key must not ride on it.
 */
export const REPLAY_READ_SCOPE = '__replayReadScope' as const;

/**
 * Env key marking an in-process call made by a PAGE RENDER's loaders and actions.
 * Set only by `workers/app.ts` on the env it gives the page-render self-binding.
 * Deliberately separate from REQUEST_SCOPE: the offline import also attaches a
 * (credential-only) scope to its replays, and those are real writes whose
 * outcome must stay in the request log.
 */
export const PAGE_RENDER_CALL = '__pageRenderCall' as const;

/**
 * Env key marking a replay of one queued write by the offline import. Set only by the importer, on the env it
 * hands to its own in-process calls, after it has checked every create in the package against the deleted-id
 * tombstones in one lookup, so the create route does not repeat that lookup per entry.
 */
export const OFFLINE_IMPORT_REPLAY = '__offlineImportReplay' as const;

/** True for a replay made by the offline import (see OFFLINE_IMPORT_REPLAY). */
export function isOfflineImportReplay(env: unknown): boolean {
    return (env as Record<string, unknown> | undefined)?.[OFFLINE_IMPORT_REPLAY] === true;
}

export interface RequestScope {
    once<T>(key: string, fn: () => Promise<T>): Promise<T>;
}

/**
 * Caches the PROMISE, never the resolved value: the fan-out is parallel, so a
 * value cache would let every concurrent caller miss and recompute — the
 * memo would look correct and save nothing.
 *
 * A rejected promise stays cached for the life of the request, so all callers
 * see the same failure they would have hit individually. It cannot outlive the
 * request, which is why a rejection here can never poison a later one.
 */
export function createRequestScope(): RequestScope {
    const entries = new Map<string, Promise<unknown>>();
    return {
        once<T>(key: string, fn: () => Promise<T>): Promise<T> {
            const hit = entries.get(key) as Promise<T> | undefined;
            if (hit) return hit;
            const p = fn();
            entries.set(key, p);
            return p;
        },
    };
}

/**
 * Keys a credential scope shares: who the bearer is, whether a credential change cut it off, and the permission overrides of that user
 * (`caps-overrides:`). The replays of an import are inspection create, update and complete, none of which writes a user's permission
 * overrides (the caller's last-active time is updated, which is not an override), so the overrides one replay reads are the ones the
 * next would read.
 * The recycle-bin stamp and visibility answers (`inspection-not-binned:` / `inspection-visible:`) share the same way:
 * no replay bins, restores or reassigns an existing inspection, and a create answered 'not binned' while absent
 * stays not binned once created, so one replay's answer is the next one's.
 */
export const CREDENTIAL_KEY = /^(native|pwchanged|caps-overrides|inspection-not-binned|inspection-visible):/;

/** The memo key of one user's permission overrides in one company: both parts are in it, so no other user or company shares the entry. */
export function capsOverridesKey(tenantId: string, userId: string): string {
    return `caps-overrides:${tenantId}:${userId}`;
}

/**
 * A scope that shares ONLY credential lookups, for a request that calls the API
 * on its own behalf several times with the one bearer it was given (an offline
 * import replaying its queued writes). Without it every replay resolves the same
 * token and re-reads the same marker; with it they are resolved once. Anything
 * else falls through to its factory, so nothing a replay writes can be served
 * stale to the next one. Like the page-render scope it is attached by server
 * code to the env it hands to the in-process call; a client cannot supply it.
 */
export function createCredentialScope(): RequestScope {
    const inner = createRequestScope();
    return {
        once<T>(key: string, fn: () => Promise<T>): Promise<T> {
            return CREDENTIAL_KEY.test(key) ? inner.once(key, fn) : fn();
        },
    };
}

/**
 * The only sanctioned call shape. Call sites must not branch on the scope's
 * presence themselves — one forgotten branch is a silent correctness bug.
 */
export function memoOnce<T>(env: unknown, key: string, fn: () => Promise<T>): Promise<T> {
    const scope = (env as Record<string, unknown> | undefined)?.[REQUEST_SCOPE] as RequestScope | undefined;
    return scope ? scope.once(key, fn) : fn();
}

/**
 * True when this request reached the API through the worker's in-process
 * self-binding (the web app's own loaders and actions), false for external HTTP.
 * Unforgeable for the same reason the scope is: server code puts the key on the
 * env (`workers/app.ts`, and the offline import for its replays), and external
 * traffic is handed the plain env.
 */
export function isInProcessRequest(env: unknown): boolean {
    return !!(env as Record<string, unknown> | undefined)?.[REQUEST_SCOPE];
}

/**
 * True only for an in-process call made by a page render (see PAGE_RENDER_CALL).
 * An offline-import replay is in-process too (`isInProcessRequest`) but is NOT a
 * page-render call.
 */
export function isPageRenderCall(env: unknown): boolean {
    return (env as Record<string, unknown> | undefined)?.[PAGE_RENDER_CALL] === true;
}
