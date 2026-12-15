import { drizzle } from 'drizzle-orm/d1';
import { eq, and } from 'drizzle-orm';
import { inspectionAccessTokens } from '../lib/db/schema/portal-access';
import { contactRoleProfiles, inspections, tenantConfigs } from '../lib/db/schema';
import { resolveReportLinkTtl, reportLinkExpiresAt } from '../lib/report-link-ttl';
import type { RoleKind } from '../lib/people/capabilities';
import type { PortalAccessRow, PortalRole } from '../lib/public-access';
import { mintToken, hashToken } from '../lib/token-hash';
import { sealToken, openToken } from '../lib/config-crypto';
import * as portalAccessLinks from './portal-access-links';
import type { IssuedLinkState } from './portal-access-links';
import { Errors } from '../lib/errors';

/**
 * Issues + resolves the PERSISTENT per-(recipient, order) portal tokens.
 * The token is STABLE for the (inspection, recipient) pair — re-issuing returns
 * the existing live token so old emails keep working. See memory
 * project_client_portal_token_model.
 *
 * Track I-a — hash-at-rest (tier-2). The plaintext token is never stored: the
 * row carries `token_hash` (lookup) + `token_enc` (KEK-sealed, so the server
 * can RECONSTRUCT the same link for re-issue / reminders). The legacy `token`
 * column is cleared to a per-row sentinel on new writes and lazily on lookup of
 * legacy plaintext rows (permanent fallback so OSS self-hosts upgrade with zero
 * ops steps).
 */
export class PortalAccessService {
    constructor(
        private db: D1Database,
        private secrets?: { jwtSecret: string; jwtSecretPrevious?: string },
    ) {}

    private getDrizzle() { return drizzle(this.db); }

    /** Is this inspection in the recycle bin (#610)? Its portal links do not resolve while it is. */
    private async isBinned(tenantId: string, inspectionId: string): Promise<boolean> {
        const row = await this.getDrizzle().select({ deletedAt: inspections.deletedAt }).from(inspections)
            .where(and(eq(inspections.id, inspectionId), eq(inspections.tenantId, tenantId))).get();
        return !!row?.deletedAt;
    }

    private newToken(): string {
        return mintToken();
    }

    private requireSecrets(): { jwtSecret: string; jwtSecretPrevious?: string } {
        if (!this.secrets) throw Errors.Internal('Token sealing key unavailable');
        return this.secrets;
    }

    /**
     * Reconstruct the plaintext link for a row by opening the sealed `token_enc`
     * (current → previous secret). Mirrors AgreementService.getSignerLink.
     */
    private async reconstruct(row: typeof inspectionAccessTokens.$inferSelect): Promise<string> {
        if (!row.tokenEnc) throw Errors.Internal('Portal token cannot be reconstructed (no token_enc)');
        const s = this.requireSecrets();
        return openToken(row.tokenEnc, row.tenantId, s.jwtSecret, s.jwtSecretPrevious);
    }

    /**
     * Resolve a portal grant's role KEY to its role-profile KIND
     * (client / agent / other). The `role` on a token is a free-form key, so a
     * caller that needs to know "is this an agent?" must map key → kind here
     * rather than hardcode the seed keys (which misses tenant-custom profiles).
     * Returns null when the key has no active profile for the tenant.
     */
    async getRoleKind(tenantId: string, roleKey: string): Promise<RoleKind | null> {
        const db = this.getDrizzle();
        const row = await db.select({ kind: contactRoleProfiles.kind }).from(contactRoleProfiles)
            .where(and(
                eq(contactRoleProfiles.tenantId, tenantId),
                eq(contactRoleProfiles.key, roleKey),
                eq(contactRoleProfiles.active, true),
            ))
            .get();
        return (row?.kind as RoleKind | undefined) ?? null;
    }

    /**
     * The `role` column is a free-form role-profile KEY, not a fixed enum —
     * validate it against the tenant's active `contact_role_profiles` so a
     * typo'd/retired key can never be written. `client` is a seeded default so
     * this lookup passes for it too (no special-casing).
     */
    private async validateRole(tenantId: string, role: string): Promise<void> {
        const db = this.getDrizzle();
        const profile = await db.select({ id: contactRoleProfiles.id }).from(contactRoleProfiles)
            .where(and(
                eq(contactRoleProfiles.tenantId, tenantId),
                eq(contactRoleProfiles.key, role),
                eq(contactRoleProfiles.active, true),
            ))
            .get();
        if (!profile) throw Errors.BadRequest('Unknown role for tenant: ' + role);
    }

    /**
     * The absolute expiry a link minted RIGHT NOW should carry, per the
     * tenant's `reportLinkTtl` policy (IA-36 ⑤). Null = open-ended.
     *
     * Read at mint time only. Nothing recomputes the expiry of a row that
     * already exists, which is what makes ⑥ true by construction: raising or
     * lowering the policy cannot silently kill (or resurrect) links that are
     * already in customers' inboxes.
     */
    private async policyExpiry(tenantId: string, from: number = Date.now()): Promise<Date | null> {
        const db = this.getDrizzle();
        const row = await db.select({ prefs: tenantConfigs.inspectionPrefs })
            .from(tenantConfigs)
            .where(eq(tenantConfigs.tenantId, tenantId))
            .get();
        const at = reportLinkExpiresAt(resolveReportLinkTtl(row?.prefs), from);
        return at == null ? null : new Date(at);
    }

    /** Idempotent: returns the existing live token for (inspection, recipient), else mints one. */
    async issueToken(input: { tenantId: string; inspectionId: string; recipientEmail: string; role?: PortalRole }): Promise<string> {
        const db = this.getDrizzle();
        const existing = await db.select().from(inspectionAccessTokens)
            .where(and(
                eq(inspectionAccessTokens.tenantId, input.tenantId),
                eq(inspectionAccessTokens.inspectionId, input.inspectionId),
                eq(inspectionAccessTokens.recipientEmail, input.recipientEmail),
            ))
            .get();
        if (existing && existing.revokedAt == null) {
            // Stable link — reconstruct the SAME plaintext rather than rotate.
            return this.reconstruct(existing);
        }

        const s = this.requireSecrets();
        const token = this.newToken();
        const tokenHash = await hashToken(token);
        const tokenEnc = await sealToken(token, input.tenantId, s.jwtSecret);
        if (existing) {
            // Revoked previously → re-arm the same row with a fresh token.
            const effectiveRole = input.role ?? existing.role;
            await this.validateRole(input.tenantId, effectiveRole);
            await db.update(inspectionAccessTokens)
                .set({
                    tokenHash,
                    tokenEnc,
                    revokedAt: null,
                    expiresAt: await this.policyExpiry(input.tenantId),
                    role: effectiveRole,
                    createdAt: new Date(),
                })
                .where(and(eq(inspectionAccessTokens.id, existing.id), eq(inspectionAccessTokens.tenantId, input.tenantId)))
                .run();
            return token;
        }
        const effectiveRole = input.role ?? 'client';
        await this.validateRole(input.tenantId, effectiveRole);
        const id = crypto.randomUUID();
        await db.insert(inspectionAccessTokens).values({
            id,
            tenantId: input.tenantId,
            inspectionId: input.inspectionId,
            recipientEmail: input.recipientEmail,
            role: effectiveRole,
            tokenHash,
            tokenEnc,
            createdAt: new Date(),
            expiresAt: await this.policyExpiry(input.tenantId),
            revokedAt: null,
        }).run();
        return token;
    }

    /** Single-row lookup for the public-access guard. */
    async resolveToken(token: string): Promise<PortalAccessRow | null> {
        const db = this.getDrizzle();
        // Hash-only. The plaintext column this used to fall back to is gone, and
        // with it the lazy upgrade that rewrote a matched legacy row: production
        // held no un-hashed rows left for either to reach.
        const hash = await hashToken(token);
        const row = (await db.select().from(inspectionAccessTokens)
            .where(eq(inspectionAccessTokens.tokenHash, hash)).get()) ?? null;
        if (!row) return null;
        // A binned inspection's public links are dead while it is in the recycle bin (#610);
        // the token row itself is untouched, so restoring revives the same link.
        if (await this.isBinned(row.tenantId, row.inspectionId)) return null;
        return {
            id: row.id, inspectionId: row.inspectionId,
            tenantId: row.tenantId,
            role: row.role,
            recipientEmail: row.recipientEmail,
            // PortalAccessRow keeps the epoch-ms number contract (consistent
            // with Date.now(), consumed by resolvePortalAccess) independent of
            // the column's own Date storage type.
            revokedAt: row.revokedAt ? row.revokedAt.getTime() : null,
            expiresAt: row.expiresAt ? row.expiresAt.getTime() : null,
        };
    }

    /**
     * Resolve the LIVE (non-revoked, non-expired) grant for a (recipientEmail,
     * inspectionId) pair — used by the unified-portal SESSION-cookie path, where
     * there is no URL `?token` to resolve. Returns the authoritative
     * {id, tenantId, role, recipientEmail} from the row, or null if no live grant.
     * `id` is part of the contract on BOTH paths — see PortalAccessRow.id.
     */
    async resolveByEmailAndInspection(
        email: string, inspectionId: string, now: number = Date.now(),
    ): Promise<{ id: string; tenantId: string; role: PortalRole; recipientEmail: string } | null> {
        const db = this.getDrizzle();
        const row = await db.select().from(inspectionAccessTokens)
            .where(and(
                eq(inspectionAccessTokens.recipientEmail, email),
                eq(inspectionAccessTokens.inspectionId, inspectionId),
            )).get();
        if (!row || row.revokedAt != null) return null;
        if (row.expiresAt != null && row.expiresAt.getTime() <= now) return null;
        if (await this.isBinned(row.tenantId, row.inspectionId)) return null;
        return { id: row.id, tenantId: row.tenantId, role: row.role, recipientEmail: row.recipientEmail };
    }

    /** The single (inspection, recipient) row, tenant-scoped, or null. */
    private async rowForRecipient(tenantId: string, inspectionId: string, recipientEmail: string) {
        const db = this.getDrizzle();
        return (await db.select().from(inspectionAccessTokens)
            .where(and(
                eq(inspectionAccessTokens.tenantId, tenantId),
                eq(inspectionAccessTokens.inspectionId, inspectionId),
                eq(inspectionAccessTokens.recipientEmail, recipientEmail),
            ))
            .get()) ?? null;
    }

    /**
     * Take a recipient's access away (IA-36 ①). Called when they LEAVE the
     * inspection — `revokedAt` outranks `expiresAt` in every guard, so the link
     * is dead regardless of what the expiry policy says.
     *
     * Returns the hash of the token that was killed so the caller can reference
     * it in the audit trail. Never returns (or logs) the plaintext.
     */
    /** Delegates to ./portal-access-links (size ratchet). */
    async listLiveAccessByRecipient(tenantId: string, recipientEmail: string): Promise<Array<{
        inspectionId: string;
        propertyAddress: string | null;
        role: string;
        createdAt: number | null;
    }>> {
        return portalAccessLinks.listLiveAccessByRecipient(this.db, tenantId, recipientEmail);
    }

    /** Delegates to ./portal-access-links (size ratchet). */
    async revokeAccessForRecipient(
        tenantId: string,
        recipientEmail: string,
        inspectionIds?: string[],
    ): Promise<number> {
        return portalAccessLinks.revokeAccessForRecipient(this.db, tenantId, recipientEmail, inspectionIds);
    }


    async revokeForRecipient(tenantId: string, inspectionId: string, recipientEmail: string): Promise<{ previousTokenHash: string | null }> {
        const db = this.getDrizzle();
        const existing = await this.rowForRecipient(tenantId, inspectionId, recipientEmail);
        await db.update(inspectionAccessTokens)
            .set({ revokedAt: new Date() })
            .where(and(
                eq(inspectionAccessTokens.tenantId, tenantId),
                eq(inspectionAccessTokens.inspectionId, inspectionId),
                eq(inspectionAccessTokens.recipientEmail, recipientEmail),
            ))
            .run();
        return { previousTokenHash: existing?.tokenHash ?? null };
    }

    /**
     * Inspector "Reset access link" (IA-36 ②) — the link was forwarded to the
     * wrong person, or sent to a mistyped address. Mints a NEW secret for the
     * same (inspection, recipient) pair; the old URL stops working immediately.
     *
     * Rotation must happen IN PLACE. `idx_iat_recipient` is UNIQUE on
     * (inspection_id, recipient_email), so "revoke the old row and insert a new
     * one" is not available — it collides. That is also why the old secret
     * cannot be kept for forensics, and why the caller writes an audit event
     * carrying `previousTokenHash` instead.
     *
     * Distinct from `issueToken`, which deliberately does NOT rotate: automation
     * emails, reminders and copy-pay-link all re-issue and must keep handing out
     * the SAME link a customer already has. Reset is the explicit, operator-
     * initiated break of that continuity.
     *
     * Returns null when the recipient has no link (nothing to reset).
     */
    async rotateForRecipient(
        tenantId: string, inspectionId: string, recipientEmail: string,
    ): Promise<{ token: string; previousTokenHash: string | null } | null> {
        const db = this.getDrizzle();
        const existing = await this.rowForRecipient(tenantId, inspectionId, recipientEmail);
        if (!existing) return null;

        const s = this.requireSecrets();
        const token = this.newToken();
        const tokenHash = await hashToken(token);
        const tokenEnc = await sealToken(token, tenantId, s.jwtSecret);
        await db.update(inspectionAccessTokens)
            .set({
                tokenHash,
                tokenEnc,
                // A reset RESTORES access for a recipient who is still on the
                // inspection — a previously revoked row is re-armed.
                revokedAt: null,
                // Re-dated from the policy in force NOW: this is a new link.
                expiresAt: await this.policyExpiry(tenantId),
                createdAt: new Date(),
            })
            // The id came from a tenant-scoped read above; re-stating the tenant
            // filter keeps the write self-evidently scoped at the call site.
            .where(and(
                eq(inspectionAccessTokens.id, existing.id),
                eq(inspectionAccessTokens.tenantId, tenantId),
            ))
            .run();
        return { token, previousTokenHash: existing.tokenHash };
    }

    /** Delegates to ./portal-access-links (size ratchet). */
    async countLiveLinksForTenant(tenantId: string, now: number = Date.now()): Promise<number> {
        return portalAccessLinks.countLiveLinksForTenant(this.db, tenantId, now);
    }

    /** Delegates to ./portal-access-links (size ratchet). */
    async setExpiryForTenant(tenantId: string, expiresAt: number | null, now: number = Date.now()): Promise<number> {
        return portalAccessLinks.setExpiryForTenant(this.db, tenantId, expiresAt, now);
    }

    /** Delegates to ./portal-access-links (size ratchet). */
    async setExpiryForInspection(tenantId: string, inspectionId: string, expiresAt: number | null): Promise<void> {
        return portalAccessLinks.setExpiryForInspection(this.db, tenantId, inspectionId, expiresAt);
    }

    /** Delegates to ./portal-access-links (size ratchet). */
    async listAccessForInspection(
        tenantId: string, inspectionId: string, now: number = Date.now(),
    ): Promise<Array<{ recipientEmail: string; sentAt: number; expiresAt: number | null; status: IssuedLinkState }>> {
        return portalAccessLinks.listAccessForInspection(this.db, tenantId, inspectionId, now);
    }

}
