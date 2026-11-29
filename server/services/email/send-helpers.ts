import { logger } from '../../lib/logger';
import type { EmailSuppressionPort } from '../../lib/email/suppression';
import { arrayBufferToBase64 } from './html-helpers';

/**
 * Send-path recipient gates + attachment shaping, split out of
 * `EmailBaseService.performSend` when `base.ts` crossed the 400-line gate.
 * Pure movement: the bodies below are byte-identical to the inline blocks
 * they replace, with the service's ports passed in as arguments.
 */

export type EmailPreferencesPort = { isMuted(classId: string, email: string): Promise<boolean> };

export type EmailAttachmentInput = { filename: string; content: ArrayBuffer | string; contentType?: string };

/**
 * WH-3 — suppression gate: drop recipients that hard-bounced or complained
 * for this tenant BEFORE the provider call (mirrors the SMS opt-out gate).
 * Normalize each recipient EXACTLY as the webhook receiver stores them
 * (`.trim().toLowerCase()`) or the lookup silently never matches. FAIL-OPEN:
 * this is a best-effort deliverability guard, NOT a security control — a
 * lookup error must never block a legitimate send (the recipient stays).
 * Returns the recipients still allowed; an empty array means every
 * recipient was suppressed (the caller answers with the benign skip shape).
 */
export async function filterSuppressedRecipients(
    to: string[],
    suppression: EmailSuppressionPort,
): Promise<string[]> {
    const checked = await Promise.all(
        to.map(async (addr) => {
            const normalized = addr.trim().toLowerCase();
            try {
                return { addr, suppressed: await suppression.isSuppressed(normalized) };
            } catch {
                return { addr, suppressed: false }; // fail-open on lookup error
            }
        }),
    );
    const allowed = checked.filter((r) => !r.suppressed).map((r) => r.addr);
    const suppressedCount = to.length - allowed.length;
    if (suppressedCount > 0) {
        // NO email/PII in the log — count only.
        logger.warn('[email] recipient(s) suppressed — skipping', { suppressedCount });
    }
    return allowed;
}

/**
 * The recipient's preference. Only reachable when the send NAMED what
 * it is — an unclassified send cannot be matched against "Jane muted
 * review requests", and applying a preference by guesswork would be
 * worse than applying none. FAIL-OPEN per recipient, exactly like the
 * suppression gate above: a failed query must never be the reason
 * someone did not hear from us, because nobody reports mail that never
 * arrived. Returns the recipients still wanted; an empty array means
 * every recipient muted this class (the caller answers with the benign
 * skip shape).
 */
export async function filterMutedRecipients(
    to: string[],
    preferences: EmailPreferencesPort,
    classId: string,
): Promise<string[]> {
    const checked = await Promise.all(
        to.map(async (addr) => {
            try {
                return { addr, muted: await preferences.isMuted(classId, addr) };
            } catch {
                return { addr, muted: false };
            }
        }),
    );
    const wanted = checked.filter((r) => !r.muted).map((r) => r.addr);
    if (wanted.length !== to.length) {
        // NO email/PII in the log — count and class only.
        logger.info('[email] recipient(s) muted this class — skipping', {
            classId, mutedCount: to.length - wanted.length,
        });
    }
    return wanted;
}

/** Build the Resend-shaped attachments (base64 encode) before passing to provider. */
export function buildProviderAttachments(
    attachments: EmailAttachmentInput[] | undefined,
): Array<{ filename: string; content: string; content_type?: string }> | undefined {
    return attachments && attachments.length > 0
        ? attachments.map(a => {
            const base64 = typeof a.content === 'string'
                ? btoa(unescape(encodeURIComponent(a.content)))
                : arrayBufferToBase64(a.content);
            const out: { filename: string; content: string; content_type?: string } = {
                filename: a.filename,
                content: base64,
            };
            if (a.contentType) out.content_type = a.contentType;
            return out;
        })
        : undefined;
}
