/**
 * Route mounts, group 4 of 5 — split out of `./index.ts` (file-size cap).
 *
 * Mount order is load-bearing: it is identical to the order these routes were
 * mounted in `index.ts`. Each mount function takes the app returned by the
 * previous group, so `typeof routes` in `index.ts` still accumulates every
 * sub-router's path schema exactly as before.
 */
import type { mountPublicRoutes } from './routes-public';

import { smsAdminRoutes } from './api/sms';
import adminRoutes from './api/admin';
import adminBrandingRoutes from './api/admin/branding';
import adminDefectCategoriesRoutes from './api/admin/admin-defect-categories';
import secretsRoutes from './api/secrets';
import emailTemplateRoutes from './api/email-templates';
import agentRoutes from './api/agent';
import agentsRoutes from './api/agents';
import agentSignupRoutes from './api/agent-signup';
import { agentMagicLoginRequestRoutes } from './api/agent/magic-login';
import { agentReportContextRoutes } from './api/agent/report-context'; // Spec 3 Task 3
import { agentNoticeRoutes } from './api/agent/notices'; // C3 — agent Notices inbox
import { agentLoginRoutes } from './api/agent/login'; // Spec 3 Task 5
import { agentTermsRoutes } from './api/agent/terms'; // the way out of the agent-terms gate
import placesRoutes from './api/places';
import { availabilityRoutes } from './api/availability';
import calendarRoutes from './api/calendar';
import calendarEventsRoutes from './api/calendar-events';
import scheduleWeekSummaryRoutes from './api/schedule-week-summary';
import teamRoutes from './api/team';
import { clientRoutes } from './api/client';
import contactRoutes from './api/contacts';
import contactsImportRoutes from './api/contacts/import';
import migrationIntakeRoutes from './api/migration-intake';
import invoiceRoutes from './api/invoices';
import { servicesRoutes } from './api/services';
import automationsRoutes from './api/automations';
import messageTemplateRoutes from './api/message-templates';
import metricsRoutes from './api/metrics';
import auditRoutes from './api/audit';
import marketplaceRoutes from './api/marketplace';
import dataRoutes from './api/data';
import icsRoutes from './api/ics';
import userRoutes from './api/users';
import messageRoutes from './api/messages';
import notificationsRoutes from './api/notifications';
import notificationPreferenceRoutes from './api/notification-preferences';
import recommendationsRoutes from './api/recommendations';
import contractorTypesRoutes from './api/contractor-types';
import roleProfilesRoutes from './api/role-profiles';
import ratingSystemsRoutes from './api/rating-systems';
import eventsRoutes from './api/events';
import inspectionTypesRoutes from './api/inspection-types';
import conciergeRoutes from './api/concierge';
import sessionContextRoutes from './api/session-context';
import evidenceRoutes from './api/evidence';
import equipmentRoutes from './api/equipment';

export function mountAdminAgentRoutes(app: ReturnType<typeof mountPublicRoutes>) {
  return app
  .route('/api/admin', adminRoutes)
  // Branding sub-router — extracted to fix hono/client type-collapse (C-10)
  .route('/api/admin', adminBrandingRoutes)
  // Evidence download — GET /api/admin/agreement-requests/:id/pdf + certificate.pdf
  .route('/api/admin', evidenceRoutes)
  // Secrets UI — GET/PUT/POST /api/admin/secrets for all 14 integration keys
  .route('/api/admin', secretsRoutes)
  // Track L — authed SMS consent attestation + test-send + consent status.
  .route('/api/admin', smsAdminRoutes)
  // Email-template CRUD + preview — GET/PUT/POST /api/admin/email-templates
  .route('/api/admin', emailTemplateRoutes)
  // Settings + Library IA — GET/POST/PUT/DELETE /api/admin/inspection-types
  .route('/api/admin', inspectionTypesRoutes)
  // Authoring unification Plan-4 module K — GET/POST/PUT/DELETE /api/admin/defect-categories
  .route('/api/admin', adminDefectCategoriesRoutes)
  .route('/api/agent', agentRoutes)
  // Agent unified link (Spec 3 Task 2) — POST /api/agent/magic-login/request.
  // The GET /agent/magic-login redeem handler is mounted at root (above); it is in-process only, called by the page's action.
  .route('/api/agent', agentMagicLoginRequestRoutes)
  .route('/api/agent', agentReportContextRoutes) // Spec 3 Task 3 — POST /api/agent/report-context
  .route('/api/agent', agentNoticeRoutes) // C3 — the agent's Notices inbox
  // Spec 3 Task 5 — POST /api/agent/login + POST /api/agent/login-link (core
  // dual-mode front door: password primary, magic-link fallback).
  .route('/api/agent', agentLoginRoutes)
  // POST /api/agent/accept-terms — the door in the agent-terms gate.
  .route('/api/agent', agentTermsRoutes)
  // Agent Accounts A1 — invite + accept endpoints
  .route('/api/agents', agentsRoutes)
  // Agent Accounts A1 — self-serve signup
  .route('/api/agent-signup', agentSignupRoutes)
  // Agent Accounts A3 — concierge magic-link confirmation (public, no JWT)
  .route('/api/concierge', conciergeRoutes)
  // React Router v7 frontend session context (branding + user + deployment info)
  .route('/api/session', sessionContextRoutes)
  .route('/api/places', placesRoutes)
  .route('/api/availability', availabilityRoutes)
  // Mount /api/calendar/events BEFORE /api/calendar so the more-specific path takes precedence.
  .route('/api/calendar/events', calendarEventsRoutes)
  .route('/api/calendar', calendarRoutes)
  .route('/api/schedule', scheduleWeekSummaryRoutes)
  .route('/api/team', teamRoutes)
  .route('/api/client', clientRoutes)
  .route('/api/contacts', contactRoutes)
  // Import sub-router — extracted to fix hono/client type-collapse (C-10)
  .route('/api/contacts', contactsImportRoutes)
  .route('/api/imports', migrationIntakeRoutes)
  .route('/api/recommendations', recommendationsRoutes)
  .route('/api/contractor-types', contractorTypesRoutes)
  .route('/api/role-profiles', roleProfilesRoutes)
  .route('/api/rating-systems', ratingSystemsRoutes)
  .route('/api', eventsRoutes)
  .route('/api/invoices', invoiceRoutes)
  .route('/api/services', servicesRoutes)
  .route('/api/automations', automationsRoutes)
  .route('/api/message-templates', messageTemplateRoutes)
  .route('/api/metrics', metricsRoutes)
  .route('/api/audit', auditRoutes)
  .route('/api/templates/marketplace', marketplaceRoutes)
  .route('/api/data', dataRoutes)
  .route('/api/ics', icsRoutes)
  .route('/api/users', userRoutes)
  // Lone cross-cutting messages summary: GET /api/messages/unread-count (sidebar
  // badge). Per-inspection message routes live under /api/inspections or /api/public.
  .route('/api/messages', messageRoutes)
  .route('/api/notifications', notificationsRoutes)
  .route('/api', notificationPreferenceRoutes)   // reader's own preferences (§4)
  // Equipment recall check against the locally synced CPSC library.
  .route('/api/equipment', equipmentRoutes)
;
}
