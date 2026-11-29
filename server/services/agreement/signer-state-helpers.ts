import { and, asc, eq } from 'drizzle-orm';
import { agreementRequests, agreementSigners } from '../../lib/db/schema';
import type { AgreementServiceBase } from './base';
import { insertDefaultSigner } from './default-signer';

export const MAX_CLAIM_ATTEMPTS = 3;
export const NOT_SIGNABLE = 'Agreement is no longer signable';
export const SIGNING_IN_FLIGHT = 'This signature is still being recorded. Please try again in a moment.';

type Drizzle = ReturnType<AgreementServiceBase['getDrizzle']>;

/** Rows a statement changed, from either driver's result shape (D1: `meta.changes`; the test driver: `changes`). */
export function rowsChanged(result: unknown): number {
    const r = result as { changes?: number; meta?: { changes?: number } } | undefined;
    return r?.meta?.changes ?? r?.changes ?? 0;
}

/** Reload all signers of an envelope ordered by creation. */
export async function loadSignerRows(db: Drizzle, requestId: string) {
    return db.select().from(agreementSigners)
        .where(eq(agreementSigners.requestId, requestId))
        .orderBy(asc(agreementSigners.createdAt))
        .all();
}

/**
 * Synthesize a single default client signer for a legacy envelope that has
 * none (created via the pre-envelope-v2 `createSigningRequest` path). The
 * signer mirrors the envelope's client + status and carries no link token
 * (tokenHash/tokenEnc NULL) — the legacy plaintext envelope token remains
 * the distributed link. Shared by `getSignerByPresentedToken` (public
 * resolution) and `findOrCreate` (in-app reuse) so the two stay identical.
 */
export async function synthesizeDefaultSignerRow(db: Drizzle, envelope: typeof agreementRequests.$inferSelect): Promise<typeof agreementSigners.$inferSelect> {
    return insertDefaultSigner(db, envelope);
}

/** Whether the envelope row is `expired` right now (read again, not from a snapshot). */
export async function isEnvelopeExpired(db: Drizzle, envelope: typeof agreementRequests.$inferSelect): Promise<boolean> {
    const row = (await db.select({ status: agreementRequests.status }).from(agreementRequests).where(and(eq(agreementRequests.id, envelope.id), eq(agreementRequests.tenantId, envelope.tenantId), eq(agreementRequests.tenantId, envelope.tenantId))).limit(1))[0];
    return row?.status === 'expired';
}
