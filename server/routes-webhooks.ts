/**
 * Route mounts, group 5 of 5 — split out of `./index.ts` (file-size cap).
 *
 * Mount order is load-bearing: it is identical to the order these routes were
 * mounted in `index.ts`. Each mount function takes the app returned by the
 * previous group, so `typeof routes` in `index.ts` still accumulates every
 * sub-router's path schema exactly as before.
 */
import type { mountAdminAgentRoutes } from './routes-admin-agent';

import { setupWizardRoutes } from './features/setup-wizard';
import { smsWebhookRoutes } from './api/sms';
import qboRoutes from './api/qbo';
import qboWebhookRoutes from './api/qbo-webhook';
import qboOauthRoutes from './api/qbo-oauth';
import { QBO_OAUTH_MOUNT } from './lib/qbo-oauth-paths';
import stripeWebhookRoutes from './api/stripe-webhook';
import agreementsRenderRoutes from './api/agreements-render';
import wellKnownRoutes from './api/well-known';
import mcpGrantsRoutes from './api/mcp-grants';

export function mountWebhookRoutes(app: ReturnType<typeof mountAdminAgentRoutes>) {
  return app
  // Inbound webhooks mount at the TOP LEVEL, never under /api/: the producer
  // owns the body schema, headers and signature, and none of the /api/*
  // middleware applies — no CORS, no last-active touch, no idempotency guard
  // (they dedupe via processed_webhook_events), and emphatically no
  // subscription gate: a lapsed tenant is when a provider most needs delivery.
  .route('/webhooks/quickbooks', qboWebhookRoutes)
  // Browser-facing OAuth pair (/connect, /callback). The redirect_uri Intuit
  // matches byte-for-byte comes from one constant; see lib/qbo-oauth-paths.ts.
  .route(QBO_OAUTH_MOUNT, qboOauthRoutes)
  // Management API, same prefix but AFTER the pair — its router-wide use('*')
  // guards would else 401 Intuit's cookie-less /callback (qbo-api-mount.spec).
  .route('/api/integrations/qbo', qboRoutes)
  // :tenant is load-bearing — Stripe's verifier secret is per-tenant, so
  // PUBLIC_PREFIXES must resolve it BEFORE the signature can be checked.
  .route('/webhooks/stripe/:tenant', stripeWebhookRoutes)
  .route('/webhooks/stripe', stripeWebhookRoutes)
  // Track L (D9) — SMS inbound/status, compliance-status, email events.
  .route('/webhooks', smsWebhookRoutes)
  // Remote MCP OAuth — grant management API (self list/revoke + admin oversight).
  // Mounted at /api/mcp so paths become /api/mcp/grants*.
  .route('/api/mcp', mcpGrantsRoutes)
  // Spec 5H — signed agreement render for Browser-Run PDF export (token-in-URL, no JWT).
  .route('/m2m', agreementsRenderRoutes)
  // Spec 5H — public key discovery for independent verification of tenant signing keys.
  .route('/.well-known', wellKnownRoutes)
  // Profile-gated setup wizard — 404s in saas modes (see features/setup-wizard).
  .route('/setup', setupWizardRoutes())
;
}
