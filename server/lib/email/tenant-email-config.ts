import { drizzle } from 'drizzle-orm/d1';
import { eq } from 'drizzle-orm';
import { tenantConfigs } from '../db/schema';
import { BrandingService } from '../../services/branding.service';
import { EmailTemplateService } from '../../services/email-template.service';
import { loadTenantSecrets } from '../secrets-cache';
import { memoOnce } from '../request-scope';
import type { EmailIdentityConfig } from './sender-identity';
import type { TemplateOverride } from '../email-templates/types';
import { coerceEmailByoProvider, type EmailByoProvider } from './resolve-provider';
import { parseStoredIntegrationSources } from '../integrations/stored-sources';
import type { StoredIntegrationSources } from '../integrations/sources';
import { readTenantAi } from '../ai/load-tenant-ai';
import { isAiKeyAttestationOnFile } from '../ai/byo-attestation';
import type { EmailServiceEnv } from './build-email-service';

/**
 * The per-tenant email config load, split out of `build-email-service.ts`
 * when that file crossed the 400-line gate. Pure movement: the interface
 * and the two loaders are byte-identical, and `build-email-service.ts`
 * re-exports them, so every existing importer keeps working.
 */
/** Tenant email config the assembler needs — loaded by `di` (pre-fetched) or by `buildTenantEmailService`. */
export interface LoadedEmailConfig {
    emailIdentity?: EmailIdentityConfig | undefined;
    emailBrand?: { companyName: string | null; logoUrl: string | null; primaryColor: string | null } | undefined;
    dbSecrets: {
        resendApiKey?: string;
        senderEmail?: string;
        geminiApiKey?: string;
        /** SendGrid BYO: SENDGRID_API_KEY from tenant secrets_enc. */
        sendgridApiKey?: string;
        /** Postmark BYO: POSTMARK_SERVER_TOKEN from tenant secrets_enc (stored in apiKey field of PostmarkProvider). */
        postmarkToken?: string;
        /** Mailgun BYO: MAILGUN_API_KEY from tenant secrets_enc. */
        mailgunApiKey?: string;
        /** Mailgun BYO: MAILGUN_DOMAIN from tenant secrets_enc. */
        mailgunDomain?: string;
    };
    emailOverrides?: Map<string, TemplateOverride> | undefined;
    /** Which email provider the tenant has selected for own-mode sends (see #195). Default 'resend'. */
    emailByoProvider?: EmailByoProvider | undefined;
    /** The company's explicit source choices, when it has made any. */
    integrationSources?: StoredIntegrationSources | undefined;
    /**
     * Whether a complete confirmation record is on file for the tenant's OWN AI
     * key. Loaded here — not in a loader of its own — because `dbSecrets.geminiApiKey`
     * above is the key it is about, and the AI capability gate has to judge both
     * from the same read. Undefined only for the platform-defaults construction
     * that has no tenant at all, which never resolves a tenant key either.
     *
     * The name of this interface is now narrower than what it carries; it is in
     * practice the per-request tenant-config load. Renaming it is a separate
     * pass, not something to fold into a behavior change.
     */
    aiKeyAttested?: boolean;
    /**
     * The workspace's AI backend choice, read from the SAME `tenant_configs`
     * row as the attestation above because it is the same round trip.
     *
     * `aiEnabled` is optional and its absence must be read as TRUE by callers:
     * a config row that does not exist yet is a workspace that has not turned
     * anything off. Only a stored `false` is an off switch.
     */
    aiEnabled?: boolean;
    aiBaseUrl?: string | null;
    aiModel?: string | null;
    aiVisionModel?: string | null;
    /** Whether this workspace counts report opens — decides whether a delivery email
     *  may say so. Read as FALSE when absent; see `RendererConfig.viewCountingEnabled`. */
    reportViewCountingEnabled?: boolean;
}

/**
 * A-16 — the tenant's Resend + Gemini keys come from the CANONICAL secrets
 * store (`tenant_configs.secrets_enc`, ENV-name keys — the column every
 * Settings page writes via PUT/POST /api/admin/secrets). The legacy camelCase
 * `secrets` column this used to read has no remaining UI write path, so keys
 * saved in Settings never reached email/AI construction. Blob is KV-cached
 * ciphertext (see lib/secrets-cache.ts).
 */
async function loadEmailSecrets(env: EmailServiceEnv, tenantId: string): Promise<LoadedEmailConfig['dbSecrets']> {
    // Same `secrets:${tenantId}` key as the integration-secrets middleware,
    // which loads this identical bundle a few middlewares earlier and does not
    // know this call exists. Sharing the key is what collapses the double
    // decrypt; the two shapes differ (that one is a flat env-name map, this one
    // is renamed and filtered below), which is why the SHARED unit is
    // loadTenantSecrets rather than either caller's return value.
    const dec = (await memoOnce(env, `secrets:${tenantId}`, () => loadTenantSecrets(
        env.DB, env.TENANT_CACHE, tenantId, env.JWT_SECRET, env.JWT_SECRET_PREVIOUS,
    )).catch(() => null)) ?? {};
    return {
        ...(dec.RESEND_API_KEY       ? { resendApiKey:   dec.RESEND_API_KEY }       : {}),
        ...(dec.GEMINI_API_KEY       ? { geminiApiKey:   dec.GEMINI_API_KEY }       : {}),
        ...(dec.SENDGRID_API_KEY     ? { sendgridApiKey: dec.SENDGRID_API_KEY }     : {}),
        ...(dec.POSTMARK_SERVER_TOKEN ? { postmarkToken:  dec.POSTMARK_SERVER_TOKEN } : {}),
        ...(dec.MAILGUN_API_KEY      ? { mailgunApiKey:  dec.MAILGUN_API_KEY }      : {}),
        ...(dec.MAILGUN_DOMAIN       ? { mailgunDomain:  dec.MAILGUN_DOMAIN }       : {}),
    };
}

/**
 * Async: load a tenant's email config (identity, brand, secrets, overrides,
 * and BYO provider selection) with all reads in parallel.
 * Shared by `diMiddleware` (per-request, A-16) and `buildTenantEmailService`
 * (non-request contexts, B-13).
 */
export async function loadTenantEmailConfig(env: EmailServiceEnv, tenantId: string): Promise<LoadedEmailConfig> {
    const branding = new BrandingService(env.DB, env.TENANT_CACHE);
    branding.requestEnv = env;
    // The `tenant_configs` projection is down to the one field this function is
    // actually about. The AI fields used to ride along because the row was
    // already being fetched — they moved to their own tables when that table
    // hit D1's column ceiling, so the coupling lost its argument and went with
    // them. `readTenantAi` states the atomicity invariant it inherited.
    const emailConfigReadPromise = (async () => {
        try {
            return await drizzle(env.DB)
                .select({ emailByoProvider: tenantConfigs.emailByoProvider, reportViewCountingEnabled: tenantConfigs.reportViewCountingEnabled, integrationConfig: tenantConfigs.integrationConfig })
                .from(tenantConfigs)
                .where(eq(tenantConfigs.tenantId, tenantId))
                .get();
        } catch {
            return null;
        }
    })();
    // Folded into the same `Promise.all` below, so two more concurrent D1
    // queries and no extra round-trip depth.
    const ai = readTenantAi(env.DB, tenantId);

    const [emailIdentity, emailBrand, dbSecrets, overrides, configRow, attestationRow, aiConfigRow] = await Promise.all([
        branding.getEmailIdentity(tenantId).catch(() => undefined),
        branding.getEmailBrand(tenantId).catch(() => undefined),
        loadEmailSecrets(env, tenantId).catch(() => ({} as LoadedEmailConfig['dbSecrets'])),
        new EmailTemplateService(env.DB).listForTenant(tenantId).catch(() => []),
        emailConfigReadPromise,
        ai.attestation,
        ai.config,
    ]);
    const emailOverrides = overrides.length ? new Map(overrides.map(o => [o.trigger, o])) : undefined;
    // emailByoProvider defaults to 'resend' when the row is absent (new tenant,
    // no config row yet) or carries an unrecognized value — drizzle's `{ enum }`
    // is the only write path, but it is not DB-enforced, so guard the read.
    const emailByoProvider: EmailByoProvider = coerceEmailByoProvider(configRow?.emailByoProvider);
    // A failed or absent read resolves to `false`, which is the same answer as
    // "never confirmed" — the AI gate stays closed rather than opening on an
    // error it could not read.
    // The row's EXISTENCE is now the answer. As six nullable columns this had
    // to check that all six were non-null together, an invariant nothing could
    // enforce; a row in `tenant_ai_attestations` cannot be half-written.
    const aiKeyAttested = isAiKeyAttestationOnFile(attestationRow);
    return {
        emailIdentity, emailBrand, dbSecrets, emailOverrides, emailByoProvider, aiKeyAttested,
        integrationSources: parseStoredIntegrationSources(configRow?.integrationConfig),
        // A missing row is a workspace that has not switched anything off, not
        // one that switched AI off — `?? true` rather than `?? false`, and the
        // opposite reading of the attestation above on purpose: one is a
        // permission that must be established, this is one that must be revoked.
        aiEnabled: aiConfigRow?.aiEnabled ?? true,
        aiBaseUrl: aiConfigRow?.aiBaseUrl ?? null,
        aiModel: aiConfigRow?.aiModel ?? null,
        aiVisionModel: aiConfigRow?.aiVisionModel ?? null,
        // Missing or unreadable reads as OFF: never opened is never opted in.
        reportViewCountingEnabled: configRow?.reportViewCountingEnabled ?? false,
    };
}
