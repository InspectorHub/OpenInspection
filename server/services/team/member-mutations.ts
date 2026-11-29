// Member mutation implementations (role/override edits + removal), extracted
// verbatim from ../team.service (this file sits on the size ratchet). The
// class keeps thin delegating methods so every existing caller is unaffected.
// Behavior-preserving: bodies are byte-identical moves apart from the
// mechanical `this.<dep>` → `ctx.<dep>` rewiring and `this.getDB()` → the
// `ctx.db` passed in (same instance the class's `getDB()` returns).

import { eq, and, isNull, ne } from 'drizzle-orm';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider';
import { users } from '../../lib/db/schema';
import type { UserRole } from '../../types/auth';
import { assertMayTouchOwner } from '../../lib/auth/owner-guard';
import { type GrantActor } from '../../lib/auth/grant-ceiling';
import { planMemberUpdate, type MemberUpdatePlan, type RequestedOverrides } from './plan-member-update';
import { Errors } from '../../lib/errors';
import { logger } from '../../lib/logger';
import type { UserSyncOutbox } from '../../lib/integration/user-sync';
import { getCapabilities, type CapabilitySet, type PermissionOverrides } from '../../lib/auth/capabilities';
import { revokeAllUserGrants } from '../../lib/mcp/grants';
import { CREDENTIAL_MARKER_TTL_S } from '../../lib/auth/credential-marker';
import { planReassignment, runAtomically, type RemovalChoice } from './open-assignments';
import { calendarCleanupWrites } from '../../lib/calendar/disconnect';

/** Everything the mutation implementations need from the service. */
export interface MemberMutationContext {
    db: DrizzleD1Database;
    outbox?: UserSyncOutbox | undefined;
    kv?: KVNamespace | undefined;
    oauth?: OAuthHelpers | undefined;
}

/** Write a session-invalidation marker for a user. Same key format/semantics as AuthService.writeInvalidation. */
async function writeSessionInvalidation(kv: KVNamespace | undefined, userId: string) {
    if (!kv) return;
    const ts = Math.floor(Date.now() / 1000).toString();
    try {
        await kv.put(`pwchanged:${userId}`, ts, { expirationTtl: CREDENTIAL_MARKER_TTL_S });
    } catch (err) {
        logger.warn('Failed to write session-invalidation key after member removal; outstanding tokens may remain valid until exp', {
            userId,
            error: err instanceof Error ? err.message : String(err),
        });
    }
}

/**
 * Change a member's role and/or their permission overrides (IA-101).
 *
 * The Team page has always had an "Edit" button next to every active
 * member; it had no onClick. A workspace could therefore be composed only
 * by inviting and removing people — the only way to correct a role was to
 * remove the member and re-invite them, which burns their history.
 *
 * SESSION INVALIDATION IS NOT OPTIONAL HERE. The role is a JWT claim
 * (jwt-claims.ts) and jwtAuthMiddleware never re-reads the users row, so a
 * demotion written only to D1 would sit inert for up to the token's full
 * 24h life — the member would keep every power we had just taken away,
 * and the UI would show the new role while the API honoured the old one.
 * Same reasoning as removeMember, and the same two mechanisms: the
 * `pwchanged` KV marker, plus MCP grant revocation (grant props are baked
 * at authorize time and never re-checked, so the KV marker cannot reach
 * that path).
 *
 * Overrides alone do NOT need invalidation — those are read from the row
 * per request (capabilitiesFor -> resolveOverridesFromDb) and so take
 * effect on the very next call. We invalidate only when the ROLE moves,
 * rather than logging someone out for a checkbox.
 */
export async function updateMemberImpl(ctx: MemberMutationContext, params: {
    tenantId: string;
    userId: string;
    requesterId: string;
    requesterRole: UserRole;
    /**
     * The requester's RESOLVED capabilities (role plus their own overrides).
     * Required for every requester but an owner, who holds everything: a
     * non-owner call without it is refused rather than guessed at.
     */
    requesterCapabilities?: CapabilitySet;
    role?: UserRole;
    /** Omitted means "leave the overrides as they are"; null or an empty map clears them. */
    permissionOverrides?: RequestedOverrides | null;
    /**
     * Runs after every refusal rule has passed and before anything is written,
     * and only when the edit changes something. Lets a caller add a check that
     * must come AFTER the grant ceiling (a seat-quota check, say), so a person
     * who may not make the change is never told about the company's seat count.
     */
    beforeWrite?: (plan: MemberUpdatePlan) => Promise<void>;
}): Promise<{ id: string; role: UserRole; permissionOverrides: PermissionOverrides | null } & Pick<MemberUpdatePlan, 'changed' | 'roleChanged' | 'capabilitiesChanged'>> {
    const { tenantId, userId, requesterId } = params;

    const actor: GrantActor | null = params.requesterRole === 'owner'
        ? { role: 'owner', capabilities: getCapabilities('owner', null) }
        : params.requesterCapabilities
            ? { role: params.requesterRole, capabilities: params.requesterCapabilities }
            : null;
    if (!actor) throw Errors.Forbidden('Only an owner or a manager can change team access');

    const user = await ctx.db.select({ id: users.id, email: users.email, role: users.role, permissionOverrides: users.permissionOverrides }).from(users)
        .where(and(eq(users.id, userId), eq(users.tenantId, tenantId), isNull(users.deletedAt)))
        .get();
    if (!user) throw Errors.NotFound('Member not found');

    const nextRole = params.role ?? (user.role as UserRole);

    // Checked first so a refused caller learns nothing about the target.
    assertMayTouchOwner(params.requesterRole, user.role, nextRole);

    // An agent is not a seat-holding team member: access is granted per
    // inspection by a token that works without an account at all. Letting
    // the Team page mint one would create a second, contradictory way to
    // become an agent and put them on the seat count.
    if (nextRole === 'agent') {
        throw Errors.BadRequest('Agents are granted access per inspection, not added as team members');
    }

    if (params.role && params.role !== user.role) {
        // Demoting yourself is the fastest way to lock yourself out of the
        // page you are standing on. Mirrors removeMember's self-check.
        if (userId === requesterId) throw Errors.BadRequest('Cannot change your own role');

        // A workspace with no owner cannot be administered by anyone — no
        // remaining member could restore one.
        if (user.role === 'owner') {
            const otherOwners = await ctx.db.select({ id: users.id }).from(users)
                .where(and(
                    eq(users.tenantId, tenantId),
                    eq(users.role, 'owner'),
                    ne(users.id, userId),
                    isNull(users.deletedAt),
                )).limit(1);
            if (otherOwners.length === 0) throw Errors.BadRequest('Cannot change the role of the last owner');
        }
    }

    // The ceiling, the self-edit rule and the change itself (see the planner).
    const plan = planMemberUpdate({
        actor,
        isSelf: userId === requesterId,
        current: { role: user.role as UserRole, permissionOverrides: user.permissionOverrides },
        nextRole,
        requested: params.permissionOverrides,
    });
    const { permissionOverrides, roleChanged, capabilitiesChanged, changed } = plan;
    const result = { id: userId, role: nextRole, permissionOverrides, changed, roleChanged, capabilitiesChanged };
    if (!changed) return result;

    if (params.beforeWrite) await params.beforeWrite(plan);

    await ctx.db.update(users)
        .set({ role: nextRole, permissionOverrides })
        .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)));

    if (roleChanged) {
        await writeSessionInvalidation(ctx.kv, userId);
        if (ctx.oauth) {
            try {
                await revokeAllUserGrants(ctx.oauth, userId);
            } catch (err) {
                logger.warn('Failed to revoke MCP OAuth grants after a role change; outstanding grants may keep the OLD role', {
                    userId,
                    error: err instanceof Error ? err.message : String(err),
                });
            }
        }

        // Mirror the new role to the other side of the seam, after the
        // security-critical invalidation above. SaaS-only: no-op when the
        // outbox is undefined. Sent only when the role moved.
        // The role is already saved and the session already ended, so a failed
        // append must not turn this into an error the caller would retry.
        if (ctx.outbox) {
            try {
                await ctx.outbox.append({
                    type: 'user.role_changed',
                    payload: { tenantId, email: user.email, role: nextRole },
                });
            } catch (err) {
                logger.error('Failed to append user.role_changed to the sync outbox after a role change; the other side may keep the OLD role', {
                    userId,
                    tenantId,
                }, err instanceof Error ? err : new Error(String(err)));
            }
        }
    }

    return result;
}

export async function removeMemberImpl(ctx: MemberMutationContext, tenantId: string, userId: string, requesterId: string, requesterRole: UserRole, choice: RemovalChoice = {}) {
    if (userId === requesterId) {
        throw Errors.BadRequest('Cannot remove yourself');
    }
    const user = await ctx.db.select({ id: users.id, email: users.email, role: users.role }).from(users)
        .where(and(eq(users.id, userId), eq(users.tenantId, tenantId), isNull(users.deletedAt)))
        .get();
    if (!user) throw Errors.NotFound('Member not found');

    assertMayTouchOwner(requesterRole, user.role, user.role);
    // A workspace with no owner cannot be administered by anyone. Same
    // rule as updateMember's role change (a backstop: only an owner gets here).
    if (user.role === 'owner') {
        const otherOwners = await ctx.db.select({ id: users.id }).from(users).where(and(
            eq(users.tenantId, tenantId), eq(users.role, 'owner'), ne(users.id, userId), isNull(users.deletedAt),
        )).limit(1);
        if (otherOwners.length === 0) throw Errors.BadRequest('Cannot remove the last owner');
    }

    // Throws the typed 409 BEFORE any write when open inspections need a choice.
    const plan = await planReassignment(ctx.db, tenantId, userId, choice);

    // Soft-delete, not hard-delete: finished inspections keep their
    // inspector for the record, and `deletedAt` allows reactivation (see
    // AuthService.joinTeam). The reassignment and the soft-delete share ONE
    // batch, so there is no state with half the inspections moved.
    const softDelete = ctx.db.update(users).set({ deletedAt: new Date() })
        .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)));
    // Their calendar goes in the same batch: a connection left behind keeps syncing, and the busy
    // blocks it imported keep hiding days from customers.
    const calendar = calendarCleanupWrites(ctx.db, tenantId, userId);
    await runAtomically(ctx.db, [...plan.statements, ...calendar, softDelete]);

    // Invalidate the removed member's live sessions immediately, and do
    // it BEFORE the (unguarded) outbox append below. jwtAuthMiddleware
    // only checks this KV key per request — it never re-reads the user
    // row — so without this write a removed member's JWT would stay
    // valid for up to its full 24h expiry. This write has its own
    // fail-open try/catch; the outbox append does not, and a transient
    // D1 failure there must not be able to skip this security-critical
    // KV write.
    await writeSessionInvalidation(ctx.kv, userId);

    // Revoke every outstanding MCP OAuth grant the removed member holds —
    // BEFORE the (unguarded) outbox append below, same security-first
    // ordering as the KV write above. Without this, a removed member with
    // a live MCP grant keeps full tenant API access indefinitely: MCP
    // mints a fresh internal JWT (iat = now) on every call, so the
    // pwchanged marker never trips for that path (see identity-bridge.ts).
    // Fail-open like writeSessionInvalidation — an OAuth-storage hiccup
    // must not abort the removal itself; isGrantUserActive in
    // identity-bridge.ts is the defense-in-depth backstop for this window.
    if (ctx.oauth) {
        try {
            await revokeAllUserGrants(ctx.oauth, userId, { kv: ctx.kv, reason: 'member_removed' });
        } catch (err) {
            logger.warn('Failed to revoke MCP OAuth grants after member removal; outstanding grants may remain usable', {
                userId,
                error: err instanceof Error ? err.message : String(err),
            });
        }
    }

    // Mirror the removal to portal so the matching identity loses its
    // membership for this workspace. Email is captured from the row read
    // above (before the update). SaaS-only — no-op when outbox is undefined.
    if (ctx.outbox) {
        await ctx.outbox.append({
            type: 'user.deleted',
            payload: { tenantId, email: user.email },
        });
    }

    const moved = choice.reassignTo ? plan.openInspections : 0;
    // "Unassigned" counts inspections left WITHOUT a lead: a helper seat that
    // is merely dropped is not an inspection nobody is on.
    const unassigned = choice.unassign ? plan.openAsLead : 0;
    return { ...user, reassigned: moved, unassigned, keptForRecord: plan.keptForRecord };
}
