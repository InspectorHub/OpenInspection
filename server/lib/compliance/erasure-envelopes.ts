// Agreement-envelope location for erasure: find the envelopes a subject
// touches and split them into evidence-bearing vs true drafts. Extracted
// verbatim from ./erasure-orchestrator (this file sits on the size ratchet).
// Behavior-preserving: bodies are byte-identical moves apart from the
// mechanical re-indent + `db` parameter (the caller passed `rawDb as any`).

import { and, eq, inArray } from 'drizzle-orm';
import { agreementRequests, agreementSigners } from '../db/schema';
import { toMs } from './db-row-utils';

export interface LocatedEnvelopes {
    evidenceEnvelopes: Array<{ id: string; status: string; signedAt: unknown }>;
    draftEnvelopes: Array<{ id: string; status: string; signedAt: unknown }>;
    earliestSignerSignedAt: Map<string, number>;
}

/**
 * Locate the agreement envelopes for `subjectEmail` within `tenantId` and
 * split them into evidence-bearing (erase in place) vs true drafts (delete).
 * See the policy comment at the top of ./erasure-orchestrator.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function locateEnvelopes(db: any, tenantId: string, subjectEmail: string): Promise<LocatedEnvelopes> {
    // ── Locate agreement envelopes for the subject (signed vs draft split) ────
    // Envelopes the subject is the named client on, OR is a signer on.
    const byClient = await db.select().from(agreementRequests)
        .where(and(eq(agreementRequests.tenantId, tenantId), eq(agreementRequests.clientEmail, subjectEmail)))
        .all();
    const signerRows = await db.select().from(agreementSigners)
        .where(and(eq(agreementSigners.tenantId, tenantId), eq(agreementSigners.email, subjectEmail)))
        .all();

    const reqIdsFromSigners: string[] = signerRows.map((s: { requestId: string }) => s.requestId);
    const envelopes = byClient as Array<{ id: string; status: string; signedAt: unknown }>;
    if (reqIdsFromSigners.length > 0) {
        const extra = await db.select().from(agreementRequests)
            .where(and(eq(agreementRequests.tenantId, tenantId), inArray(agreementRequests.id, reqIdsFromSigners)))
            .all();
        const seen = new Set(envelopes.map((e) => e.id));
        for (const e of extra as typeof envelopes) if (!seen.has(e.id)) { envelopes.push(e); seen.add(e.id); }
    }

    // An envelope holds retainable signed EVIDENCE if the envelope itself is
    // signed OR ANY of its signer rows has signed — even when the envelope is
    // still incomplete (e.g. completionPolicy 'all', one signer signed, others
    // pending; envelope status 'viewed'/'sent', signed_at NULL). Such a partial
    // envelope already carries collected signature evidence (image + IP + UA +
    // audit chain) that must be ERASED-IN-PLACE-and-retained, never hard-deleted.
    // Load, in ONE grouped query (tenant-scoped, no N+1), the request ids that
    // have at least one signed signer row, and the EARLIEST signer signed_at per
    // request (used to anchor retentionExpiry when the envelope's own signedAt is
    // NULL). Only envelopes where NO signer has EVER signed are true drafts.
    const earliestSignerSignedAt = new Map<string, number>();
    const envelopeIds = envelopes.map((e) => e.id);
    if (envelopeIds.length > 0) {
        const allSigners = await db.select().from(agreementSigners)
            .where(and(eq(agreementSigners.tenantId, tenantId), inArray(agreementSigners.requestId, envelopeIds)))
            .all();
        for (const s of allSigners as Array<{ requestId: string; status: string; signedAt: unknown }>) {
            const sMs = toMs(s.signedAt);
            const hasSigned = s.status === 'signed' || sMs != null;
            if (!hasSigned) continue;
            if (sMs != null) {
                const prev = earliestSignerSignedAt.get(s.requestId);
                if (prev == null || sMs < prev) earliestSignerSignedAt.set(s.requestId, sMs);
            } else if (!earliestSignerSignedAt.has(s.requestId)) {
                // Signed signer without a timestamp: record presence; a later row
                // with a real timestamp may still tighten the anchor.
                earliestSignerSignedAt.set(s.requestId, Number.POSITIVE_INFINITY);
            }
        }
    }
    const hasSignedEvidence = (e: { id: string; status: string; signedAt: unknown }) =>
        e.status === 'signed' || toMs(e.signedAt) != null || earliestSignerSignedAt.has(e.id);
    const evidenceEnvelopes = envelopes.filter(hasSignedEvidence);
    const draftEnvelopes = envelopes.filter((e) => !hasSignedEvidence(e));
    return { evidenceEnvelopes, draftEnvelopes, earliestSignerSignedAt };
}
