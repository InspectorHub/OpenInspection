/**
 * Push credentials, read from the deployment environment — and only there.
 *
 * WHY NOT PER-WORKSPACE SECRETS. Every other integration here takes a
 * workspace's own key, because a workspace's QuickBooks or Twilio account is
 * theirs. A push token is not like that: it is issued to one installed app
 * identity (one Firebase project on Android, one bundle id on iOS), and only
 * credentials for THAT identity can deliver to it. A workspace cannot bring
 * its own Firebase project for the app its inspectors installed, so a
 * per-workspace setting would be a control that cannot work. The deployment
 * that publishes the app holds the credentials; a self-hosted deployment
 * that builds its own app supplies its own here. See
 * docs/integrations/push-notifications.md.
 *
 * UNCONFIGURED IS A NORMAL STATE. With no credentials — the default for a
 * self-hosted deployment — push simply does not happen: devices may still
 * register, notifications still land in the in-app inbox, and nothing
 * errors. Each platform is configured independently; Android can be live
 * while iOS is not.
 */
import {
    parseServiceAccountJson,
    type GoogleServiceAccount,
} from '../../lib/ai/credentials/google-service-account';
import { logger } from '../../lib/logger';

/** The environment names push reads. Byte-identical wherever they are set. */
export interface PushEnv {
    /** Firebase service-account JSON document, supplied whole (Android/FCM). */
    PUSH_FCM_SERVICE_ACCOUNT?: string;
    /** APNs auth key (.p8) contents, PEM form (iOS). */
    PUSH_APNS_KEY?: string;
    /** The APNs key's id, as shown beside the key in the developer account. */
    PUSH_APNS_KEY_ID?: string;
    /** The Apple developer team id the key belongs to. */
    PUSH_APNS_TEAM_ID?: string;
    /** APNs topic — the app's bundle id. Defaults to the published app's. */
    PUSH_APNS_TOPIC?: string;
    /** `production` (default, includes TestFlight) or `sandbox` (development builds). */
    PUSH_APNS_ENVIRONMENT?: string;
}

/** The published app's bundle id, which is its APNs topic. */
const DEFAULT_APNS_TOPIC = 'io.inspectorhub.app';

export interface FcmConfig {
    projectId: string;
    account: GoogleServiceAccount;
}

export interface ApnsConfig {
    keyPem: string;
    keyId: string;
    teamId: string;
    topic: string;
    host: 'api.push.apple.com' | 'api.sandbox.push.apple.com';
}

export interface PushConfig {
    fcm: FcmConfig | null;
    apns: ApnsConfig | null;
}

/**
 * A credential value that is actually there. Typed as a string, but a vars
 * binding can carry a number, boolean or object where a secret string was
 * meant — that is a malformed credential, and it must read as absent here
 * (the platform resolves off below) rather than throw on every request
 * that touches notifications, device registration, or the cron probe.
 */
const present = (value: unknown): string | null =>
    typeof value === 'string' && value.trim() !== '' ? value.trim() : null;

/** Set, but not a string: present-and-malformed, as opposed to absent. */
const malformed = (value: unknown): boolean =>
    value !== undefined && value !== null && typeof value !== 'string';

/**
 * Read the deployment's push credentials. Never throws and never logs a
 * value: a half-configured platform resolves to OFF for that platform, with
 * one log line naming the fields that are missing — the same posture as the
 * deployment AI credential, for the same reason (a malformed credential is
 * an operator's typo, and the feature being off is the honest answer).
 */
/**
 * Memoised on the raw values: resolution runs per request in the DI
 * middleware, and a malformed credential must log once per isolate, not
 * once per request. The values themselves are the key and are never logged.
 */
let memo: { key: string; config: PushConfig } | null = null;

/** Test seam: forget the memoised config (shared-project setup calls this after each file). */
export function resetPushConfigMemo(): void {
    memo = null;
}

export function resolvePushConfig(env: PushEnv | null | undefined): PushConfig {
    // The never-throws contract covers the container too: no env object at
    // all is the same state as an env object with no push bindings.
    const source: PushEnv = env ?? {};
    // Type-tagged, so a malformed numeric key id can never memo-collide
    // with the same digits supplied correctly as a string.
    const key = [
        source.PUSH_FCM_SERVICE_ACCOUNT, source.PUSH_APNS_KEY, source.PUSH_APNS_KEY_ID,
        source.PUSH_APNS_TEAM_ID, source.PUSH_APNS_TOPIC, source.PUSH_APNS_ENVIRONMENT,
    ].map((value: unknown) => (typeof value === 'string' ? `s:${value}` : value === undefined ? '' : `x:${typeof value}`))
        .join('\0');
    if (memo?.key === key) return memo.config;
    const config = { fcm: resolveFcm(source), apns: resolveApns(source) };
    memo = { key, config };
    return config;
}

function resolveFcm(env: PushEnv): FcmConfig | null {
    if (malformed(env.PUSH_FCM_SERVICE_ACCOUNT)) {
        logger.warn('push: PUSH_FCM_SERVICE_ACCOUNT is not a string; Android push is off', {
            missing: 'PUSH_FCM_SERVICE_ACCOUNT (not a string)',
        });
        return null;
    }
    const raw = present(env.PUSH_FCM_SERVICE_ACCOUNT);
    if (raw === null) return null;
    const parsed = parseServiceAccountJson(raw);
    if (!parsed.ok) {
        logger.warn('push: FCM service account is unusable; Android push is off', {
            missing: parsed.missing.join(', '),
        });
        return null;
    }
    if (!parsed.account.project_id) {
        logger.warn('push: FCM service account has no project_id; Android push is off', {
            missing: 'project_id',
        });
        return null;
    }
    const privateKey = normalizePrivateKeyPem(parsed.account.private_key);
    if (privateKey === null) {
        // Same posture as the APNs key: a private key that is not PEM
        // shaped fails HERE, once, instead of resolving as configured and
        // retrying every notice at send time until its window closes.
        logger.warn('push: FCM service account private_key is not a PEM private key; Android push is off', {
            missing: 'private_key (malformed PEM)',
        });
        return null;
    }
    return {
        projectId: parsed.account.project_id,
        account: { ...parsed.account, private_key: privateKey },
    };
}

function resolveApns(env: PushEnv): ApnsConfig | null {
    const keyPem = present(env.PUSH_APNS_KEY);
    const keyId = present(env.PUSH_APNS_KEY_ID);
    const teamId = present(env.PUSH_APNS_TEAM_ID);
    if (keyPem === null && keyId === null && teamId === null) return null;
    const missing = [
        ...(keyPem === null ? ['PUSH_APNS_KEY'] : []),
        ...(keyId === null ? ['PUSH_APNS_KEY_ID'] : []),
        ...(teamId === null ? ['PUSH_APNS_TEAM_ID'] : []),
    ];
    if (missing.length > 0) {
        logger.warn('push: APNs credentials are incomplete; iOS push is off', {
            missing: missing.join(', '),
        });
        return null;
    }
    const pem = normalizePrivateKeyPem(keyPem as string);
    if (pem === null) {
        // A malformed key must fail HERE, at resolution, not as a refused
        // send on every notice: off-with-a-log-line is the honest state,
        // and the log names the field without ever quoting its value.
        logger.warn('push: PUSH_APNS_KEY is not a PEM private key; iOS push is off', {
            missing: 'PUSH_APNS_KEY (malformed PEM)',
        });
        return null;
    }
    if (malformed(env.PUSH_APNS_ENVIRONMENT) || malformed(env.PUSH_APNS_TOPIC)) {
        // Present but not a string is a malformed setting, not an absent
        // one: defaulting the host or topic would guess, and a guessed
        // host fails looking exactly like a bad credential.
        logger.warn('push: PUSH_APNS_ENVIRONMENT or PUSH_APNS_TOPIC is not a string; iOS push is off', {});
        return null;
    }
    const environment = present(env.PUSH_APNS_ENVIRONMENT) ?? 'production';
    if (environment !== 'production' && environment !== 'sandbox') {
        // No guessed host: a development token sent to the production host
        // (or the reverse) fails looking exactly like a bad credential.
        logger.warn('push: PUSH_APNS_ENVIRONMENT is not production or sandbox; iOS push is off', {});
        return null;
    }
    return {
        keyPem: pem,
        keyId: keyId as string,
        teamId: teamId as string,
        topic: present(env.PUSH_APNS_TOPIC) ?? DEFAULT_APNS_TOPIC,
        host: environment === 'sandbox' ? 'api.sandbox.push.apple.com' : 'api.push.apple.com',
    };
}

/** Whether this deployment can deliver to a platform at all. */
export function pushConfiguredFor(config: PushConfig, platform: 'android' | 'ios'): boolean {
    return platform === 'android' ? config.fcm !== null : config.apns !== null;
}

/** Whether either platform is configured — the sweep's cheap gate. */
export function anyPushConfigured(config: PushConfig): boolean {
    return config.fcm !== null || config.apns !== null;
}

/**
 * A private key's PEM contents — the APNs .p8, or the FCM service
 * account's `private_key` — checked for shape before anything tries to
 * sign with them. Two operator realities are handled: a secret pasted
 * through a shell or dashboard often arrives with literal `\n` escapes
 * instead of newlines (normalised here, since that is the same key), and
 * a truncated or wrong-file paste (a certificate, a bare base64 blob,
 * half a key) is refused outright. The base64 body must decode and be
 * long enough to be a PKCS#8 key; whether it truly is one is proven at
 * first sign, which already fails soft.
 */
function normalizePrivateKeyPem(raw: string): string | null {
    const text = raw.replace(/\\n/g, '\n').trim();
    const match = /^-----BEGIN PRIVATE KEY-----\s+([A-Za-z0-9+/=\s]+?)\s+-----END PRIVATE KEY-----$/.exec(text);
    if (!match) return null;
    const body = (match[1] as string).replace(/\s+/g, '');
    if (body.length < 100) return null;
    try {
        const der = atob(body);
        // The shortest key either provider uses (a P-256 PKCS#8 key) is
        // ~138 bytes; anything far shorter is not one, whatever its
        // header claims.
        if (der.length < 100) return null;
    } catch {
        return null;
    }
    return text;
}
