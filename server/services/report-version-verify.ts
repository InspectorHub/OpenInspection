import { drizzle } from 'drizzle-orm/d1';
import { and, eq } from 'drizzle-orm';
import { reportVersions } from '../lib/db/schema';
import { sha256Hex } from '../lib/sha256';
import { SigningKeyService, base64UrlDecode } from './signing-key.service';
import type { PackKey } from '../lib/esign/chain-verify';
import { verifySignatureWithArchivedKeys } from './data-package/archived-evidence.service';

/**
 * Token verification for one published version, split out of
 * `ReportVersionService` when that file crossed the 400-line gate. Pure
 * movement: the body is byte-identical to the `verifyByToken` method it
 * replaces, with the service's constructor state (`db`, the signing-key
 * secrets) passed in as arguments. The method on the service delegates
 * here, so every caller keeps working unchanged.
 */
export async function verifyReportVersionByToken(
    d1: D1Database,
    encryptionSecret: string,
    previousSecrets: readonly string[],
    token: string,
    archivedKeys: readonly PackKey[] = [],
) {
    const db = drizzle(d1);
    const row = await db.select().from(reportVersions)
        .where(eq(reportVersions.verificationToken, token)).get();
    if (!row) return null;

    const legacy = !row.contentHash || !row.signature;
    const recomputed = await sha256Hex(row.snapshotJson);
    const hashValid = !legacy && recomputed === row.contentHash;

    // Verified against the key THIS row was sealed with, resolved by the
    // fingerprint it recorded — not the tenant's current key. Reading the
    // current one would make every version published before a key rotation
    // report `signatureValid: false` on the public verifier page, which says
    // "this document does not check out" about a document that does.
    let signatureValid = false;
    let keyMissing = false;
    if (!legacy) {
        const signing = SigningKeyService.fromSecrets(d1, encryptionSecret, previousSecrets);
        const pub = row.keyFingerprint
            ? await signing.getPublicKeyByFingerprint(row.tenantId, row.keyFingerprint)
            : null;
        if (pub) {
            signatureValid = await crypto.subtle.verify(
                { name: 'Ed25519' }, pub.publicKey,
                base64UrlDecode(row.signature!) as unknown as ArrayBuffer,
                new TextEncoder().encode(recomputed),
            );
        } else if (row.keyFingerprint) {
            // J5 — a restored report was signed by the SOURCE workspace's
            // key, absent from this tenant's live table. Verify with the
            // matching key from the byte-identical archive; null means no
            // archived key matched (still keyMissing), never fabricated.
            const archived = await verifySignatureWithArchivedKeys(
                row.keyFingerprint, row.signature!, recomputed, archivedKeys,
            );
            keyMissing = archived === null;
            signatureValid = archived === true;
        } else {
            keyMissing = true;
        }
    }

    let chainValid: boolean;
    if (row.versionNumber > 1) {
        // Walk the chain within this REPORT. Reading by inspection would
        // pick up the other report's version and report a valid chain as
        // broken (or worse, a broken one as valid) the moment an order
        // delivers more than one document.
        const prev = await db.select().from(reportVersions).where(and(
            eq(reportVersions.tenantId, row.tenantId),
            row.reportId
                ? eq(reportVersions.reportId, row.reportId)
                : eq(reportVersions.inspectionId, row.inspectionId),
            eq(reportVersions.versionNumber, row.versionNumber - 1),
        )).get();
        chainValid = !!prev && prev.contentHash === row.prevHash;
    } else {
        chainValid = row.prevHash == null;
    }

    return {
        inspectionId:  row.inspectionId,
        versionNumber: row.versionNumber,
        isAmendment:   row.isAmendment,
        // Public contract (app/routes/public/v.$token.tsx formatDate) is
        // unix SECONDS — independent of the column's own Date storage type.
        publishedAt:   Math.floor(row.publishedAt.getTime() / 1000),
        contentHash:   row.contentHash ?? null,
        keyFingerprint: row.keyFingerprint ?? null,
        legacy,
        hashValid,
        signatureValid,
        keyMissing,
        chainValid,
    };
}
