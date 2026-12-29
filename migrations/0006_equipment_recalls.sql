CREATE TABLE `recall_manufacturers` (
	`id` text PRIMARY KEY NOT NULL,
	`recall_id` text NOT NULL,
	`manufacturer_normalized` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_recall_manufacturers_normalized` ON `recall_manufacturers` (`manufacturer_normalized`);--> statement-breakpoint
CREATE INDEX `idx_recall_manufacturers_recall` ON `recall_manufacturers` (`recall_id`);--> statement-breakpoint
CREATE TABLE `recall_models` (
	`id` text PRIMARY KEY NOT NULL,
	`recall_id` text NOT NULL,
	`model_normalized` text NOT NULL,
	`model_raw` text NOT NULL,
	`match_kind` text DEFAULT 'exact' NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_recall_models_normalized` ON `recall_models` (`model_normalized`);--> statement-breakpoint
CREATE INDEX `idx_recall_models_recall` ON `recall_models` (`recall_id`);--> statement-breakpoint
CREATE TABLE `recall_sync_state` (
	`source` text PRIMARY KEY NOT NULL,
	`last_success_at` integer,
	`last_publish_cursor` integer,
	`record_count` integer DEFAULT 0 NOT NULL,
	`last_error` text,
	`lock_token` text,
	`lock_expires_at` integer,
	`backfill_cursor` text,
	`continuation_json` text,
	`last_reconciled_at` integer,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `recalls` (
	`id` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`source_id` text NOT NULL,
	`recall_number` text,
	`recall_date` integer,
	`title` text NOT NULL,
	`hazard` text,
	`remedy` text,
	`consumer_contact` text,
	`url` text,
	`products_json` text NOT NULL,
	`manufacturers_json` text NOT NULL,
	`serial_ranges_json` text NOT NULL,
	`raw_json` text,
	`is_withdrawn` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_recalls_source` ON `recalls` (`source`,`source_id`);--> statement-breakpoint
CREATE INDEX `idx_recalls_recall_date` ON `recalls` (`recall_date`);