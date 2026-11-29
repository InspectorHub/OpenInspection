import { EmailService } from '../../services/email.service';
import { EmailTemplateRenderer } from '../email-templates/renderer';
import { maybeMetering } from '../../services/metering.service';
import { currentPeriodKey } from '../usage/period';
import { resolveEmailProvider } from './resolve-provider';
import { buildEmailSuppression } from './suppression';
import { buildEmailDedupe } from './dedupe';
import { buildNotificationPreferences } from '../notifications/preference-port';
import { buildUnsubscribeLinks } from '../notifications/unsubscribe-footer';
import { resolveTurnstileSiteKey } from '../middleware/bot-protection';
import { buildOutboundCoolingWindow, coolingWindowApplies, type HumanVerifier } from './outbound-cooling-window';
import { getDeploymentProfile } from '../deployment-profile';
import { logger } from '../logger';
import { ResendProvider } from './providers/resend';
import { RecordingEmailProvider } from './providers/recording';
import { drizzle } from 'drizzle-orm/d1';
import { selectEmailPath, platformResendKey } from '../integrations/email-source';
import type { PlanQuotaGuard } from '../../features/plan-quota/guard';
import { loadTenantEmailConfig, type LoadedEmailConfig } from './tenant-email-config';

export { loadTenantEmailConfig, type LoadedEmailConfig } from './tenant-email-config';

/**
 * The env bindings an EmailService needs. Both the Hono request env (`c.env`)
 * and the Cloudflare Workflow env structurally satisfy this.
 */
export interface EmailServiceEnv {
    DB: D1Database;
    APP_MODE?: string;
    TURNSTILE_SITE_KEY?: string;
    TENANT_CACHE: KVNamespace;
    /** Test-only email sink flag (see AppEnv.E2E_EMAIL_SINK). '1' ⇒ capture, don't send. */
    E2E_EMAIL_SINK?: string;
    JWT_SECRET: string;
    JWT_SECRET_PREVIOUS?: string;
    RESEND_API_KEY?: string;
    SENDER_EMAIL?: string;
    APP_NAME?: string;
    PRIMARY_COLOR?: string;
    APP_BASE_URL?: string;
}

/**
 * A-10 — email clients can't resolve app-relative URLs, so the stored logo
 * path (`/api/public/brand-asset?key=...`) must be absolutized against
 * APP_BASE_URL before it goes into an email body. Without a base URL the
 * logo is dropped (the layout falls back to the companyName text header).
 */
function absoluteLogoUrl(logoUrl: string | null | undefined, baseUrl: string | undefined): string | null {
    if (!logoUrl) return null;
    if (/^https?:\/\//i.test(logoUrl)) return logoUrl;
    if (!baseUrl) return null;
    return `${baseUrl.replace(/\/$/, '')}${logoUrl.startsWith('/') ? '' : '/'}${logoUrl}`;
}


/**
 * Single source of truth for own-vs-platform Resend resolution + branded
 * renderer construction. Pure/sync so `diMiddleware` (which pre-loads the
 * config in its async body) and `buildTenantEmailService` (non-request
 * contexts) both produce identical EmailService instances.
 */
export function assembleTenantEmailService(
    env: EmailServiceEnv,
    cfg: LoadedEmailConfig,
    meterTenantId?: string,
    quotaGuard?: PlanQuotaGuard, tenantTier?: string,
    options: { recipientInitiated?: boolean; humanVerified?: HumanVerifier } = {},
): EmailService {
    const { emailIdentity, emailBrand, dbSecrets, emailOverrides, emailByoProvider } = cfg;
    // The ONE place an absent answer becomes `false` (a platform-default
    // construction, with no tenant, never opted into counting).
    const viewCountingEnabled = cfg.reportViewCountingEnabled ?? false;

    // Determine whether the selected BYO provider's creds are present.
    const byoProvider = emailByoProvider ?? 'resend';
    const selectedProviderCredsPresent = (() => {
        switch (byoProvider) {
            case 'sendgrid': return !!dbSecrets.sendgridApiKey;
            case 'postmark': return !!dbSecrets.postmarkToken;
            case 'mailgun':  return !!dbSecrets.mailgunApiKey && !!dbSecrets.mailgunDomain;
            default:         return !!dbSecrets.resendApiKey; // 'resend'
        }
    })();

    const legacyOwnReady = emailIdentity?.mode === 'own' && !!emailIdentity.senderEmail && selectedProviderCredsPresent;
    const sendPath = selectEmailPath({ env, cfg, legacyOwnReady });
    const ownReady = sendPath.kind === 'own';

    let provider;
    let apiKeySentinel: string;
    let fromAddress: string;

    if (ownReady) {
        // Own path: use the tenant's chosen provider + their creds.
        switch (byoProvider) {
            case 'sendgrid':
                provider = resolveEmailProvider('sendgrid', { apiKey: dbSecrets.sendgridApiKey! });
                apiKeySentinel = dbSecrets.sendgridApiKey!;
                break;
            case 'postmark':
                provider = resolveEmailProvider('postmark', { apiKey: dbSecrets.postmarkToken! });
                apiKeySentinel = dbSecrets.postmarkToken!;
                break;
            case 'mailgun':
                provider = resolveEmailProvider('mailgun', { apiKey: dbSecrets.mailgunApiKey!, domain: dbSecrets.mailgunDomain! });
                apiKeySentinel = dbSecrets.mailgunApiKey!;
                break;
            default:
                // 'resend' own path
                provider = resolveEmailProvider('resend', { apiKey: dbSecrets.resendApiKey! });
                apiKeySentinel = dbSecrets.resendApiKey!;
                break;
        }
        fromAddress = emailIdentity!.senderEmail!;
    } else {
        // Own account chosen but unusable on a deployment that supplies a shared
        // sender: send nothing rather than charge the deployment (see email-source.ts).
        if (sendPath.kind === 'blocked') logger.warn('[email] own source not usable — not sending', { reason: sendPath.reason, provider: byoProvider });
        const platformKey = platformResendKey(sendPath, env, dbSecrets.resendApiKey);
        provider = new ResendProvider({ apiKey: platformKey });
        apiKeySentinel = platformKey;
        fromAddress = sendPath.kind === 'blocked' ? '' : env.SENDER_EMAIL || emailIdentity?.senderEmail || '';
    }

    const appName = emailIdentity?.companyName || env.APP_NAME || 'OpenInspection';
    const platformColor = env.PRIMARY_COLOR || '#4f46e5';
    const renderer = new EmailTemplateRenderer({
        tenantBrand: {
            name: emailBrand?.companyName || emailIdentity?.senderDisplayName || appName,
            logoUrl: absoluteLogoUrl(emailBrand?.logoUrl, env.APP_BASE_URL),
            primaryColor: emailBrand?.primaryColor || platformColor,
        },
        platformBrand: {
            name: env.APP_NAME || 'OpenInspection',
            logoUrl: null,
            primaryColor: platformColor,
        },
        ...(emailOverrides ? { overrides: emailOverrides } : {}),
        viewCountingEnabled,
    });
    // `ownReady` already captures "the resolved config is own-mode with usable
    // creds" — reuse it both to tag the meter (email vs email_byo) and to gate
    // the quota pre-flight (BYO volume is uncapped; only platform-mode sends
    // count against the free-tier cap — see FREE_TIER_CAPS).
    const isByo = ownReady;
    const metric = isByo ? 'email_byo' as const : 'email' as const;
    const metering = maybeMetering(env);
    const meter = metering && meterTenantId
        ? { record: () => metering.record(meterTenantId, metric, currentPeriodKey(new Date())) }
        : undefined;
    // Free-tier pre-flight quota gate — platform-mode only, and only when the
    // caller supplied a guard + a resolved tenant tier (undefined on
    // standalone/non-quota deployments, and on any call site that couldn't
    // resolve a tier — see PlanQuotaGuard.readTenantTier callers). Read-only:
    // the actual counter increment stays at `meter.record` above so a quota
    // block never gets counted as a send that didn't happen.
    const quota = !isByo && meterTenantId && quotaGuard && tenantTier
        ? { preflight: () => quotaGuard.checkMessagingQuota(meterTenantId, tenantTier, 'email') }
        : undefined;
    // WH-3 — wire the send-path suppression gate under the same guard as `meter`:
    // only when we have a tenant id to scope the lookup (env.DB is always present
    // on EmailServiceEnv). Standalone/platform-default sends (no meterTenantId) get
    // no gate, behavior unchanged.
    const suppression = meterTenantId
        ? buildEmailSuppression(env.DB, meterTenantId)
        : undefined;
    // The recipient's own kill switch, under the SAME guard: it needs a tenant
    // to scope the subject lookup, and without one it could only ever match the
    // wrong person. A send with no tenant context is therefore ungated, which
    // is the safe direction — it goes out.
    const preferences = meterTenantId
        ? buildNotificationPreferences(env.DB, meterTenantId)
        : undefined;
    // The same choice, offered from inside the mail. Under the SAME guard as
    // `preferences` for the same reason (the token names a tenant), plus
    // APP_BASE_URL — a token in a relative URL is not a link anyone can click,
    // and an unsubscribe that only sometimes works is worse than a visible
    // absence. `linkFor` itself returns null when either is missing, so a
    // deployment with no base URL simply sends the mail without a footer.
    const unsubscribeLinks = meterTenantId
        ? buildUnsubscribeLinks(meterTenantId, env.JWT_SECRET, env.APP_BASE_URL)
        : undefined;
    // M1 idempotency (portal #107) — outbound dedupe, under the SAME guard as
    // `meter`: the key is tenant-scoped, so a send with no resolved tenant gets
    // no gate rather than a key in a shared namespace.
    const dedupe = meterTenantId
        ? buildEmailDedupe(drizzle(env.DB), meterTenantId)
        : undefined;

    // Portal #98 §3.2 — the 24-hour outbound cooling window, under the SAME
    // guard as `meter` (it needs a tenant to anchor the clock to) plus the two
    // conditions that decide whether the window applies at all.
    //
    // Note what is NOT a condition here: "this send path belongs to OI". Every
    // gated surface — report delivery, agreement send, invoice send, automations
    // — IS an OI path, so that test would gate a self-hosted operator's own
    // outbound, which is not ours to gate. The conditions are the DEPLOYMENT
    // and WHOSE CREDENTIALS pay for the send (`isByo`, already resolved above
    // for the meter tag and the quota gate — one answer, read three times).
    //
    // The deployment condition is read through the capability seam, never off
    // the raw mode binding (OI #308 §6.1). `getDeploymentProfile` takes a
    // `ProfileEnv` of exactly the three fields it reads, which `EmailServiceEnv`
    // satisfies structurally — so a Cloudflare Workflow env reaches the seam
    // here with no cast, which is the whole point of that narrowing.
    const profile = getDeploymentProfile(env);
    const cooling = meterTenantId && coolingWindowApplies({ profile, platformFunded: !isByo, recipientInitiated: options.recipientInitiated })
        ? buildOutboundCoolingWindow(env.DB, meterTenantId, Date.now, options.humanVerified, resolveTurnstileSiteKey(env))
        : undefined;

    // TEST-ONLY email sink (E2E). Capture every message to KV instead of
    // sending, so E2E can read back links it cannot see from the browser (the
    // password-reset token). Sentinel apiKey + a non-empty From make `sendEmail`
    // reach the provider (its missing-key / missing-sender guards would otherwise
    // short-circuit); suppression/quota gates are dropped. Strictly gated on
    // E2E_EMAIL_SINK — unset in every real deploy, so this never runs in prod.
    if (env.E2E_EMAIL_SINK === '1') {
        return new EmailService(
            'e2e-email-sink',
            fromAddress || 'e2e-sink@openinspection.test',
            appName, emailIdentity, renderer, meter,
            new RecordingEmailProvider(env.TENANT_CACHE),
            undefined,
            undefined,
        );
    }

    return new EmailService(apiKeySentinel, fromAddress, appName, emailIdentity, renderer, meter, provider, suppression, quota, preferences, dedupe, cooling, unsubscribeLinks);
}

/**
 * Async: load a tenant's email config then assemble the EmailService. For
 * NON-request contexts where `diMiddleware` never ran — Cloudflare Workflows,
 * scheduled handlers — so those sends still honor the tenant's sender
 * identity + branded templates (B-13). Pass `undefined` tenantId for platform
 * defaults (no overrides).
 */
export async function buildTenantEmailService(
    env: EmailServiceEnv,
    tenantId: string | undefined,
    quotaGuard?: PlanQuotaGuard,
    tenantTier?: string,
    options: { humanVerified?: HumanVerifier } = {},
): Promise<EmailService> {
    if (!tenantId) {
        return assembleTenantEmailService(env, { dbSecrets: {} });
    }
    return assembleTenantEmailService(env, await loadTenantEmailConfig(env, tenantId), tenantId, quotaGuard, tenantTier, options);
}
