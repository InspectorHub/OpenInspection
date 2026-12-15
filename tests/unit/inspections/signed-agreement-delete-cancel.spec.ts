/**
 * Cancelling or deleting an inspection that has a signed agreement.
 *
 * The behaviour, decided by the owner and kept as-is: a signed agreement does
 * not block cancelling or deleting. The delete dialog warns that an agreement
 * has been signed and that deleting removes the record for good, and the
 * signing evidence itself is never rewritten by either action.
 *
 * What "never rewritten" means in rows, pinned here at the raw-row level
 * (every column, compared as stored, not through the ORM's projection):
 *
 *   - `agreement_signers` — who signed, the signature image, when, from
 *     where. Byte-identical after a cancel AND after a delete.
 *   - `esign_audit_logs` — the hash-chained, key-signed audit trail.
 *     Byte-identical after a cancel AND after a delete. This is what the
 *     dialog's "Signing audit entries are not deleted by this action" rests
 *     on: those rows are keyed by the signing request, not the inspection.
 *   - `signing_keys` — the key history the audit rows verify against.
 *     Byte-identical after both.
 *   - `agreement_requests` — the envelope. A cancel leaves it byte-identical.
 *     A delete removes it with the rest of the inspection's own rows, which
 *     is what the dialog's erase list tells the person ("The agreements …").
 *
 * The delete half runs the real cascade the DELETE route runs; the cancel
 * half runs the real status service the cancel route calls. The one stub is
 * the automation firing after a cancel: which notices a company configured
 * for `inspection.cancelled` is that company's setting, not part of the
 * signing record, and the uncancel spec stubs the same boundary.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import * as schema from '../../../server/lib/db/schema';
import { createTestDb, setupSchema } from '../db';

vi.mock('drizzle-orm/d1', () => ({ drizzle: vi.fn() }));
import { drizzle as mockDrizzle } from 'drizzle-orm/d1';

vi.mock('../../../server/services/inspection/shared', async (importActual) => ({
    ...(await importActual<Record<string, unknown>>()),
    fireAutomation: () => Promise.resolve(),
}));

import { deleteInspectionCascade } from '../../../server/services/inspection/inspection-cascade';
import { InspectionStatusService } from '../../../server/services/inspection/inspection-status.service';

const TENANT = '00000000-0000-0000-0000-000000000001';
const INSP = 'insp-signed-1';
const REQUEST = 'req-signed-1';
const SIGNED_AT = new Date('2026-06-02T10:30:00.000Z');

/** The tables whose rows are the signing evidence, in a fixed order. */
const EVIDENCE_TABLES = ['agreement_signers', 'esign_audit_logs', 'signing_keys'] as const;

let db: BetterSQLite3Database<typeof schema>;
let sqlite: ReturnType<typeof createTestDb>['sqlite'];

/**
 * Every row of a table exactly as stored — raw column names and raw values,
 * serialised. Comparing these strings is comparing the rows byte for byte;
 * an ORM read could hide a rewrite behind a projection or a type coercion.
 */
function rawRows(table: string): string {
    const rows = sqlite.prepare(`SELECT * FROM ${table} ORDER BY id`).all();
    return JSON.stringify(rows);
}

function evidenceSnapshot(): Record<string, string> {
    return Object.fromEntries(EVIDENCE_TABLES.map((t) => [t, rawRows(t)]));
}

const emptyR2 = {
    list: async () => ({ objects: [], truncated: false, cursor: undefined }),
    delete: async () => undefined,
} as unknown as R2Bucket;

beforeEach(async () => {
    const fixture = createTestDb();
    db = fixture.db;
    sqlite = fixture.sqlite;
    await setupSchema(sqlite);
    (mockDrizzle as unknown as ReturnType<typeof vi.fn>).mockReturnValue(db);

    await db.insert(schema.tenants).values({
        id: TENANT, slug: 'acme', status: 'active',
        deploymentMode: 'shared', tier: 'free', createdAt: new Date(),
    });
    await db.insert(schema.inspections).values({
        id: INSP, tenantId: TENANT, propertyAddress: '1 St', date: '2026-06-03',
        status: 'scheduled', paymentStatus: 'unpaid', price: 50000,
        agreementRequired: true, paymentRequired: false,
        agreementSignedAt: SIGNED_AT, createdAt: new Date(),
    } as never);
    await db.insert(schema.agreements).values({
        id: 'agr-1', tenantId: TENANT, name: 'Inspection agreement',
        content: '<p>Terms</p>', version: 3, createdAt: new Date(),
    });
    await db.insert(schema.agreementRequests).values({
        id: REQUEST, tenantId: TENANT, inspectionId: INSP, agreementId: 'agr-1',
        clientEmail: 'jane@test.com', clientName: 'Jane Client', status: 'signed',
        signedAt: SIGNED_AT, sentAt: new Date('2026-06-01T09:00:00.000Z'),
        verificationToken: 'verify-token-1',
        contentSnapshot: '<p>Terms as sent</p>', contentHash: 'a'.repeat(64),
        completionPolicy: 'all', createdAt: new Date('2026-06-01T09:00:00.000Z'),
        signerLegalName: 'Jane Client', signerCompanyName: 'Acme Inspections',
    } as never);
    await db.insert(schema.agreementSigners).values([
        {
            id: 'signer-1', tenantId: TENANT, requestId: REQUEST,
            name: 'Jane Client', email: 'jane@test.com', role: 'client',
            status: 'signed', signatureBase64: 'iVBORw0KGgoAAAANSUhEUg==',
            signedAt: SIGNED_AT, ipAddress: '203.0.113.7', userAgent: 'TestBrowser/1.0',
            channel: 'remote', createdAt: new Date('2026-06-01T09:00:00.000Z'),
            languageDisclosureVersion: 2, attributionBasis: 'signing_event',
            attributedAt: SIGNED_AT,
        },
        {
            id: 'signer-2', tenantId: TENANT, requestId: REQUEST,
            name: 'John Co-client', email: 'john@test.com', role: 'co_client',
            status: 'signed', signatureBase64: 'iVBORw0KGgoAAAANSUhEUg==',
            signedAt: SIGNED_AT, ipAddress: '203.0.113.8', userAgent: 'TestBrowser/1.0',
            channel: 'remote', createdAt: new Date('2026-06-01T09:00:00.000Z'),
            languageDisclosureVersion: 2, attributionBasis: 'signing_event',
            attributedAt: SIGNED_AT,
        },
    ] as never);
    await db.insert(schema.signingKeys).values({
        id: 'key-1', tenantId: TENANT, publicKey: 'pubkey-base64url',
        privateKeyEnc: 'enc-private-key', privateKeyIv: 'iv-base64url',
        fingerprint: 'f'.repeat(64), algorithm: 'Ed25519',
        createdAt: new Date('2026-01-01T00:00:00.000Z'), retiredAt: null,
    });
    await db.insert(schema.esignAuditLogs).values([
        {
            id: 'audit-1', tenantId: TENANT, requestId: REQUEST, event: 'request.created',
            payloadJson: '{"requestId":"req-signed-1"}', prevHash: null,
            hash: '1'.repeat(64), signature: 'sig-1', keyFingerprint: 'f'.repeat(64),
            createdAt: new Date('2026-06-01T09:00:00.000Z'),
        },
        {
            id: 'audit-2', tenantId: TENANT, requestId: REQUEST, event: 'signer.signed',
            payloadJson: '{"signerId":"signer-1"}', prevHash: '1'.repeat(64),
            hash: '2'.repeat(64), signature: 'sig-2', keyFingerprint: 'f'.repeat(64),
            createdAt: SIGNED_AT,
        },
        {
            id: 'audit-3', tenantId: TENANT, requestId: REQUEST, event: 'agreement.signed',
            payloadJson: '{"status":"signed"}', prevHash: '2'.repeat(64),
            hash: '3'.repeat(64), signature: 'sig-3', keyFingerprint: 'f'.repeat(64),
            createdAt: SIGNED_AT,
        },
    ] as never);
});

describe('an inspection with a signed agreement', () => {
    it('cancels without touching the envelope, the signers, the audit trail or the keys', async () => {
        const evidenceBefore = evidenceSnapshot();
        const envelopeBefore = rawRows('agreement_requests');
        // Positive control: the snapshot really holds the seeded evidence, so
        // an empty-table comparison cannot pass this test by accident.
        expect(evidenceBefore.agreement_signers).toContain('signer-1');
        expect(evidenceBefore.esign_audit_logs).toContain('agreement.signed');
        expect(envelopeBefore).toContain('"status":"signed"');

        const service = new InspectionStatusService({} as D1Database);
        await service.cancelInspection(TENANT, INSP, 'client_cancelled', 'client moved');

        const inspection = await db.select().from(schema.inspections).all();
        expect(inspection).toHaveLength(1);
        expect(inspection[0]?.status).toBe('cancelled');
        expect(evidenceSnapshot()).toEqual(evidenceBefore);
        expect(rawRows('agreement_requests')).toBe(envelopeBefore);
    });

    it('deletes without touching the signers, the audit trail or the keys; the envelope goes with the inspection', async () => {
        const evidenceBefore = evidenceSnapshot();
        expect(evidenceBefore.agreement_signers).toContain('signer-2');
        expect(evidenceBefore.esign_audit_logs).toContain('audit-3');
        expect(evidenceBefore.signing_keys).toContain('key-1');

        await deleteInspectionCascade(db as unknown as DrizzleD1Database, emptyR2, TENANT, INSP);

        // The inspection and its envelope are gone — the record the dialog
        // warns is removed for good.
        expect(await db.select().from(schema.inspections).all()).toHaveLength(0);
        expect(rawRows('agreement_requests')).toBe('[]');
        // The signing evidence is byte-identical, row for row, column for column.
        expect(evidenceSnapshot()).toEqual(evidenceBefore);
    });
});
