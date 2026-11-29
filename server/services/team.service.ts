import { drizzle } from 'drizzle-orm/d1';
import { users, tenantInvites, tenants } from '../lib/db/schema';
import { eq, and, isNull } from 'drizzle-orm';
import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider';
import type { UserRole } from '../types/auth';
import { assertMayGrant, type GrantActor } from '../lib/auth/grant-ceiling';
import { diffOverrides, type MemberUpdatePlan, type RequestedOverrides } from './team/plan-member-update';
import { Errors } from '../lib/errors';
import type { UserSyncOutbox } from '../lib/integration/user-sync';
import { coerceOverrides, type CapabilitySet, type PermissionOverrides } from '../lib/auth/capabilities';
import { resetMemberTwoFactor } from './team/reset-two-factor';
import { updateMemberImpl, removeMemberImpl } from './team/member-mutations';
import { type RemovalChoice } from './team/open-assignments';

export class TeamService {
    /**
     * @param outbox Optional core->portal user-sync sink (SaaS-only; wired in
     *   di.ts when the portal binding is present, undefined in standalone). Used
     *   to emit `user.deleted` when a member is removed so the portal identity's
     *   membership for this workspace is dropped, and `user.role_changed` when a
     *   member's role moves. Guarded by `if (this.outbox)`,
     *   so standalone never touches portal code.
     * @param kv Optional session-invalidation KV (same binding as
     *   AuthService's `TENANT_CACHE`). Used by `removeMember` to write a
     *   `pwchanged:{userId}` marker so the removed member's outstanding JWT
     *   is rejected on the next request instead of surviving up to its
     *   24h expiry — jwtAuthMiddleware checks this key but never re-reads
     *   the user row. Guarded by `if (this.kv)`.
     * @param oauth Optional OAuth provider helper (present only when MCP or
     *   native clients are enabled — see di.ts). `removeMember` uses it to revoke
     *   every outstanding OAuth grant the removed member holds: grant `props` are
     *   baked in at authorize time and never re-checked against the `users`
     *   row per MCP call, so the `pwchanged` marker above has no effect on
     *   MCP traffic (see identity-bridge.ts). Guarded by `if (this.oauth)`.
     */
    constructor(
        private db: D1Database,
        private outbox?: UserSyncOutbox,
        private kv?: KVNamespace,
        private oauth?: OAuthHelpers,
    ) {}

    private getDB() {
        return drizzle(this.db);
    }


    async getMembers(tenantId: string) {
        const db = this.getDB();
        const [activeUsers, pendingInvites, tenantRecord] = await Promise.all([
            db.select({
                id: users.id,
                name: users.name,
                email: users.email,
                role: users.role,
                // IA-101 — the edit drawer seeds its capability toggles from
                // this. Without it the drawer could only show the role
                // template, so opening it on a member who HAD overrides and
                // pressing Save would silently reset them to defaults.
                permissionOverrides: users.permissionOverrides,
                // Whether the member has a second factor, so the page can
                // offer the owner's reset ONLY where there is something to
                // reset. The flag alone — never the secret or the recovery
                // codes, which have no business leaving the row.
                totpEnabled: users.totpEnabled,
                createdAt: users.createdAt,
                // LAYER 1 of the two that dropped this column. The /team page has a
                // LAST ACTIVE column; `touchLastActiveMiddleware` updates the row on
                // every authenticated /api/* request and the compliance manifests
                // describe it as the seat-accounting signal — but this projection
                // omitted it, so the only query that feeds that column could not
                // have answered it. (Layer 2 was the route loader, which then
                // hardcoded null.) A projection is a contract: a column the page
                // renders has to be in it.
                lastActiveAt: users.lastActiveAt
            }).from(users).where(and(eq(users.tenantId, tenantId), isNull(users.deletedAt))),
            db.select().from(tenantInvites)
                .where(and(eq(tenantInvites.tenantId, tenantId), eq(tenantInvites.status, 'pending'))),
            db.select({ maxUsers: tenants.maxUsers })
                .from(tenants).where(eq(tenants.id, tenantId)).limit(1),
        ]);

        const maxUsers = tenantRecord[0]?.maxUsers ?? 3;
        const readThrough = <T extends { permissionOverrides: unknown }>(rows: T[]) => rows.map(r => ({ ...r, permissionOverrides: coerceOverrides(r.permissionOverrides) })); // rows stored before `financial` was split are read through
        return { activeUsers: readThrough(activeUsers), pendingInvites: readThrough(pendingInvites), maxUsers };
    }

    async createInvite(params: {
        tenantId: string;
        email: string;
        role: UserRole;
        permissionOverrides?: RequestedOverrides | null;
        /** Who is inviting. Required: an invite without a known inviter is not creatable. */
        actor: GrantActor;
    }) {
        const db = this.getDB();

        // Store only what DIFFERS from the role template, so an all-default
        // invite stores null (single source of truth = the role).
        const permissionOverrides = TeamService.diffOverrides(params.role, params.permissionOverrides);

        // Checked before anything is read, so a refused caller learns nothing
        // about who is already on the team.
        assertMayGrant(params.actor, { from: null, to: { role: params.role, overrides: permissionOverrides } });

        // Seat-quota enforcement now lives in features/seat-quota/middleware
        // (mounted on POST /api/team/invite). The service only needs to
        // verify the invitee is not already an ACTIVE workspace member — a
        // soft-deleted (removed) row must not block a re-invite, since
        // AuthService.joinTeam reactivates it rather than inserting a new one.
        const existing = await db.select({ id: users.id }).from(users)
            .where(and(eq(users.tenantId, params.tenantId), eq(users.email, params.email), isNull(users.deletedAt))).limit(1);

        if (existing.length > 0) throw Errors.Conflict('User is already a member');

        // Create Invite (7-day expiry)
        const inviteToken = crypto.randomUUID();
        const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

        await db.insert(tenantInvites).values({
            id: inviteToken,
            tenantId: params.tenantId,
            email: params.email,
            role: params.role,
            status: 'pending',
            expiresAt,
            permissionOverrides,
        });

        return { token: inviteToken, expiresAt };
    }

    /**
     * Cancel (hard-delete) a pending seat invite. Only rows that belong to the
     * caller's tenant AND are still `status='pending'` are deletable — accepted
     * invites are history (a real users row exists) and cross-tenant ids are
     * invisible. Unlike removeMember (which soft-deletes a live users row), a
     * pending invite has no FK dependents, so a hard delete is safe and leaves
     * no dead row. Throws NotFound so the route returns 404 for every miss.
     */
    async cancelInvite(tenantId: string, token: string): Promise<void> {
        const db = this.getDB();
        const invite = await db.select({ id: tenantInvites.id }).from(tenantInvites)
            .where(and(
                eq(tenantInvites.id, token),
                eq(tenantInvites.tenantId, tenantId),
                eq(tenantInvites.status, 'pending'),
            ))
            .get();
        if (!invite) throw Errors.NotFound('Invite not found');
        // Re-assert status='pending' in the DELETE itself: if the invite is
        // accepted between the SELECT above and here, this no-ops rather than
        // hard-deleting the now-historical row (closes the TOCTOU window).
        await db.delete(tenantInvites)
            .where(and(
                eq(tenantInvites.id, token),
                eq(tenantInvites.tenantId, tenantId),
                eq(tenantInvites.status, 'pending'),
            ));
    }

    /**
     * Look up a pending invite's email for the resend path. Tenant-scoped +
     * pending-only, same visibility rule as cancelInvite. Returns null (→ 404)
     * for unknown / accepted / cross-tenant tokens. The route reconstructs the
     * /join link and re-sends the email; the token and its 7-day expiry are
     * unchanged (resend, not re-issue).
     */
    async findPendingInvite(tenantId: string, token: string): Promise<{ email: string } | null> {
        const db = this.getDB();
        const row = await db.select({ email: tenantInvites.email }).from(tenantInvites)
            .where(and(
                eq(tenantInvites.id, token),
                eq(tenantInvites.tenantId, tenantId),
                eq(tenantInvites.status, 'pending'),
            ))
            .get();
        return row ?? null;
    }

    /** See `diffOverrides` in ./team/plan-member-update. */
    static diffOverrides(role: UserRole, requested?: RequestedOverrides | null): PermissionOverrides | null {
        return diffOverrides(role, requested);
    }

    /** Delegates to ./team/member-mutations (size ratchet). See there for the rules. */
    async updateMember(params: {
        tenantId: string;
        userId: string;
        requesterId: string;
        requesterRole: UserRole;
        requesterCapabilities?: CapabilitySet;
        role?: UserRole;
        permissionOverrides?: RequestedOverrides | null;
        beforeWrite?: (plan: MemberUpdatePlan) => Promise<void>;
    }): Promise<{ id: string; role: UserRole; permissionOverrides: PermissionOverrides | null } & Pick<MemberUpdatePlan, 'changed' | 'roleChanged' | 'capabilitiesChanged'>> {
        return updateMemberImpl({ db: this.getDB(), outbox: this.outbox, kv: this.kv, oauth: this.oauth }, params);
    }


    /** Delegates to ./team/member-mutations (size ratchet). */
    async removeMember(tenantId: string, userId: string, requesterId: string, requesterRole: UserRole, choice: RemovalChoice = {}) {
        return removeMemberImpl({ db: this.getDB(), outbox: this.outbox, kv: this.kv, oauth: this.oauth }, tenantId, userId, requesterId, requesterRole, choice);
    }


    /**
     * Clear a member's two-factor enrolment, so they can sign in with their
     * password alone and enrol again. Owner-only at the route.
     *
     * The rules — and the reason this exists at all — are in
     * `./team/reset-two-factor.ts`, which this delegates to unchanged.
     */
    async resetMemberTwoFactor(tenantId: string, userId: string, requesterId: string) {
        return resetMemberTwoFactor(this.getDB(), { tenantId, userId, requesterId });
    }

}
