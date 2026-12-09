import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { AuthService } from '../../../server/services/auth.service';
import { SEAT_QUOTA_UNENFORCED } from '../../../server/features/seat-quota';
import { verifyPassword } from '../../../server/lib/password';
import { MockKV } from '../mocks';
import { createTestDb, setupSchema } from '../db';
import { users, tenantInvites, tenants, tenantConfigs } from '../../../server/lib/db/schema';
import { eq } from 'drizzle-orm';
import { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import * as schema from '../../../server/lib/db/schema';

// Mock the drizzle-orm/d1 module to return our in-memory SQLite DB
vi.mock('drizzle-orm/d1', () => ({
    drizzle: vi.fn(),
}));

import { drizzle as mockDrizzle } from 'drizzle-orm/d1';
import { withBatch } from '../helpers/d1-binding';
import { LegalVersionService } from '../../../server/services/legal-version.service';

describe('AuthService', () => {
    let authService: AuthService;
    let mockKV: MockKV;
    let testDb: BetterSQLite3Database<typeof schema>;
    let sqlite: any;

    beforeEach(async () => {
        const setup = createTestDb();
        testDb = setup.db;
        sqlite = setup.sqlite;
        await setupSchema(sqlite);

        // `joinTeam` writes the member row and their acceptance in ONE
        // `db.batch()`, and the better-sqlite3
        // handle this mock returns has no such method.
        (mockDrizzle as any).mockReturnValue(withBatch(testDb, sqlite));
        mockKV = new MockKV();
        
        // Seed a default tenant to satisfy foreign keys
        await testDb.insert(tenants).values({
            id: 't1',
            slug: 'test',
            createdAt: new Date(),
        });
        // The company NAME lives in tenant_configs, not on the tenant row. A
        // tenant without this row resolves to its slug, so an invite screen
        // would greet the recipient with `test` instead of the company they
        // were invited to — which is what this fixture is here to catch.
        await testDb.insert(tenantConfigs).values({
            tenantId: 't1',
            companyName: 'Test Tenant',
            updatedAt: new Date(),
        });
        // A workspace with no published Privacy/Terms has nothing for an
        // invited member to accept, and `joinTeam` refuses rather than create
        // an account with an empty acceptance ledger. The refusal itself is
        // specified in tests/unit/legal/invite-acceptance.spec.ts; here the
        // documents are fixture so the join specs can be about joining.
        const legal = new LegalVersionService(testDb as never);
        await legal.recordPublish({ tenantId: 't1', doc: 'terms', body: 'Terms.', timezone: 'UTC' });
        await legal.recordPublish({ tenantId: 't1', doc: 'privacy', body: 'Privacy.', timezone: 'UTC' });


        authService = new AuthService({} as any, mockKV as any);
    });

    afterEach(() => {
        sqlite.close();
        vi.clearAllMocks();
    });

    it('should hash passwords using PBKDF2 with a random salt', async () => {
        const password = 'password123';
        const hash = await authService.hashPassword(password);
        expect(hash.startsWith('pbkdf2:')).toBe(true);
        // Random salt means two hashes of the same password must differ.
        const other = await authService.hashPassword(password);
        expect(hash).not.toBe(other);
        // Both hashes must still verify.
        expect((await verifyPassword(password, hash))[0]).toBe(true);
        expect((await verifyPassword(password, other))[0]).toBe(true);
    });

    it('should verify a legacy SHA-256 hash and signal rehash', async () => {
        // Legacy plain SHA-256 hex of "password123"
        const encoder = new TextEncoder();
        const buf = await crypto.subtle.digest('SHA-256', encoder.encode('password123'));
        const legacy = Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
        const [valid, needsRehash] = await verifyPassword('password123', legacy);
        expect(valid).toBe(true);
        expect(needsRehash).toBe(true);
    });

    it('should validate valid credentials', async () => {
        const email = 'test@example.com';
        const password = 'password123';
        const hash = await authService.hashPassword(password);
        
        await testDb.insert(users).values({
            id: 'u1',
            tenantId: 't1',
            email,
            passwordHash: hash,
            role: 'owner',
            createdAt: new Date(),
        });

        const result = await authService.validateCredentials(email, password, 't1');
        expect(result.id).toBe('u1');
    });

    it('should throw error for invalid password', async () => {
        const email = 'test@example.com';
        const hash = await authService.hashPassword('correct');
        
        await testDb.insert(users).values({
            id: 'u1',
            tenantId: 't1',
            email,
            passwordHash: hash,
            role: 'owner',
            createdAt: new Date(),
        });

        await expect(authService.validateCredentials(email, 'wrong', 't1'))
            .rejects.toThrow('Invalid email or password');
    });

    // #258 review #3 — the tenant /login front door must exclude global-agent
    // rows (role='agent', tenant_id IS NULL). Agents authenticate only via
    // /agent-login; without this a shared email locks the member out.
    it('excludes global-agent rows so a member sharing the email still authenticates', async () => {
        const email = 'dual@example.com';
        const memberPw = 'member-secret-123';
        const memberHash = await authService.hashPassword(memberPw);
        const agentHash = await authService.hashPassword('agent-secret-999');

        // Global agent row inserted FIRST (lower rowid) — the pre-fix `.get()`
        // with no ORDER BY would return this row and shadow the member.
        await testDb.insert(users).values({
            id: 'agent-1', tenantId: null, email, passwordHash: agentHash,
            role: 'agent', createdAt: new Date(),
        });
        await testDb.insert(users).values({
            id: 'member-1', tenantId: 't1', email, passwordHash: memberHash,
            role: 'owner', createdAt: new Date(),
        });

        const result = await authService.validateCredentials(email, memberPw, 't1');
        expect(result.id).toBe('member-1');
        expect(result.tenantId).toBe('t1');
    });

    it('rejects a global-agent-only email at the tenant login front door', async () => {
        const email = 'agent-only@example.com';
        const password = 'agent-secret-999';
        const hash = await authService.hashPassword(password);
        await testDb.insert(users).values({
            id: 'agent-2', tenantId: null, email, passwordHash: hash,
            role: 'agent', createdAt: new Date(),
        });
        // Correct password, but the row is excluded → generic invalid-credentials.
        await expect(authService.validateCredentials(email, password, 't1'))
            .rejects.toThrow('Invalid email or password');
    });

    it('should allow joining a team with valid invitation', async () => {
        const token = 'invite-123';
        const email = 'new@example.com';
        
        await testDb.insert(tenantInvites).values({ 
            id: token, 
            tenantId: 't1', 
            email, 
            role: 'inspector', 
            status: 'pending', 
            expiresAt: new Date(Date.now() + 1000000),
            invitedBy: 'u1'
        } as any);

        const result = await authService.joinTeam(token, 'password', { seatQuota: SEAT_QUOTA_UNENFORCED });
        expect(result.email).toBe(email);
        expect(result.role).toBe('inspector');

        const dbUser = await testDb.select().from(users).where(eq(users.email as any, email)).get();
        expect(dbUser).toBeDefined();
    });

    it('joinTeam persists the member display name when provided (C-10 ③-B)', async () => {
        const token = 'invite-name';
        await testDb.insert(tenantInvites).values({
            id: token, tenantId: 't1', email: 'named@example.com', role: 'inspector',
            status: 'pending', expiresAt: new Date(Date.now() + 1000000), invitedBy: 'u1',
        } as any);

        await authService.joinTeam(token, 'password', { name: 'Jamie Rivera', seatQuota: SEAT_QUOTA_UNENFORCED });

        const dbUser = await testDb.select().from(users).where(eq(users.email as any, 'named@example.com')).get();
        expect(dbUser?.name).toBe('Jamie Rivera');
    });

    it('joinTeam carries the invite permission overrides onto the new member row', async () => {
        const token = 'invite-overrides';
        await testDb.insert(tenantInvites).values({
            id: token, tenantId: 't1', email: 'override@example.com', role: 'inspector',
            status: 'pending', expiresAt: new Date(Date.now() + 1000000), invitedBy: 'u1',
            // Inspector template has publish:true — this invite grants the extra
            // scheduleOthers capability and revokes publish.
            permissionOverrides: { publish: false, scheduleOthers: true },
        } as any);

        await authService.joinTeam(token, 'password', { seatQuota: SEAT_QUOTA_UNENFORCED });

        const dbUser = await testDb.select().from(users).where(eq(users.email as any, 'override@example.com')).get();
        expect(dbUser?.permissionOverrides).toEqual({ publish: false, scheduleOthers: true });
    });

    it('joinTeam leaves permission overrides null when the invite used the pure role template', async () => {
        const token = 'invite-no-overrides';
        await testDb.insert(tenantInvites).values({
            id: token, tenantId: 't1', email: 'plain@example.com', role: 'inspector',
            status: 'pending', expiresAt: new Date(Date.now() + 1000000), invitedBy: 'u1',
        } as any);

        await authService.joinTeam(token, 'password', { seatQuota: SEAT_QUOTA_UNENFORCED });

        const dbUser = await testDb.select().from(users).where(eq(users.email as any, 'plain@example.com')).get();
        expect(dbUser?.permissionOverrides ?? null).toBeNull();
    });

    it('getInviteInfo returns email + workspace name for a live invite, null otherwise (C-10 ③-B)', async () => {
        await testDb.insert(tenantInvites).values({
            id: 'inv-live', tenantId: 't1', email: 'peek@example.com', role: 'inspector',
            status: 'pending', expiresAt: new Date(Date.now() + 1000000), invitedBy: 'u1',
        } as any);

        const info = await authService.getInviteInfo('inv-live');
        expect(info).toEqual({ email: 'peek@example.com', workspaceName: 'Test Tenant' });

        expect(await authService.getInviteInfo('nope')).toBeNull();
    });

    it('getInviteInfo returns null for an expired or already-used invite (C-10 ③-B)', async () => {
        await testDb.insert(tenantInvites).values({
            id: 'inv-exp', tenantId: 't1', email: 'x@example.com', role: 'inspector',
            status: 'pending', expiresAt: new Date(Date.now() - 1000), invitedBy: 'u1',
        } as any);
        await testDb.insert(tenantInvites).values({
            id: 'inv-used', tenantId: 't1', email: 'y@example.com', role: 'inspector',
            status: 'accepted', expiresAt: new Date(Date.now() + 1000000), invitedBy: 'u1',
        } as any);
        expect(await authService.getInviteInfo('inv-exp')).toBeNull();
        expect(await authService.getInviteInfo('inv-used')).toBeNull();
    });

    it('isSetUp reflects whether any tenant-scoped user exists (C-10 ③-B)', async () => {
        expect(await authService.isSetUp()).toBe(false);
        await testDb.insert(users).values({
            id: 'u-owner', tenantId: 't1', email: 'owner@example.com',
            passwordHash: 'x', role: 'owner', createdAt: new Date(),
        });
        expect(await authService.isSetUp()).toBe(true);
    });

    it('scopes a reset token to the tenant and skips deleted rows, exactly as login does', async () => {
        // users.email is unique per (tenant, email), not globally. The old
        // lookup took whichever row D1 returned first — another tenant's, or a
        // soft-deleted one — and minted a reset token for it.
        const email = 'shared@example.com';
        await testDb.insert(tenants).values({ id: 't2', slug: 'other', createdAt: new Date() });
        await testDb.insert(users).values([
            { id: 'u-other-tenant', tenantId: 't2', email, passwordHash: 'x', role: 'owner', createdAt: new Date() },
            { id: 'u-deleted', tenantId: 't1', email, passwordHash: 'x', role: 'owner', createdAt: new Date(), deletedAt: new Date() },
            { id: 'u-mine', tenantId: 't1', email, passwordHash: 'x', role: 'owner', createdAt: new Date() },
        ]);

        const token = await authService.createPasswordResetToken(email, 't1');
        expect(token).toBeDefined();
        expect(mockKV.put).toHaveBeenCalledWith(
            `pw_reset:${token}`,
            expect.stringMatching(/^u-mine:/),
            expect.anything(),
        );
    });

    it('should handle password reset flow via KV', async () => {
        const email = 'reset@example.com';
        await testDb.insert(users).values({
            id: 'u-reset',
            tenantId: 't1',
            email,
            passwordHash: 'old',
            role: 'owner',
            createdAt: new Date(),
        });

        const token = await authService.createPasswordResetToken(email, 't1');
        expect(token).toBeDefined();
        
        (mockKV.get as any).mockResolvedValue('u-reset');

        await authService.resetPassword(token!, 'new-pass');

        const updatedUser = await testDb.select().from(users).where(eq(users.id as any, 'u-reset')).get();
        expect(updatedUser).toBeDefined();
        const [valid] = await verifyPassword('new-pass', updatedUser!.passwordHash);
        expect(valid).toBe(true);
        // Reset should also write a strongly-consistent D1 invalidation marker.
        const marker = await testDb.select().from(schema.sessionInvalidations)
            .where(eq(schema.sessionInvalidations.subject, 'u-reset')).get();
        expect(marker).toBeDefined();
        expect(marker?.reason).toBe('reset');
    });

    it('should reject a reset token that predates the last password change', async () => {
        await testDb.insert(users).values({
            id: 'u-stale',
            tenantId: 't1',
            email: 'stale@example.com',
            passwordHash: 'old',
            role: 'owner',
            createdAt: new Date(),
        });

        // Reset token issued at t=1000, but password was changed at t=2000.
        await mockKV.put('pw_reset:stale-token', 'u-stale:1000');
        await testDb.insert(schema.sessionInvalidations).values({
            subject: 'u-stale', invalidatedAt: 2000, reason: 'password_change', createdAt: 2000,
        });

        await expect(authService.resetPassword('stale-token', 'new-pass'))
            .rejects.toThrow('Invalid or expired reset token');

        // Stale token should have been scrubbed from KV as a side effect.
        expect(await mockKV.get('pw_reset:stale-token')).toBeNull();
    });
});
