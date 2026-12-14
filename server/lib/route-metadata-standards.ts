/**
 * Route metadata standards — shared constants + helper for the MCP/Skill
 * integration. See docs/develop/conventions/route-metadata.md (conventions) and
 * docs/develop/conventions/mcp-oauth-notes.md (server architecture).
 *
 * Every createRoute() call in server/api/ must wrap its config with
 * withMcpMetadata(...) so the OpenAPI doc carries `x-scopes` and `x-tier`
 * vendor extensions. The route-metadata vitest gate (tests/unit/route-
 * metadata.spec.ts) enforces this on CI.
 */
import type { Capability } from './auth/capabilities';

export const VALID_TAGS = [
    'auth', 'inspections', 'bookings', 'templates', 'team',
    'agents', 'ai', 'invoices', 'services', 'messages',
    'notifications', 'contacts', 'metrics', 'admin', 'sysadmin',
    'audit', 'marketplace', 'recommendations', 'contractor-types', 'credentials', 'role-profiles', 'agreements', 'webhooks',
    'public', 'calendar', 'tags', 'ratings',
    'profile', 'identity', 'automations', 'integrations', 'qbo',
    'sms',
    // Import runs — an upload becoming staged rows, and then real records. Its
    // own tag rather than one per entity family: a single run can carry
    // templates, contacts or team members, so filing it under any one of them
    // would hide it from readers of the other two.
    'imports',
    // Native (iOS/Android/desktop) client handshake: version policy and the
    // signed-in session summary, which have no entity to be filed under.
    'client',
] as const;

export const VALID_SECONDARY_TAGS = ['public', 'm2m', 'beta', 'webhook'] as const;

export const VALID_SCOPES = ['read', 'write', 'admin', 'agent'] as const;
export type ValidScope = typeof VALID_SCOPES[number];

export const VALID_TIERS = ['primary', 'extended', 'excluded'] as const;
export type ValidTier = typeof VALID_TIERS[number];

export const MIN_SUMMARY_WORDS = 4;
export const MAX_SUMMARY_WORDS = 12;
export const MIN_DESCRIPTION_CHARS = 50;
export const MIN_FIELD_DESCRIPTION_CHARS = 10;

export const PRIMARY_TIER_CAP = 45;

/**
 * Overlays MCP-tool metadata as OpenAPI vendor extensions on a createRoute()
 * config object. The generated OpenAPI doc preserves the `x-scopes` and
 * `x-tier` keys, which Phase 4's generator + the route-metadata vitest gate
 * both read.
 */
// Hono 5's `RouteConfig` types `middleware` as a mutable `H[]`, so the
// readonly tuple `const T` inference produces is no longer assignable to it
// (it was under Hono 4). Strip readonly from `middleware` alone; every other
// literal (path, method, tags) stays const-inferred as before.
type MutableTuple<T> = { -readonly [K in keyof T]: T[K] };
type WithMutableMiddleware<T> = T extends { middleware: infer M }
    ? Omit<T, 'middleware'> & { middleware: MutableTuple<M> }
    : T;

// `const T`: a const type parameter (TS 5.0+) preserves the literal type of the
// createRoute() config the caller passes — crucially the `path`/`method` string
// LITERALS. Without `const`, the `extends Record<string, unknown>` constraint
// widens `path` to `string`, which makes hono/client unable to key routes by
// path → it merges every sibling route into one node and collapses the typed
// client to a `ClientRequest<string, string, …>` leaf (root cause of C-10: the
// typed-hono client degradation on large modules like inspections). See backlog
// C-10. The runtime spread below is unchanged; this only sharpens the type.
export function withMcpMetadata<const T extends Record<string, unknown>>(
    route: T,
    // `capability` DECLARES the requireCapability guard the route mounts, as the
    // `x-capability` vendor extension. Declaration and enforcement are held
    // together by tests/unit/platform/authorization-surface.spec.ts (IA-98):
    // declaring without mounting fails, and mounting without declaring fails.
    meta: { scopes: readonly ValidScope[]; tier: ValidTier; capability?: Capability }
): WithMutableMiddleware<T> & { 'x-scopes': readonly ValidScope[]; 'x-tier': ValidTier; 'x-capability'?: Capability } {
    return {
        ...route,
        'x-scopes': meta.scopes,
        'x-tier': meta.tier,
        ...(meta.capability ? { 'x-capability': meta.capability } : {}),
    } as WithMutableMiddleware<T> & { 'x-scopes': readonly ValidScope[]; 'x-tier': ValidTier; 'x-capability'?: Capability };
}
