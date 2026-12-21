/**
 * Talking to the two push providers: FCM HTTP v1 for Android, the APNs
 * provider API for iOS. One send to one device, answered as one of four
 * outcomes the delivery layer can act on:
 *
 * - `sent` — the provider accepted it.
 * - `dead-token` — the provider says this token will never work again
 *   (app uninstalled, token rotated away). The caller deletes the device.
 * - `refused` — the provider rejected THIS send for a reason retrying
 *   inside the window cannot fix and deleting the device must not follow:
 *   an environment or topic/sender mismatch (a sandbox token sent to the
 *   production host, a token issued to another app identity). The device
 *   may be perfectly alive under the right configuration, so it stays
 *   registered; the notice settles.
 * - `retry` — anything else: a provider 5xx, a network failure, a refused
 *   credential. The caller leaves the notice unsettled and the sweep tries
 *   again inside its window. A bad credential lands here deliberately: the
 *   operator fixing it within the window should see the queued pushes go
 *   out, and the log line names the status either way.
 * - `unconfigured` — this deployment has no credentials for the platform.
 *   Not an error; the caller settles the notice without sending.
 *
 * Nothing provider-shaped is logged beyond a status and a reason code:
 * never the token, never the payload, never a response body verbatim (an
 * error body can quote the request back).
 */
import { createServiceAccountTokenSource } from '../../lib/ai/credentials/google-service-account';
import { pemToBuf, base64UrlEncodeBytes, base64UrlEncodeString } from '../../lib/jwt-keyring';
import { logger } from '../../lib/logger';
import type { ApnsConfig, FcmConfig, PushConfig } from './config';
import { apnsPayload, fcmMessage, type PushContent, type PushSendOptions } from './payload';

export type PushSendOutcome = 'sent' | 'dead-token' | 'refused' | 'retry' | 'unconfigured';

export type PushFetch = (url: string, init: RequestInit) => Promise<Response>;

/** A push send must never hold the act that produced the notice hostage. */
const SEND_TIMEOUT_MS = 10_000;

const defaultFetch: PushFetch = (url, init) =>
    fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(SEND_TIMEOUT_MS) });

/** The only scope FCM accepts for sending. */
const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

export async function sendPush(
    config: PushConfig,
    platform: 'android' | 'ios',
    token: string,
    content: PushContent,
    fetchImpl: PushFetch = defaultFetch,
    options: PushSendOptions = {},
): Promise<PushSendOutcome> {
    if (platform === 'android') {
        if (config.fcm === null) return 'unconfigured';
        return sendFcm(config.fcm, token, content, fetchImpl, options);
    }
    if (config.apns === null) return 'unconfigured';
    return sendApns(config.apns, token, content, fetchImpl, options);
}

async function sendFcm(
    config: FcmConfig,
    token: string,
    content: PushContent,
    fetchImpl: PushFetch,
    options: PushSendOptions,
): Promise<PushSendOutcome> {
    let accessToken: string;
    try {
        // The same service-account exchange the deployment AI credential
        // uses, scoped to messaging. Cached per isolate by that module.
        accessToken = await createServiceAccountTokenSource(config.account, {
            providerId: 'fcm',
            scope: FCM_SCOPE,
        }).getAccessToken();
    } catch (err) {
        logger.warn('push: FCM credential exchange failed', {
            error: err instanceof Error ? err.message : 'unknown',
        });
        return 'retry';
    }
    let res: Response;
    try {
        res = await fetchImpl(
            `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(config.projectId)}/messages:send`,
            {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${accessToken}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify(fcmMessage(token, content, options)),
            },
        );
    } catch {
        logger.warn('push: FCM send did not reach the provider', {});
        return 'retry';
    }
    if (res.ok) return 'sent';
    const error = await fcmError(res);
    if (res.status === 404 || error.code === 'UNREGISTERED') return 'dead-token';
    // SENDER_ID_MISMATCH: the token belongs to another Firebase project —
    // a deployment configuration fact, not a dead device. Deleting the
    // registration would punish the phone for the operator's mismatch and
    // lose it for when the configuration is corrected.
    if (error.code === 'SENDER_ID_MISMATCH') {
        logger.warn('push: FCM sender id mismatch; device kept, check the service account project', {
            status: res.status, errorCode: error.code,
        });
        return 'refused';
    }
    // INVALID_ARGUMENT is a malformed request. When Google names the token
    // field, the token itself is unusable and the device goes; when it
    // names anything else (our payload), the device is innocent.
    if (error.code === 'INVALID_ARGUMENT') {
        if (error.tokenField) return 'dead-token';
        logger.warn('push: FCM rejected the message shape; device kept', {
            status: res.status, errorCode: error.code,
        });
        return 'refused';
    }
    logger.warn('push: FCM refused a send', { status: res.status, errorCode: error.code ?? 'none' });
    return 'retry';
}

/**
 * The FCM-specific error code from an error body (`UNREGISTERED`,
 * `SENDER_ID_MISMATCH`, …), or null. Only the code is read out — the
 * message beside it can quote the token.
 */
async function fcmError(res: Response): Promise<{ code: string | null; tokenField: boolean }> {
    const body = await res.json().catch(() => null) as {
        error?: {
            details?: Array<{
                errorCode?: unknown;
                fieldViolations?: Array<{ field?: unknown }>;
            }>;
        };
    } | null;
    let code: string | null = null;
    let tokenField = false;
    for (const detail of body?.error?.details ?? []) {
        if (typeof detail.errorCode === 'string') code = detail.errorCode;
        for (const violation of detail.fieldViolations ?? []) {
            if (typeof violation.field === 'string' && violation.field.includes('token')) {
                tokenField = true;
            }
        }
    }
    return { code, tokenField };
}

async function sendApns(
    config: ApnsConfig,
    token: string,
    content: PushContent,
    fetchImpl: PushFetch,
    options: PushSendOptions,
): Promise<PushSendOutcome> {
    let jwt: string;
    try {
        jwt = await apnsJwt(config);
    } catch {
        // A key that will not import is an operator's malformed credential.
        // The key material itself is never logged.
        logger.warn('push: APNs key could not be read; iOS push is not sending', {});
        return 'retry';
    }
    let res: Response;
    try {
        res = await fetchImpl(`https://${config.host}/3/device/${encodeURIComponent(token)}`, {
            method: 'POST',
            headers: {
                authorization: `bearer ${jwt}`,
                'apns-topic': config.topic,
                'apns-push-type': 'alert',
                'apns-priority': '10',
                // Replace, never stack, if this notice is sent twice.
                'apns-collapse-id': content.data.notificationId ?? '',
                // Bound Apple's offline holding to the delivery window,
                // the same bound FCM gets as its ttl.
                ...(options.ttlSeconds !== undefined
                    ? { 'apns-expiration': String(Math.floor(Date.now() / 1000) + Math.max(0, Math.floor(options.ttlSeconds))) }
                    : {}),
                'content-type': 'application/json',
            },
            body: JSON.stringify(apnsPayload(content, options)),
        });
    } catch {
        logger.warn('push: APNs send did not reach the provider', {});
        return 'retry';
    }
    if (res.ok) return 'sent';
    const reason = await apnsReason(res);
    // ONLY 410/Unregistered means the token is finished (app uninstalled).
    // BadDeviceToken and DeviceTokenNotForTopic usually mean the token was
    // issued for the other environment (sandbox vs production) or another
    // topic — a configuration mismatch. Deleting the device for that
    // would destroy a live registration the moment an operator flips the
    // environment, so it settles and stays.
    if (res.status === 410 || reason === 'Unregistered') {
        return 'dead-token';
    }
    if (reason === 'BadDeviceToken' || reason === 'DeviceTokenNotForTopic' || reason === 'BadTopic') {
        logger.warn('push: APNs token/topic mismatch; device kept, check PUSH_APNS_ENVIRONMENT and topic', {
            status: res.status, reason,
        });
        return 'refused';
    }
    logger.warn('push: APNs refused a send', { status: res.status, reason: reason ?? 'none' });
    return 'retry';
}

/** The APNs `reason` string from an error body, or null. */
async function apnsReason(res: Response): Promise<string | null> {
    const body = await res.json().catch(() => null) as { reason?: unknown } | null;
    return typeof body?.reason === 'string' ? body.reason : null;
}

/**
 * The APNs provider token: an ES256 JWT signed with the .p8 key. Apple
 * wants it reused — minted no more than once per 20 minutes, valid for an
 * hour — so it is cached per isolate, keyed by team and key id, and
 * refreshed at 50 minutes. Not routed through the session keyring: that
 * stamps this product's own key-version header, which APNs does not read;
 * what is shared is the byte plumbing.
 */
const apnsJwtCache = new Map<string, { jwt: string; mintedAtMs: number }>();
const APNS_JWT_REUSE_MS = 50 * 60 * 1000;

export function resetApnsJwtCache(): void {
    apnsJwtCache.clear();
}

async function apnsJwt(config: ApnsConfig, nowMs: number = Date.now()): Promise<string> {
    const cacheKey = `${config.teamId}\0${config.keyId}`;
    const cached = apnsJwtCache.get(cacheKey);
    if (cached && nowMs - cached.mintedAtMs < APNS_JWT_REUSE_MS) return cached.jwt;

    const key = await crypto.subtle.importKey(
        'pkcs8',
        pemToBuf(config.keyPem),
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['sign'],
    );
    const header = { alg: 'ES256', kid: config.keyId };
    const claims = { iss: config.teamId, iat: Math.floor(nowMs / 1000) };
    const signingInput = `${base64UrlEncodeString(JSON.stringify(header))}.`
        + `${base64UrlEncodeString(JSON.stringify(claims))}`;
    const sig = await crypto.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        key,
        new TextEncoder().encode(signingInput),
    );
    const jwt = `${signingInput}.${base64UrlEncodeBytes(new Uint8Array(sig))}`;
    apnsJwtCache.set(cacheKey, { jwt, mintedAtMs: nowMs });
    return jwt;
}
