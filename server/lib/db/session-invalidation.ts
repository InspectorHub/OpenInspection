/**
 * Session-invalidation markers — strongly-consistent replacement for the old
 * `pwchanged:{userId}` Workers KV flag.
 *
 * WHY D1: Workers KV is eventually consistent (up to 60s to propagate to all
 * edges), so a JWT/native grant issued before a password change kept working
 * on other devices for up to a minute. D1 reads go to the primary (no read
 * replication configured), so a marker written here is visible immediately.
 * Do not reintroduce a KV fast path — a stale read could mask a fresh marker.
 *
 * SEMANTICS:
 *  - one row per user id, overwritten on every credential change;
 *  - `invalidated_at` is a seconds epoch. A session is revoked when
 *    `iat|grantedAt <= invalidated_at` — `<=`, not `<`, so a token minted in
 *    the SAME SECOND as the change is also revoked (the old KV code used `<`);
 *  - no TTL row: web JWTs expire in 24h, native grants are bounded by idle
 *    timeout, and both are compared against the marker by timestamp, so a
 *    permanent old marker can never wrongly invalidate a newer session;
 *  - reads FAIL CLOSED: a thrown read rejects/ends the session rather than
 *    silently allowing a possibly-revoked token.
 *
 * Writing a marker also deletes the subject's push devices. Every reason
 * here ends all of the person's sessions (logout, removal, password
 * change, role change), and a phone that is no longer signed in must not
 * keep receiving the workspace's notices. Signing back in re-registers
 * the device, so deleting eagerly loses nothing — and doing it here, in
 * the one place every invalidation passes through, is what keeps a future
 * invalidation path from forgetting.
 */
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import { eq } from 'drizzle-orm';
import { sessionInvalidations } from './schema/tenant/user';
import { pushDevices } from './schema/push-device';

type Db = DrizzleD1Database<Record<string, never>>;

export type InvalidationReason =
    | 'password_change' | 'reset' | 'role_change' | 'member_remove'
    | 'account_delete' | 'tenant_purge' | 'explicit_logout';

/** Write (or overwrite) the invalidation marker for a subject. Throws on failure. */
export async function markSessionInvalidated(
    db: Db,
    subject: string,
    reason: InvalidationReason,
    atSeconds: number = Math.floor(Date.now() / 1000),
): Promise<void> {
    const now = Math.floor(Date.now() / 1000);
    await db.insert(sessionInvalidations).values({
        subject,
        invalidatedAt: atSeconds,
        reason,
        createdAt: now,
    }).onConflictDoUpdate({
        target: sessionInvalidations.subject,
        set: { invalidatedAt: atSeconds, reason },
    });
    await db.delete(pushDevices).where(eq(pushDevices.userId, subject));
}

/**
 * Read the invalidation marker for a subject, or null if none.
 * Throws if the read fails — callers must fail closed.
 */
export async function loadInvalidation(db: Db, subject: string): Promise<number | null> {
    const row = await db.select({ invalidatedAt: sessionInvalidations.invalidatedAt })
        .from(sessionInvalidations)
        .where(eq(sessionInvalidations.subject, subject))
        .get();
    return row?.invalidatedAt ?? null;
}

/** True when a session (by iat/grantedAt) predates or equals its invalidation marker. */
export function sessionPredatesInvalidation(
    sessionAt: number | undefined,
    invalidatedAt: number | null,
): boolean {
    if (invalidatedAt === null) return false;
    // Missing/unusable timestamp fails closed: 0 <= any non-negative marker.
    return (typeof sessionAt === 'number' && Number.isFinite(sessionAt) ? sessionAt : 0) <= invalidatedAt;
}

/** Delete markers for a set of subjects (used when users are purged/deleted). */
export async function clearInvalidations(db: Db, subjects: string[]): Promise<void> {
    for (const subject of subjects) {
        await db.delete(sessionInvalidations).where(eq(sessionInvalidations.subject, subject));
    }
}
