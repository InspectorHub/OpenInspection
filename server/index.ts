import { OpenAPIHono } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { apiCors } from './lib/native/cors-origins';
import { serveStatic } from '@hono/cloudflare-workers';

import { brandingMiddleware } from './lib/middleware/branding';
import { contextBootstrap } from './lib/middleware/context-bootstrap';
import { integrationSecretsMiddleware } from './lib/middleware/integration-secrets';
import { webhookIngressGuard } from './lib/middleware/webhook-ingress';
import { enforceTenantActive } from './lib/middleware/tenant-status-guard';
import { inspectorPaletteMiddleware } from './lib/middleware/inspector-palette';
import { touchLastActiveMiddleware } from './lib/middleware/touch-last-active';
import { registerReportAuthoringGuard } from './lib/inspection/report-authoring-guard';
import { registerPublishedReportLockGuard } from './lib/inspection/report-lock-guard';
import { registerImportedInspectionGuard } from './lib/inspection/imported-inspection-guard';
import { registerInspectionScopeGuards } from './lib/middleware/inspection-scope';
import { tenantRouter } from './features/tenant-routing';
import { diMiddleware } from './lib/middleware/di';
import { checkRateLimit } from './lib/rate-limit';
import { securityHeaders } from './lib/middleware/security-headers';
import { AppError, ErrorCode } from './lib/errors';
import { sendError } from './lib/response';
import { foreignKeyResponse } from './lib/db/foreign-key-violation';
import type { HonoConfig } from './types/hono';
import { logger } from './lib/logger';
import { requestLog } from './lib/middleware/request-log';
import { BUILD } from './generated/version';
import { r2Keys } from './lib/r2-keys';


import { jwtAuthMiddleware } from './lib/middleware/jwt-auth';
import { agentTermsGate } from './lib/middleware/agent-terms-gate';
import { idempotencyMiddleware } from './lib/middleware/idempotency';

import { verifyExportRoutes } from './api/public/verify-export';
import { verifyLinkRoutes } from './api/public/verify-links';
import { signRedirectRoutes } from './api/sign-redirect';
import { registerPortalIntegration } from './portal/integration.module';

import { mountAuthRoutes } from './routes-auth';
import { mountInspectionRoutes } from './routes-inspections';
import { mountPublicRoutes } from './routes-public';
import portalNoticeRoutes from './api/portal/notices';
import portalNotificationPreferenceRoutes from './api/portal/notification-preferences';
import { mountAdminAgentRoutes } from './routes-admin-agent';
import { mountWebhookRoutes } from './routes-webhooks';
const app = new OpenAPIHono<HonoConfig>({
    // Intercept Zod validation failures so the response body carries a readable
    // `error.message` + per-field map, instead of the default ZodError dump that
    // leaks `[ { expected, code, path, message } ]` to the UI.
    defaultHook: (result, c) => {
        if (result.success) return;
        const issues = result.error.issues;
        const fields: Record<string, string> = {};
        for (const i of issues) {
            const key = i.path.length ? i.path.join('.') : '_';
            if (!fields[key]) fields[key] = i.message;
        }
        const summary = issues
            .map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message))
            .join('; ');
        return c.json({
            success: false,
            error: {
                code: 'VALIDATION_ERROR',
                message: summary || 'Validation failed', // projection-allow: the validation summary: issue paths and messages joined into a string
                fields,
            },
        }, 400);
    },
});

// CORS — allows React Router v7 frontend (separate origin in dev) to call API endpoints.
// In production both share the same origin; this is primarily for local dev
// where Vite runs on :5173 and the API Worker runs on :8787.
// The policy lives in lib/native/cors-origins.ts; the native app origins get extra headers there.
app.use('/api/*', apiCors);

// Global request logger (in-process page-render calls are suppressed; see the middleware)
app.use('*', requestLog);

// Health check
app.get('/status', (c) => c.json({
    status: 'ok',
    app: 'openinspection-core',
    version: BUILD.version, // projection-allow: the build version, a constant
    commit: BUILD.commit, // projection-allow: the full build commit, a constant
    branch: BUILD.branch, // projection-allow: the build branch, a constant
    buildTime: BUILD.buildTime, // projection-allow: the build time, a constant
    timestamp: new Date().toISOString(),
}));

/**
 * Global Error Handler
 * Standardizes all application errors into a JSON response.
 */
app.onError((err: unknown, c: Context<HonoConfig>) => {
    // Robust check for AppError or any object carrying a status and code
    const isAppError = err instanceof AppError || (
        typeof err === 'object' && err !== null &&
        'status' in err && typeof (err as Record<string, unknown>).status === 'number' &&
        'code' in err && typeof (err as Record<string, unknown>).code === 'string'
    );

    if (isAppError) {
        const appErr = err as Record<string, unknown>;
        const status = appErr.status as number;
        return sendError(c, appErr.message as string, appErr.code as string, status as 500, appErr.details as Record<string, unknown> | undefined);
    }

    const fkAnswer = foreignKeyResponse(c, err); if (fkAnswer) return fkAnswer;

    // Strip the query string before logging so one-shot secrets in URLs (e.g. ?reset_token=…)
    // don't get captured by downstream log sinks.
    const pathOnly = c.req.url.split('?')[0];
    logger.error('Unhandled application error', {
        method: c.req.method,
        url: pathOnly,
    }, err instanceof Error ? err : undefined);

    return sendError(c, 'Internal server error', ErrorCode.INTERNAL_ERROR, 500);
});

// Static assets
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const staticOpts = (opts: Record<string, string>): any => opts;
app.get('/favicon.svg', serveStatic(staticOpts({ path: './favicon.svg' })));
app.get('/logo.svg', serveStatic(staticOpts({ path: './logo.svg' })));
app.get('/vendor/*', serveStatic(staticOpts({ root: './' })));
app.get('/fonts.css', serveStatic(staticOpts({ path: './fonts.css' })));
app.get('/fonts/*', serveStatic(staticOpts({ root: './' })));

// Booking #7 Sprint C-1 — public R2 photo passthrough used by inspector
// profile photos uploaded via POST /api/profile/photo. The R2 key is
// tenant-prefixed and includes the userId, so it isn't guessable; only
// inspector-photos/* paths are exposed to keep other tenant assets private.
app.get('/photos/:tenantId/inspector-photos/:filename', async (c) => {
    const tenantId = c.req.param('tenantId');
    const filename = c.req.param('filename');
    const key = r2Keys.inspectorPhotoServe(tenantId, filename);
    if (!c.env.PHOTOS || !key) return c.notFound();
    const obj = await c.env.PHOTOS.get(key);
    if (!obj) return c.notFound();
    const headers = new Headers();
    obj.writeHttpMetadata(headers);
    headers.set('Cache-Control', 'public, max-age=86400');
    headers.set('etag', obj.httpEtag);
    return new Response(obj.body, { headers });
});

// Global Middlewares.
//
// ORDERING (A-16): the chain is two-phase around the JWT middleware.
//   Before JWT: contextBootstrap (profile + keyring — JWT awaits the keyring),
//   tenantRouter / branding / tenant-active (host- and slug-derived context).
//   After JWT:  integrationSecretsMiddleware + diMiddleware — both are
//   tenant-scoped and must see the JWT's `tenantId`. They used to run BEFORE
//   the JWT middleware, so on authed API requests the tenant was still unknown:
//   di's email/AI preloads never loaded (per-tenant sender identity + Gemini
//   BYOK silently fell back to platform defaults) and, in saas mode, the
//   tenant's integration secrets never merged into c.env.
app.use('*', securityHeaders);
// Unauthenticated inbound webhooks: refuse oversize / over-rate deliveries before
// any tenant, secret or D1 work (see the middleware header).
app.use('/webhooks/*', webhookIngressGuard);
app.use('*', contextBootstrap);
app.use('*', tenantRouter);
app.use('*', brandingMiddleware);
app.use('*', enforceTenantActive);

// Global JWT Middleware — extracts tenantId / userRole from Bearer token or
// cookie. Defined in server/lib/middleware/jwt-auth.ts, not here: this file is
// exempt from type-aware linting (its import fan-in blows the heap — see
// eslint.config.js), and authentication code must not be.
app.use('*', jwtAuthMiddleware);

// The agent terms, in front of every authenticated agent request. Position is
// load-bearing and pinned by tests/unit/legal/agent-terms-gate.spec.ts: AFTER
// the JWT middleware (which is what sets the `agentUserId` this reads) and
// BEFORE the idempotency guard (a stored 428 would be replayed to an agent who
// has since accepted). Why it is on `*` rather than on the agent route groups is
// in the middleware's own header.
app.use('*', agentTermsGate);

// Idempotency guard (portal #107) — claims an `Idempotency-Key`, replays the
// stored response on a repeat, and answers 409 while the first attempt is still
// running. MUST stay AFTER the JWT middleware: the key is scoped to the
// authenticated tenant, and a bare key is a global namespace in which two
// tenants that minted the same key would replay EACH OTHER's stored response.
// That is a cross-tenant leak introduced by a correctness fix — worse than the
// duplicate it prevents. Pinned by tests/unit/platform/middleware-order.spec.ts.
export const idempotencyGuard = idempotencyMiddleware();
app.use('*', idempotencyGuard);

// Secrets UI — load encrypted integration secrets from DB and merge into
// c.env. Tenant comes from the JWT (authed API) or tenantRouter (standalone /
// public slug paths) — see the ORDERING note above. Worker env vars take
// precedence except for the tenant-owned Stripe trio.
app.use('*', integrationSecretsMiddleware);

// Service registry + tenant email/AI config (see the ORDERING note above —
// must run after the JWT middleware so `tenantId` is resolved).
app.use('*', diMiddleware);

// Sprint B-1 — after auth + branding, hydrate the booking-palette context
// (slug + booking host) into branding so MainLayout's <CommandPalette/> can
// render the "Copy my booking link" action without each page having to plumb
// the slug through manually.
app.use('*', inspectorPaletteMiddleware);

// Design System 0520 subsystem B phase 1 — debounced last-active touch. Runs
// after every authenticated request (30 s window per user / worker isolate)
// so TeamStrip's "last active Nm ago" pill stays accurate without hammering
// D1 on every fetch.
app.use('/api/*', touchLastActiveMiddleware);
// Ahead of the report-authoring guard and every router: a refusal for an inspection the caller cannot see must come before any capability refusal.
registerInspectionScopeGuards(app);
registerReportAuthoringGuard(app);
// Right after the capability guard: a published report's content is not written until "Edit and republish".
registerPublishedReportLockGuard(app);
// After the other inspection guards: an inspection restored from a package is an immutable copy.
registerImportedInspectionGuard(app);

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- referenced via `typeof routes` (CoreApiType export below)
const routes = mountWebhookRoutes(
  mountAdminAgentRoutes(
    mountPublicRoutes(
      mountInspectionRoutes(
        mountAuthRoutes(app),
      ),
    )
      // C3 — the client's Notices inbox, its own module under the same prefix.
      .route('/api/portal', portalNoticeRoutes)
      // The client's own notification settings (§4.1) — same portal-session auth.
      .route('/api/portal', portalNotificationPreferenceRoutes),
  ),
);

// Mount the SaaS portal M2M integration routes (the one composition seam).
// No-op surface for standalone. The worker entry 404s these in standalone
// (APP_MODE ≠ saas).
registerPortalIntegration(app);

// OpenAPI Documentation
//
// ⚠️ NOT `app.doc()`. That registers a handler which rebuilds the whole document
// on EVERY request, walking every route on this app and running every Zod schema
// through the converter. Measured in production over 24h: `GET /doc` averaged
// **999.5ms of CPU** with a max of 1022ms — ten times the next most expensive
// endpoint, and about a hundred times the median request.
//
// Two reasons that matters more than its two hits a day suggest. The worker runs
// on a plan whose CPU ceiling is 10ms per invocation, so this single endpoint is
// a hundred times over it. And it is PUBLIC and unauthenticated: one second of
// CPU per request, repeatable by anyone, is a denial-of-service primitive
// pointed at the whole worker rather than a slow page.
//
// The document is a pure function of the route table and the static config
// below, both fixed at module load, so it cannot vary between requests of one
// build. Generated once per isolate and reused.
const OPENAPI_CONFIG = {
    openapi: '3.0.0',
    info: {
        version: '1.0.0-rc.1',
        title: 'OpenInspection Core API',
        description: 'Advanced property inspection platform API documentation.'
    },
} as const;

// The memoization does not bound the attack above: `??=` makes a WARM isolate
// cheap and the lever is arranging for COLD ones. Hence two more, neither enough
// alone — an IP-keyed limiter does nothing distributed, a cache header is walked
// past by a cache-busting query, and only the header helps a cold isolate (by
// never reaching it). Ordering and rationale: openapi-doc-cost.spec.ts.
// ⚠️ Requiring auth, or dropping this outside standalone, is NOT done here —
// both change WHO may read the API surface, which is a product call.
let openApiDocument: ReturnType<typeof app.getOpenAPIDocument> | undefined;
app.get('/doc', async (c) => {
    // Before the build. Refusing after it pays the CPU, then withholds it.
    await checkRateLimit(c, 'openapi-doc');
    openApiDocument ??= (await import('./lib/openapi/build-document')).buildOpenApiDocument(app, OPENAPI_CONFIG);
    c.header('Cache-Control', 'public, max-age=3600');
    return c.json(openApiDocument); // projection-allow: the generated OpenAPI document, which describes the API and holds no rows
});

// Swagger UI moved to a React Router route (GET /ui -> app/routes/docs.tsx) so hono
// renders no browser pages. The OpenAPI document is still served here at /doc above.

// ---------- SSR page handlers removed — React Router v7 frontend serves all HTML pages ----------

// Booking #7 Sprint C-2 — busy-only iCal feed. Subscribers (partner agents,
// the inspector's own personal calendar) see opaque "Busy" blocks with no
// addresses, client names, or emails. Cancelled inspections drop out so
// freed slots become bookable again.
//
// PR 2 T9: path carries the tenant slug because the path-tenant resolver
// (T1) eats the first segment after /inspector/. Without :tenant the
// resolver would treat the inspector slug as the tenant in shared/silo
// modes. Standalone deploys would still work via fixed-tenant fallback,
// but the unified shape applies across all modes.
app.get('/inspector/:tenant/:slug/calendar.ics', async (c) => {
    const slug = c.req.param('slug');
    const tenantSlugFromPath = c.req.param('tenant');
    const tenantId = c.get('resolvedTenantId') || c.get('tenantId');
    // Tenant slug from path must match what tenant-router resolved.
    // The middleware only sets resolvedTenantId on a successful match,
    // so an unresolved path tenant manifests as a 404 here.
    // No secret means no UIDs can be built: 404, not a failure partway through the feed.
    if (!tenantId || !c.env.JWT_SECRET || c.get('requestedTenantSlug') !== tenantSlugFromPath) {
        return c.text('Not found', 404);
    }
    const ics = await c.var.services.ics.busyFeedForInspector(tenantId, slug);
    return new Response(ics, {
        status: 200,
        headers: {
            'Content-Type': 'text/calendar; charset=utf-8',
            'Cache-Control': 'public, max-age=300',
            'Content-Disposition': `inline; filename="${slug}-busy.ics"`,
        },
    });
});

// Sprint 1 C-2 — friendly redirects for token-less agreement / report links.
// Inspectors and customers occasionally type or share the bare path; without
// these handlers the request would fall through to the generic Hono 404.
app.get('/agreement-sign', (c) => c.redirect('/not-found?from=agreement-sign', 302));
app.get('/agreements/sign', (c) => c.redirect('/not-found?from=agreement-sign', 302));

app.route('/', signRedirectRoutes);

// Spec 5H P2 — Public verifier (no-auth, court-friendly). The base JSON route
// `GET /api/public/verify/:envelopeId` is the typed route in server/api/public/verify.ts; its key and document siblings
// are in server/api/public/verify-links.ts.
app.route('/api/public', verifyLinkRoutes);

app.route('/api/public', verifyExportRoutes);

app.get('/', (c) => c.redirect('/inspections'));

// Global catch-all 404. API requests get JSON; everything else gets plain text
// (the React Router v7 frontend handles HTML 404 rendering).
app.notFound((c) => {
    const url = new URL(c.req.url);
    if (url.pathname.startsWith('/api/')) {
        return c.json({ success: false, error: { code: 'NOT_FOUND', message: 'Route not found' } }, 404);
    }
    return c.text('Not found', 404);
});

// CF Workers ESM expects { fetch, scheduled } on the default export.
// Named exports of `scheduled` aren't recognized by the runtime —
// without this `Handler does not export a scheduled() function` fires
// on every cron tick and the automation flush never runs.
import { scheduled as baseScheduled } from './scheduled';
import { queue as queueConsumer } from './queue';
export default {
    fetch: app.fetch.bind(app),
    scheduled: async (event: ScheduledEvent, env: HonoConfig['Bindings'], ctx: ExecutionContext) => {
        await baseScheduled(event, env, ctx);
    },
    // Queue consumers: the Word export queue (`openinspection-word-export`,
    // Commercial PCA Phase W — async .docx build), the cron queue
    // (`openinspection-cron`, one background job per message), the cmd queue
    // (`inspectorhub-cmd-saas`, portal→core commands — A-21), and the sync DLQ
    // (`inspectorhub-sync-dlq-saas`, dead core→portal envelopes → outbox
    // `failed` writeback). Never throws.
    //
    // The body moved to `./queue` so `workers/app.ts` can reach it without
    // evaluating this module (and with it every route). This export stays so
    // the default export keeps its full shape for any other consumer.
    queue: queueConsumer,
};

// The signing workflow and the presence / collaboration Durable Objects. wrangler needs
// them exported from the entrypoint so it can discover the class names referenced by
// [[durable_objects.bindings]] in wrangler.jsonc; they are defined in one place,
// `./lib/worker-exports`, so the generated worker types can name them without this module.
export { SignCompletionWorkflow, InspectionPresenceDO, TenantPresenceDO, InspectionDocDO } from './lib/worker-exports';

// Exported for the route-metadata vitest gate; OpenAPIHono.getOpenAPIDocument()
// inspects the doc without needing a live request.
export { app };

// React Router v7 migration — typed RPC client for the frontend React Router v7 app.
// `routes` carries the accumulated path schemas from all chained `.route()`
// calls. Currently the sub-routers use void `.openapi()` calls (not chained),
// so request/response types are blank. Once sub-routers also chain their
// `.openapi()` calls, `hc<CoreApiType>()` will provide full type inference.
//
// Known limitation: TypeScript can't verify that the deeply nested
// `OpenAPIHono<E, S_merged, B>` satisfies `Hono<any,any,any>` when S_merged
// has 40+ intersected MergeSchemaPath entries. The frontend uses `as any` to
// bridge this constraint until sub-router types are individually chained.
export type CoreApiType = typeof routes;


