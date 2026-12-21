/**
 * The device registry: which devices may receive push for which signed-in
 * staff user. Registration is the app's act after sign-in (and again
 * whenever the system rotates its token); unregistration is its act on
 * sign-out. Both are scoped by the verified request context — the tenant
 * and user come from the session, never from the request body.
 */
import { and, eq } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import { pushDevices, type PushPlatform } from '../../lib/db/schema';

// Accepts the D1 drizzle instance or the better-sqlite3 test db — same builder surface.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDb = any;

/**
 * How many devices one person may hold. A phone, a tablet and a spare is a
 * person; fifty is a script. Registering past the cap drops the person's
 * oldest device rather than refusing — the device in their hand now is the
 * one that matters.
 */
export const MAX_DEVICES_PER_USER = 10;

/**
 * Register (or refresh) this device for this sign-in. A token already known
 * under another user or workspace MOVES: the device now represents this
 * sign-in, and the previous person's notices must stop arriving on it.
 */
export async function registerPushDevice(
    db: AnyDb,
    input: { tenantId: string; userId: string; platform: PushPlatform; token: string },
    now: Date = new Date(),
): Promise<void> {
    const existing = await db.select({ id: pushDevices.id, tenantId: pushDevices.tenantId })
        .from(pushDevices)
        .where(eq(pushDevices.token, input.token))
        .get();
    if (existing) {
        await db.update(pushDevices)
            .set({
                tenantId: input.tenantId,
                userId: input.userId,
                platform: input.platform,
                updatedAt: now,
            })
            .where(and(eq(pushDevices.tenantId, existing.tenantId), eq(pushDevices.id, existing.id)));
        return;
    }
    await db.insert(pushDevices).values({
        id: nanoid(),
        tenantId: input.tenantId,
        userId: input.userId,
        platform: input.platform,
        token: input.token,
        createdAt: now,
        updatedAt: now,
    });
    // Enforce the cap after the insert so the new device is never the one
    // dropped. Oldest by last registration, which is the stalest claim.
    const mine = await db.select({ id: pushDevices.id, updatedAt: pushDevices.updatedAt })
        .from(pushDevices)
        .where(and(eq(pushDevices.tenantId, input.tenantId), eq(pushDevices.userId, input.userId)));
    if (mine.length > MAX_DEVICES_PER_USER) {
        const stale = [...mine]
            .sort((a: { updatedAt: Date }, b: { updatedAt: Date }) =>
                new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime())
            .slice(0, mine.length - MAX_DEVICES_PER_USER);
        for (const row of stale) {
            await db.delete(pushDevices).where(and(eq(pushDevices.tenantId, input.tenantId), eq(pushDevices.id, row.id)));
        }
    }
}

/**
 * Unregister this device for this sign-in. Scoped to the caller: naming
 * someone else's token deletes nothing, and an unknown token is a success —
 * sign-out must not fail because the server already forgot the device.
 */
export async function unregisterPushDevice(
    db: AnyDb,
    input: { tenantId: string; userId: string; token: string },
): Promise<void> {
    await db.delete(pushDevices).where(and(
        eq(pushDevices.tenantId, input.tenantId),
        eq(pushDevices.userId, input.userId),
        eq(pushDevices.token, input.token),
    ));
}

/**
 * Delete every device registered to one user (optionally within one
 * workspace). Called wherever the person's sessions end for good — logout
 * (which revokes every session), member removal, account deletion, and any
 * session invalidation — because a phone that is no longer signed in must
 * not keep receiving the workspace's notices. Signing back in re-registers
 * the device, so nothing is lost by deleting eagerly.
 */
export async function deletePushDevicesForUser(
    db: AnyDb,
    input: { userId: string; tenantId?: string },
): Promise<void> {
    await db.delete(pushDevices).where(input.tenantId
        ? and(eq(pushDevices.tenantId, input.tenantId), eq(pushDevices.userId, input.userId))
        : eq(pushDevices.userId, input.userId));
}
