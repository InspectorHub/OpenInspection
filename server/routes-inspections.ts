/**
 * Route mounts, group 2 of 5 — split out of `./index.ts` (file-size cap).
 *
 * Mount order is load-bearing: it is identical to the order these routes were
 * mounted in `index.ts`. Each mount function takes the app returned by the
 * previous group, so `typeof routes` in `index.ts` still accumulates every
 * sub-router's path schema exactly as before.
 */
import type { mountAuthRoutes } from './routes-auth';

import { inspectionsRoutes } from './api/inspections';
import tenantPresenceRoutes from './api/tenant-presence';
import inspectionPrefsRoutes from './api/inspection-prefs';
import aiRoutes from './api/ai';
import { inspectorMessageRoutes } from './api/messages';
import inspectionSyncRoutes from './api/inspection-sync';
import credentialsRoutes from './api/credentials';
import inspectionRequestsRoutes from './api/inspection-requests';
import tagsRoutes, { inspectionTagRoutes } from './api/tags';
import { inspectorDocumentsRoutes } from './api/client-documents';

export function mountInspectionRoutes(app: ReturnType<typeof mountAuthRoutes>) {
  return app
  .route('/api/inspections', inspectionsRoutes)
  .route('/api/credentials', credentialsRoutes)
  // Design System 0520 subsystem B phase 2 — tenant-level presence channel
  // (one WS per dashboard tab). Per-inspection presence is mounted inline on
  // inspectionsRoutes above as /api/inspections/:id/presence/ws.
  .route('/api/tenant', tenantPresenceRoutes)
  // Workflow shortcuts PR — tenant-scoped editor preferences (clone defaults,
  // auto-advance delay, pinned tag ids). GET returns merged defaults; PATCH
  // validates and persists.
  .route('/api/tenant/inspection-prefs', inspectionPrefsRoutes)
  .route('/api/inspections', inspectionSyncRoutes)
  // Sprint 3 S3-3 — tag link/unlink endpoints share the /api/inspections root
  // so the URL carries inspection id + item id directly. Mounted before the
  // generic inspection routes finish registering so OpenAPI catches both.
  .route('/api/inspections', inspectionTagRoutes)
  // Unified client portal ⑦ — authed INSPECTOR document routes. Shares the
  // /api/inspections root (paths are /:id/documents). Behind the global JWT
  // gate by default (/api/inspections/* is not in the isPublic allowlist).
  .route('/api/inspections', inspectorDocumentsRoutes)
  // Customer messaging ⑥ — authed INSPECTOR message routes. Shares the
  // /api/inspections root (paths are /:id/messages...). Behind the global JWT
  // gate by default (mirrors inspectorDocumentsRoutes). The static "messages"
  // segment after :id keeps it disjoint from the per-id document/tag routes.
  .route('/api/inspections', inspectorMessageRoutes)
  .route('/api/tags', tagsRoutes)
  .route('/api/inspection-requests', inspectionRequestsRoutes)
  .route('/api/ai', aiRoutes)
;
}
