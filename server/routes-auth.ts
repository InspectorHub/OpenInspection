/**
 * Route mounts, group 1 of 5 — split out of `./index.ts` (file-size cap).
 *
 * Mount order is load-bearing: it is identical to the order these routes were
 * mounted in `index.ts`. Each mount function takes the app returned by the
 * previous group, so `typeof routes` in `index.ts` still accumulates every
 * sub-router's path schema exactly as before.
 */
import { OpenAPIHono } from '@hono/zod-openapi';
import type { HonoConfig } from './types/hono';

import coreAuthRoutes, { ssoRootRoutes } from './api/auth';
import testHooksRoutes from './api/test-hooks';
import identityRoutes from './api/identity';
import integrationsApiRoutes from './api/integrations';
import integrationsAiRoutes from './api/integrations-ai';
import integrationsTestStepsRoutes from './api/integrations-test-steps';
import analyticsRoutes from './api/analytics';
import billingRoutes from './api/billing';
import usageRoutes from './api/usage';
import { agentMagicLoginRedeemRoutes } from './api/agent/magic-login';

// API Routes

// Module Routes — chained so that `typeof routes` accumulates every sub-router's
// path schema, enabling typed `hc<CoreApiType>()` API calls in the future.
//
// Currently the sub-routers themselves use void `.openapi()` calls, so the
// merged schema carries only path shapes (not request/response types). Once
// sub-routers are also refactored to chain their `.openapi()` calls, the full
// endpoint types will propagate automatically through this chain.
//
// Middleware `.use()` and inline `.get()` handlers are kept as separate `app.*`
// statements (above and below) since they don't affect the route type signature.
export function mountAuthRoutes(app: OpenAPIHono<HonoConfig>) {
  return app
  // Auth mounts ONCE. `GET /sso` alone also answers at the root, because portal mints that absolute URL and the browser follows it.
  .route('/api/auth', coreAuthRoutes)
  .route('/', ssoRootRoutes)
  // Agent unified link — the GET /agent/magic-login redeem handler. The entry does NOT forward that address: it is a page, and the
  // page's Continue action calls this handler in-process, so the handler is never reached from outside the worker.
  .route('/', agentMagicLoginRedeemRoutes)
  // Test-only hooks, fail-closed behind E2E_EMAIL_SINK (404 in prod). See test-hooks.ts.
  .route('/api/__test__', testHooksRoutes)
  .route('/api/billing', billingRoutes)
  .route('/api/usage', usageRoutes)
  // Design System 0520 subsystem E — identity / integrations / analytics.
  .route('/api/identities', identityRoutes)
  .route('/api/integrations', integrationsApiRoutes)
  // Its own base path, not a second router on /api/integrations: two routers
  // under one path collapse to the first in the typed client, so the second's
  // routes would exist at runtime and be uncallable from a loader.
  .route('/api/integrations/ai', integrationsAiRoutes)
  .route('/api/integrations/test-steps', integrationsTestStepsRoutes)
  .route('/api/analytics', analyticsRoutes)
;
}
