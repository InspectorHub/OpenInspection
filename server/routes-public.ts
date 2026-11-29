/**
 * Route mounts, group 3 of 5 — split out of `./index.ts` (file-size cap).
 *
 * Mount order is load-bearing: it is identical to the order these routes were
 * mounted in `index.ts`. Each mount function takes the app returned by the
 * previous group, so `typeof routes` in `index.ts` still accumulates every
 * sub-router's path schema exactly as before.
 */
import type { mountInspectionRoutes } from './routes-inspections';

import { bookingsRoutes } from './api/bookings';
import { smsPublicRoutes } from './api/sms';
import { clientMessageRoutes } from './api/messages';
import widgetRoutes from './api/widget';
import repairBuilderRoutes from './api/repair-builder';
import portalRoutes from './api/portal';
import portalNoticeRoutes from './api/portal/notices';
import portalNotificationPreferenceRoutes from './api/portal/notification-preferences';
import publicSlugRoutes from './api/public-slug';
import unsubscribeRoutes from './api/unsubscribe';
import publicShareRoutes from './api/public-share';
import publicReportRoutes from './api/public-report';
import { publicUploadsRoutes } from './api/public/uploads';
import clientDocumentsRoutes from './api/client-documents';
import profileRoutes from './api/profile';

export function mountPublicRoutes(app: ReturnType<typeof mountInspectionRoutes>) {
  return app
  // C-10 residual ③-A — public token-gated report/observe/invoice/inspector
  // endpoints. Mounted first so its static paths win over the other public routers.
  .route('/api/public', publicReportRoutes)
  .route('/api/public', bookingsRoutes)
  .route('/api/public/widget', widgetRoutes)
  // Booking #7 Sprint A — slug availability check; under /api/public so the slug
  // input on /settings/profile (and any future un-authed page) needs no JWT.
  .route('/api/public', publicSlugRoutes)
  // Booking #7 Sprint A — authenticated profile endpoints (slug write).
  .route('/api/profile', profileRoutes)
  // RRB builder CRUD — interactive repair request list authoring (Task 4).
  .route('/api/public', repairBuilderRoutes)
  // UC-C-7 — public share-token mint (customer Forward report flow).
  .route('/api/public', publicShareRoutes)
  // Unified client portal ⑦ — client document streaming upload/list/download/delete
  // (router defines /inspections/:id/documents). Session- OR token-gated; the
  // global JWT middleware skips /api/public/* so auth is performed in-route.
  .route('/api/public', clientDocumentsRoutes)
  // Customer messaging ⑥ — client message routes (router defines
  // /inspections/:id/messages...). Session- OR token-gated via resolveClientActor;
  // the global JWT middleware skips /api/public/* so auth is performed in-route.
  .route('/api/public', clientMessageRoutes)
  // Track L (D6) — the SMS opt-in pair (resolve/confirm) a person opens.
  .route('/api/public', smsPublicRoutes)
  // Signed email unsubscribe. MUST stay under /api/public — that prefix is what
  // keeps it outside the agent-terms gate; see server/api/unsubscribe.ts.
  .route('/api/public', unsubscribeRoutes)
  // Native background uploads: authorized by the signed token in the query string, not a session.
  .route('/api/public', publicUploadsRoutes)
  // Unified client portal — magic-link request/redeem + session-gated data routes.
  // The :tenant slug lives inside the route definitions (tenantRouter resolves it).
  .route('/api/portal', portalRoutes)
  // C3 — the client's Notices inbox, its own module under the same prefix.
  .route('/api/portal', portalNoticeRoutes)
  // The client's own notification settings (§4.1) — same portal-session auth.
  .route('/api/portal', portalNotificationPreferenceRoutes)
;
}
