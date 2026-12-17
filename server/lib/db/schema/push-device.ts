import { sqliteTable, text, integer, index, uniqueIndex } from 'drizzle-orm/sqlite-core';

/**
 * A device that can receive push notifications for one signed-in staff user.
 *
 * One row per device token, across the whole deployment: a token names one
 * installed app on one device, so registering it again — after a sign-out and
 * sign-in as someone else, or in another workspace — MOVES the row to the
 * current sign-in instead of leaving the previous person's notifications
 * arriving on a device that no longer represents them. That is why the unique
 * index is on `token` alone and not on (tenant_id, token).
 *
 * The token is a delivery address, not a credential anyone can sign in with,
 * but it is still not data that travels: the data-package classification
 * leaves this table out, and a tenant purge removes the rows (they carry
 * `tenant_id`). Rows are also deleted when the push provider reports the
 * token dead, when the app unregisters on sign-out, and by the push sweep
 * once a device has not been seen for a long while.
 *
 * Referential integrity is enforced by the service layer (no foreign keys).
 */
export const PUSH_PLATFORMS = ['android', 'ios'] as const;
export type PushPlatform = (typeof PUSH_PLATFORMS)[number];

export const pushDevices = sqliteTable('push_devices', {
    id:        text('id').primaryKey(),
    tenantId:  text('tenant_id').notNull(),
    userId:    text('user_id').notNull(),
    platform:  text('platform', { enum: [...PUSH_PLATFORMS] }).notNull(),
    token:     text('token').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    // Refreshed on every registration, which the app repeats on each sign-in
    // and whenever the system rotates the token. The sweep's stale-device
    // cleanup reads this, never created_at: a device used daily for a year
    // is not stale.
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
}, (t) => [
    uniqueIndex('uq_push_devices_token').on(t.token),
    index('idx_push_devices_tenant_user').on(t.tenantId, t.userId),
    // Tenant export paging reads (tenant_id, id); see tenant-export-indexes.spec.ts.
    index('idx_push_devices_tenant_id').on(t.tenantId, t.id),
]);

export type PushDevice = typeof pushDevices.$inferSelect;
