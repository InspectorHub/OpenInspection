// Admin → Settings sub-router (Phase 1.3 split of server/api/admin.ts).
//
// Per-tenant settings surfaces: attention thresholds, dashboard column prefs,
// booking/tenant-config flags, scheduling event-types CRUD, and communication
// (sender/reply-to) config. Route definitions are co-located with their
// `.openapi()` handlers; bodies are byte-identical to the original admin.ts.
// Mounted at `/` by the admin aggregator, preserving the original paths.
//
// `validateCommunicationPatch` lives here (it is the communication route's
// shared, unit-tested rule) and is re-exported from the admin aggregator so
// existing `import { validateCommunicationPatch } from '../api/admin'` callers
// keep resolving.
import { createApiRouter } from '../../lib/openapi-router';
import { registerAdminSettingsThresholdsRoutes, adminSettingsThresholdsRouteConfigs } from './admin-settings-thresholds';
import { registerAdminSettingsTenantConfigRoutes, adminSettingsTenantConfigRouteConfigs } from './admin-settings-tenant-config';
import { registerAdminSettingsEventTypesRoutes, adminSettingsEventTypesRouteConfigs } from './admin-settings-event-types';
import { registerAdminSettingsCommunicationRoutes, adminSettingsCommunicationRouteConfigs } from './admin-settings-communication';

// `validateCommunicationPatch` lives in ./admin-settings-communication.ts
// (it is the communication route's shared, unit-tested rule) and is
// re-exported here so existing `import { validateCommunicationPatch }
// from '../api/admin'` callers keep resolving.
export { validateCommunicationPatch } from './admin-settings-communication';

const app = createApiRouter();
registerAdminSettingsThresholdsRoutes(app);
registerAdminSettingsTenantConfigRoutes(app);
registerAdminSettingsEventTypesRoutes(app);
registerAdminSettingsCommunicationRoutes(app);

/** Registration order. Drives the typed client; a test pins it to what `app` really registered. */
export const adminSettingsRouteConfigs = [
    ...adminSettingsThresholdsRouteConfigs,
    ...adminSettingsTenantConfigRouteConfigs,
    ...adminSettingsEventTypesRouteConfigs,
    ...adminSettingsCommunicationRouteConfigs,
] as const;

export default app;
