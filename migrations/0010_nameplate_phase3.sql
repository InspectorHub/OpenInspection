-- Nameplate phase 3: tenant-owned recall state.
--
-- The recall library tables (recalls / recall_models / recall_manufacturers /
-- recall_sync_state) already key rows by source, so the Health Canada source
-- needs no DDL — it lands in the same tables with source = 'health_canada'.
--
-- What is new is tenant state, and the rule it respects: a recall conclusion
-- is never stored. recall_check_metadata stores only tier + data date +
-- input hash (publish readiness: an input edit changes the hash and the item
-- counts as unchecked again). Inspector not-a-match feedback already has its
-- table (0009 recall_match_feedback) and is not duplicated here.
-- recall_monitor_alerts is the
-- continuous-monitoring dedupe ledger (one alert per delivered item per
-- notice; possible-level rows wait for the weekly digest).
-- recall_monitor_state is the singleton sweep cursor.

CREATE TABLE `recall_check_metadata` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`inspection_id` text NOT NULL,
	`unit_id` text DEFAULT '_default' NOT NULL,
	`section_id` text NOT NULL,
	`item_id` text NOT NULL,
	`tier` text NOT NULL,
	`data_as_of` integer,
	`input_hash` text NOT NULL,
	`checked_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_recall_check_metadata_item` ON `recall_check_metadata` (`tenant_id`,`inspection_id`,`unit_id`,`section_id`,`item_id`);--> statement-breakpoint
CREATE INDEX `idx_recall_check_metadata_tenant_inspection` ON `recall_check_metadata` (`tenant_id`,`inspection_id`);--> statement-breakpoint
CREATE TABLE `recall_monitor_alerts` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`inspection_id` text NOT NULL,
	`unit_id` text DEFAULT '_default' NOT NULL,
	`section_id` text NOT NULL,
	`item_id` text NOT NULL,
	`item_label` text NOT NULL,
	`recall_id` text NOT NULL,
	`level` text NOT NULL,
	`notified_at` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_recall_monitor_alert_item_notice` ON `recall_monitor_alerts` (`tenant_id`,`inspection_id`,`unit_id`,`section_id`,`item_id`,`recall_id`);--> statement-breakpoint
CREATE INDEX `idx_recall_monitor_alerts_pending` ON `recall_monitor_alerts` (`level`,`notified_at`);--> statement-breakpoint
CREATE INDEX `idx_recall_monitor_alerts_tenant` ON `recall_monitor_alerts` (`tenant_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `recall_monitor_state` (
	`id` text PRIMARY KEY NOT NULL,
	`cursor_inspection_id` text,
	`last_run_at` integer,
	`last_digest_at` integer,
	`updated_at` integer NOT NULL
);
