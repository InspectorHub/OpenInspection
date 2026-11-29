import { isMasked } from '../lib/config-crypto';

/**
 * Live-verify NEW vendor keys BEFORE persisting (fail-closed), split out of
 * `saveSecretsImpl` in `./secrets.ts` for line-count reasons. Each probe is
 * a cheap read-only call against the vendor's API; a key that fails its
 * probe never enters the store. Returns the 422 error body on the first
 * failure, or null when every supplied new key verified (or none was new).
 * The caller renders the 422 response; the shape is unchanged.
 */
export async function verifyNewVendorKeys(
    body: Record<string, string | undefined>,
    settingAiKey: boolean,
    newAiKey: string,
): Promise<{ code: string; message: string; field: string } | null> {
    // 3. Live-verify NEW vendor keys BEFORE persisting (fail-closed). Each
    //    probe is a cheap read-only call against the vendor's API; a key that
    //    fails its probe never enters the store.
    const newSk = body.STRIPE_SECRET_KEY;
    if (newSk && !isMasked(newSk) && newSk.trim() !== '') {
        try {
            const { StripeService } = await import('../services/stripe.service');
            await new StripeService(newSk.trim()).getAccount();
        } catch {
            return {
                code: 'STRIPE_KEY_INVALID',
                message: 'Stripe rejected this secret key. Check you copied the full sk_… value from the right mode (test vs live).',
                field: 'STRIPE_SECRET_KEY',
            };
        }
    }

    const newResend = body.RESEND_API_KEY;
    if (newResend && !isMasked(newResend) && newResend.trim() !== '') {
        // Auth-only probe via the Resend provider — no hand-rolled vendor URL.
        const { ResendProvider } = await import('../lib/email/providers/resend');
        const probe = await new ResendProvider({ apiKey: newResend.trim() }).probeApiKey();
        // Network/null status: not the key's fault — let the save proceed.
        if (!probe.valid) {
            return {
                code: 'RESEND_KEY_INVALID',
                message: 'Resend rejected this API key. Check you copied the full re_… value.',
                field: 'RESEND_API_KEY',
            };
        }
    }

    if (settingAiKey) {
        const probe = await fetch(
            `https://generativelanguage.googleapis.com/v1/models?pageSize=1&key=${encodeURIComponent(newAiKey)}`,
        ).catch(() => null);
        if (probe && (probe.status === 400 || probe.status === 401 || probe.status === 403)) {
            return {
                code: 'GEMINI_KEY_INVALID',
                message: 'Google rejected this Gemini API key. Check you copied the full AIza… value.',
                field: 'GEMINI_API_KEY',
            };
        }
    }


    return null;
}
