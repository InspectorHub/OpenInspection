-- Push notifications: push_devices holds one row per registered device token
-- (unique on the token, so re-registering moves it to the current sign-in);
-- notifications.pushed_at stamps when push delivery for a row was settled.
CREATE TABLE `push_devices` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`user_id` text NOT NULL,
	`platform` text NOT NULL,
	`token` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_push_devices_token` ON `push_devices` (`token`);--> statement-breakpoint
CREATE INDEX `idx_push_devices_tenant_user` ON `push_devices` (`tenant_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `idx_push_devices_tenant_id` ON `push_devices` (`tenant_id`,`id`);--> statement-breakpoint
ALTER TABLE `notifications` ADD `pushed_at` integer;--> statement-breakpoint
CREATE INDEX `idx_notifications_push_due` ON `notifications` (`pushed_at`,`created_at`);