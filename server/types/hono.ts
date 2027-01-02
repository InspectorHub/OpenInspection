/**
 * Cloudflare Browser Run "Quick Actions" Worker binding (post-rebrand from
 * "Browser Rendering"). Minimal local declaration — the official
 * @cloudflare/workers-types package shipping in this repo predates the
 * Quick Actions surface. Full action list per
 * https://developers.cloudflare.com/browser-run/quick-actions/
 */
export interface BrowserRun {
    quickAction(
        action: 'pdf' | 'screenshot' | 'content' | 'markdown' | 'snapshot' | 'scrape' | 'json' | 'links' | 'crawl',
        options: { url?: string; html?: string; [key: string]: unknown },
    ): Promise<Response>;
}

/**
 * Global environment bindings for the Cloudflare Worker.
 * Defines the expected resources from wrangler.jsonc.
 */
export interface AppEnv extends NativeVersionEnv, NativeImportEnv, NativeVisibleEnv {
    // Infrastructure
    DB: D1Database;
    TENANT_CACHE: KVNamespace;
    PHOTOS: R2Bucket;
    /** Cloudflare Stream — video walk-through storage (Media Studio, Plan 7).
     *  Account-scoped, name-only binding. `StreamBinding` is an ambient global
     *  interface vendored in worker-configuration.d.ts. */
    STREAM?: StreamBinding;
    /** Cloudflare Stream customer subdomain for iframe/thumbnail URLs
     *  (e.g. "customer-xxxx"). No hardcoded fallback — features that build
     *  Stream URLs must fail closed when this is absent. */
    STREAM_CUSTOMER_SUBDOMAIN?: string;
    
    // Security & Auth
    /** Legacy HS256 signing secret. Still used as the KDF input for
     *  tenant config encryption (config-crypto.ts), QBO token encryption
     *  (qbo-crypto.ts), audit signing-key encryption (KEY_ENCRYPTION_SECRET
     *  fallback), and M2M Bearer auth. Pre-launch JWT migration removed
     *  it from sign()/verify() paths; rotation scripts will retire those
     *  remaining usages. */
    JWT_SECRET: string;
    /** Optional rotation-window fallback for JWT_SECRET (envelope secrets KEK
     *  unwrap + legacy blob decrypt + tenant signing-key unwrap). Set during a JWT_SECRET
     *  rotation and run the reencrypt endpoint, which re-wraps the tenant secrets AND every
     *  active signing key. Delete it only when the endpoint reports zero signing keys remaining
     *  under an earlier secret. Only ONE previous secret is supported, so a second rotation
     *  (A to B to C) must wait until that count is zero. Never used for new writes. */
    JWT_SECRET_PREVIOUS?: string;
    /** Spec 5H — AES-GCM key for encrypting tenant Ed25519 private keys. Falls back to JWT_SECRET. */
    KEY_ENCRYPTION_SECRET?: string;
    /** Multi-version ES256 keyring (see server/lib/jwt-keyring.ts). Every JWT
     *  is signed/verified through this keyring; `JWT_CURRENT_KID` names the
     *  active signer (e.g. "v1"). Versions are discovered dynamically by
     *  pairing JWT_PRIVATE_KEY_V<N> with JWT_PUBLIC_KEY_V<N>. */
    JWT_CURRENT_KID?: string;
    JWT_PRIVATE_KEY_V1?: string;
    JWT_PUBLIC_KEY_V1?:  string;
    JWT_PRIVATE_KEY_V2?: string;
    JWT_PUBLIC_KEY_V2?:  string;
    JWT_PRIVATE_KEY_V3?: string;
    JWT_PUBLIC_KEY_V3?:  string;
    TURNSTILE_SITE_KEY?: string;
    TURNSTILE_SECRET_KEY?: string;
    GOOGLE_CLIENT_ID?: string;
    GOOGLE_CLIENT_SECRET?: string;
    /** Per-company AI key name: stored encrypted per tenant and merged into
     *  the request env; not a deployment secret a self-hoster must set. */
    GEMINI_API_KEY?: string;
    /** AI model id (e.g. a Gemini model name). No default is compiled in —
     *  when unset, AI features fail closed rather than picking a model. */
    AI_MODEL?: string;
    /**
     * Root of the OpenAI-compatible API every AI call posts to.
     *
     * No default is compiled in, for the same reason `AI_MODEL` has none: a
     * destination baked into the binary is a destination nobody can change
     * without a release, and a fallback would hide that the deployment never
     * configured one. Unset fails closed at the adapter.
     *
     * A self-hosted deployment may point this at an address inside its own
     * network. What actually leaves that network then depends on the rest of
     * that operator's configuration and on any third-party services they
     * enable.
     */
    AI_BASE_URL?: string;
    /** Optional deployment-provided AI key, used only for tenants the
     *  deployment grants managed access to. Absent in standalone, where a
     *  tenant's own key is the only credential source. */
    AI_MANAGED_API_KEY?: string;
    /**
     * Optional deployment-provided AI credential for a backend that issues
     * only SHORT-LIVED access tokens rather than a key that lasts — a service
     * account document, supplied whole as a deployment secret.
     *
     * The second shape `AI_MANAGED_API_KEY` can take, not a replacement for
     * it: whichever is configured, the deployment funds the call and a
     * workspace's own key still wins over both. When both are set this one is
     * used, so provisioning it is what makes the switch take effect.
     *
     * Absent in standalone, like the key beside it — a self-hosted deployment
     * has no deployment-funded path at all, and nothing here becomes required
     * there. It is NEVER per workspace: a workspace configures a key of its
     * own, never a credential document.
     */
    AI_VERTEX_SERVICE_ACCOUNT?: string;

    // Communication
    RESEND_API_KEY?: string;
    SENDER_EMAIL?: string;
    /**
     * BYO email provider credentials (#195) — SendGrid / Postmark / Mailgun.
     *
     * These are NEVER wrangler bindings. They are members of
     * `INTEGRATION_SECRET_KEYS` (lib/secrets-catalog.ts), so they are saved
     * encrypted into `tenant_configs.secrets_enc` and merged into `c.env` in
     * place at request time by `integrationSecretsMiddleware` — the same path
     * that already supplies RESEND_API_KEY / TWILIO_* / TELNYX_* for a
     * bring-your-own tenant.
     *
     * Optional, because a tenant that has not configured a BYO provider has
     * none of them. Every reader must fail closed (503) rather than assume a
     * value; see POST /api/integrations/email/validate.
     */
    /** @tenant-configured Encrypted in tenant_configs.secrets_enc; injected per request. */
    SENDGRID_API_KEY?: string;
    /** @tenant-configured Encrypted in tenant_configs.secrets_enc; injected per request. */
    POSTMARK_SERVER_TOKEN?: string;
    /** @tenant-configured Encrypted in tenant_configs.secrets_enc; injected per request. */
    MAILGUN_API_KEY?: string;
    /** @tenant-configured Stored with tenant email settings; injected per request. */
    MAILGUN_DOMAIN?: string;

    // System Defaults
    APP_NAME?: string;
    PRIMARY_COLOR?: string;
    APP_BASE_URL?: string;
    /** Comma-separated extra origins allowed to call /api/* with credentials (cookies). Own origin and APP_BASE_URL are always allowed. */
    CORS_ALLOWED_ORIGINS?: string;

    // ISN report-link sync (services/isn). Tenant-owned; all four set = on.
    ISN_DOMAIN?: string;
    ISN_COMPANY_KEY?: string;
    ISN_ACCESS_KEY?: string;
    ISN_SECRET_KEY?: string;

    // Optional Configuration
    SINGLE_TENANT_ID?: string;
    APP_MODE?: 'standalone' | 'saas';
    SETUP_CODE?: string;
    // Test/dev-only escape hatch: when '1', checkRateLimit no-ops. Set ONLY in
    // the ephemeral E2E .dev.vars (scripts/gen-e2e-dev-vars.mjs) so the seeded
    // suite's concentrated single-IP logins don't trip the 10/60s login limiter.
    // Unset (the default) everywhere else — production/self-host stays enforced.
    DISABLE_RATE_LIMIT?: string;
    // Test-only email sink: when '1', every outbound email is captured to KV
    // instead of sent (RecordingEmailProvider) and the env-gated
    // `/api/__test__/last-email` route reads it back — so E2E can obtain the
    // password-reset token, which is emailed and never returned by an API. Set
    // ONLY on the Playwright worker (playwright.config.ts `--var`). Unset (the
    // default) everywhere else — production/self-host never sink or expose it.
    E2E_EMAIL_SINK?: string;
    /** Deployment environment name (`production` in wrangler.jsonc; `test` on the Playwright worker). Test hooks require a non-production value as a second guard. */
    ENVIRONMENT?: string;

    // Push notifications (services/push). Deployment-level credentials for
    // the published app's identity — a workspace cannot bring its own,
    // because a device token only accepts delivery from the Firebase
    // project / bundle id that issued it. All optional: unconfigured means
    // no push, with the in-app inbox unaffected. See
    // docs/integrations/push-notifications.md.
    /** Firebase service-account JSON document, supplied whole (Android). */
    PUSH_FCM_SERVICE_ACCOUNT?: string;
    /** APNs auth key (.p8) contents, PEM form (iOS). */
    PUSH_APNS_KEY?: string;
    PUSH_APNS_KEY_ID?: string;
    PUSH_APNS_TEAM_ID?: string;
    /** APNs topic (bundle id); defaults to the published app's. */
    PUSH_APNS_TOPIC?: string;
    /** `production` (default) or `sandbox` for development builds. */
    PUSH_APNS_ENVIRONMENT?: string;

    // Payments
    STRIPE_SECRET_KEY?: string;
    STRIPE_WEBHOOK_SECRET?: string;
    STRIPE_PUBLISHABLE_KEY?: string;

    // Track L — Twilio SMS (platform-default in SaaS; merged from tenant secrets
    // by integrationSecretsMiddleware for BYO/standalone).
    TWILIO_ACCOUNT_SID?: string;
    TWILIO_AUTH_TOKEN?: string;
    TWILIO_FROM_NUMBER?: string;
    // Managed-pool send path: API Key SID + API Key Secret (ISV account, not per-tenant).
    TWILIO_API_KEY_SID?: string;
    TWILIO_API_KEY_SECRET?: string;
    /**
     * Dedicated HMAC secret for Twilio compliance-status webhooks (brand/campaign/TFV
     * callbacks). When set, this takes precedence over TWILIO_AUTH_TOKEN for verifying
     * POST /webhooks/compliance-status/twilio/:tenant. Optional — falls back to
     * TWILIO_AUTH_TOKEN when absent. If neither is set, the webhook rejects 403.
     */
    TWILIO_COMPLIANCE_WEBHOOK_TOKEN?: string;
    /** Managed-ISV Telnyx API key — drives the Telnyx managed-compliance provision
     *  path + cron sweep (Plan 2). Absent → Telnyx managed resolution fails closed. */
    TELNYX_API_KEY?: string;
    /** Base64 Ed25519 PUBLIC key for verifying Telnyx compliance-status webhooks
     *  (POST /webhooks/compliance-status/telnyx/:tenant). Missing → webhook 403. */
    /** @tenant-deployment-split BYO inbound/status reads tenant storage; managed compliance webhook reads deployment binding. */
    TELNYX_PUBLIC_KEY?: string;
    /** Platform-wide monthly SMS allowance for managed (dedicated/shared) tenants.
     *  Parsed as an integer; defaults to DEFAULT_MANAGED_SMS_ALLOWANCE (1000) when
     *  absent or non-numeric. Send quota check reads the current period counter from
     *  usage_counters and blocks when count >= allowance. */
    MANAGED_SMS_MONTHLY_ALLOWANCE?: string;

    // Rate Limiting
    RATE_LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> };
    // Inbound-webhook ceilings (120/60s QuickBooks, 300/60s Stripe), per source.
    QBO_WEBHOOK_RATE_LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> };
    STRIPE_WEBHOOK_RATE_LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> };
    // The OAuth token endpoint's ceiling (120/60s per source), apart from the 10/60s registration door because native clients behind one shared address refresh tokens.
    OAUTH_TOKEN_RATE_LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> };

    // PDF Generation (Cloudflare Browser Run — formerly Browser Rendering).
    // Quick Actions API: env.BROWSER.quickAction("pdf", { url }) → Response.
    // Requires wrangler `compatibility_date >= "2026-03-24"`. The official
    // workers-types package predates the rebrand, so we declare a minimal
    // shape locally.
    BROWSER?: BrowserRun;

    // Report PDF storage (Spec 5A) — pre-rendered Summary + Full Report PDFs.
    // Optional during local dev so the worker boots without the binding.

    // Spec 5H P1 — async sign-completion pipeline (signed.pdf + cert.pdf + audit append)
    SIGN_COMPLETION_WORKFLOW?: Workflow;

    // Design System 0520 subsystem B — presence Durable Objects (phase 2).
    // Optional in non-saas profiles where presence is disabled (standalone
    // single-inspector deployments). Routes that touch presence feature-detect.
    INSPECTION_PRESENCE?: DurableObjectNamespace;
    TENANT_PRESENCE?: DurableObjectNamespace;
    /** `eu` | `us` | `fedramp`: mints every Durable Object id inside that jurisdiction (see server/lib/collab/do-jurisdiction.ts). Unset leaves them unpinned. */
    DO_JURISDICTION?: string;
    /** Set by `pinDurableObjects` when `DO_JURISDICTION` is on: the same classes as they were before pinning, so deletion can reach objects created then. */
    INSPECTION_DOC_UNPINNED?: DurableObjectNamespace;
    TENANT_PRESENCE_UNPINNED?: DurableObjectNamespace;

    // Collab editing (#181) — one DO instance per inspection holding the
    // authoritative Y.Doc for results. Optional so builds without the binding
    // (local dev without wrangler.local.jsonc) boot cleanly; Task-5 route
    // feature-detects before forwarding the WS upgrade.
    INSPECTION_DOC?: DurableObjectNamespace;

    // Remote MCP server (Phase A) — one DO instance per authenticated MCP session.
    // Optional so standalone builds without the binding boot cleanly; Task A3
    // routes feature-detect before forwarding to McpAgent.serve().
    INSPECTOR_MCP?: DurableObjectNamespace;

    // KV store for the @cloudflare/workers-oauth-provider OAuth token/grant state.
    // The binding name OAUTH_KV is hardcoded in that library — do not rename.
    // Optional so builds without a provisioned KV namespace boot cleanly.
    OAUTH_KV?: KVNamespace;


    // SaaS Portal Integration (browser redirects). NOTE: the PORTAL_SERVICE
    // Service Binding was RETIRED (2026-06-04) — its last functional use was
    // the old outbox drain POST, replaced by the sync queue. Portal->core RPC
    // rides portal's CORE_SERVICE binding; core itself holds no binding to
    // portal anymore.
    PORTAL_API_URL?: string;

    // Core -> portal user-sync transport (A-13/A-14). SaaS-only producer
    // binding to the `inspectorhub-sync-saas` Cloudflare Queue. Absent in
    // standalone — producer code guards on it, so standalone's outbox sink is
    // never constructed and no rows accumulate.
    SYNC_QUEUE?: Queue<import('../lib/sync-events/envelope').SyncEnvelope>;

    // A-21 batch 3 — shared offboarding exports bucket (SaaS-only; the same
    // bucket the portal worker binds). The cmd consumer streams the tenant
    // export ZIP here (`cmd.tenant.data_export`) via multipart upload and the
    // portal serves the download. Absent in standalone (no portal).
    EXPORTS_BUCKET?: R2Bucket;

    // Commercial PCA Phase W — async .docx export producer binding (queue
    // `openinspection-word-export`; declared in the COMMITTED wrangler.jsonc,
    // unlike SYNC_QUEUE/EXPORTS_BUCKET above — standalone + one-click deploys
    // get Word export too). Optional/fail-closed: the enqueue route returns
    // 503 EXPORT_UNAVAILABLE when a deploy strips the binding.
    WORD_EXPORT_QUEUE?: Queue<import('../lib/sync-events/word-export-job').WordExportJob>;

    // The cron work queue (queue `openinspection-cron`, declared in the
    // committed wrangler.jsonc): the scheduled tick enqueues one message per
    // due job and each is consumed as its own invocation. Declared here so
    // the admin recall-sync trigger can enqueue a continuation chunk;
    // absent means continuations wait for the next tick or trigger.
    CRON_QUEUE?: Queue<import('../cron/consumer').CronMessage>;

    // Spec 5D — Address Autofill. Server-side proxy holds the API key so it
    // never leaks to the client. Optional: when absent, dashboard.tsx falls
    // back to a free-text address input (no autocomplete dropdown).
    GOOGLE_PLACES_API_KEY?: string;

    // Spec 5D (B4) — Google Maps JavaScript API key for the browser-side
    // interactive marker map. Unlike GOOGLE_PLACES_API_KEY this one IS exposed
    // to the client (surfaced via the root loader → `useRouteLoaderData("root")`)
    // because the Maps JS SDK runs in the browser. It MUST be an HTTP-referrer-
    // restricted platform key. Optional/fail-closed: when absent, GoogleMap
    // renders nothing and address entry still works (autocomplete + free text).
    GOOGLE_MAPS_JS_API_KEY?: string;

    // Sprint 3 S3-1 — Estated.io public-records API. Server-side proxy holds
    // the key so it never leaks to the client. Optional: when absent the
    // /api/inspections/:id/property-facts/autofill endpoint returns
    // `{ data: null, reason: 'NO_API_KEY' }` and the UI falls back to manual
    // entry. Matches the existing GOOGLE_PLACES_API_KEY graceful-degrade
    // pattern.
    ESTATED_API_KEY?: string;

    // QuickBooks Online integration
    QBO_CLIENT_ID?: string;
    QBO_CLIENT_SECRET?: string;
    QBO_WEBHOOK_SECRET?: string;
    /**
     * `sandbox` | `production` — which Intuit API host to call. No default:
     * Development and Production keys are not interchangeable, so guessing is
     * always wrong for one of them. See services/qbo/api-base.ts.
     */
    QBO_ENV?: string;
}

import type { NativeVersionEnv } from '../lib/native/client-version';
import type { NativeImportEnv } from '../lib/native/import-limits';
import type { NativeVisibleEnv } from '../lib/native/visibility-limits';
import type { AppServices } from './app-services';
import type { AuthVariables } from './auth';
import type { DeploymentProfile } from '../lib/deployment-profile';


/** Re-exported so `import type { AppServices } from '.../types/hono'` keeps working. */
export type { AppServices } from './app-services';

/**
 * Global variables injected into the Hono context via middlewares.
 */
type AppVariables = AuthVariables & {
    services: AppServices;
    profile: DeploymentProfile;
    /** Unified client portal — verified email from the __Host-portal_session
     *  cookie, set by the portal session middleware (server/api/portal.ts).
     *  Tenant-independent (email ownership is global); cross-tenant isolation
     *  comes from every portal query being scoped to the path's tenantId. */
    portalEmail?: string;
    /** The platform person behind this request, if any. Written only from signed
     *  material — the M2M header (seam guard) or a session claim (jwtAuth). */
    platformActor?: import('../lib/m2m-auth').PlatformActor;
    /** Present when the request carried a Turnstile token; resolves true once it verifies. */
    humanVerified?: import('../lib/email/outbound-cooling-window').HumanVerifier;
    /** Names (never values) of the integration secrets `integrationSecretsMiddleware`
     *  filled from the company's stored values. Absent when it did not run or the
     *  company has none; every other secret in `c.env` is the deployment's. */
    tenantSecretKeys?: readonly string[];
    /** Which inspections this request's caller can see, resolved once per request by
     *  `resolveInspectionScope` (lib/inspection/visibility.ts). Absent until something asks. */
    inspectionScope?: import('../lib/inspection/visibility').InspectionScope;
};

/**
 * Helper type for Hono Generic definitions.
 */
export type HonoConfig = {
    Bindings: AppEnv;
    Variables: AppVariables;
};
