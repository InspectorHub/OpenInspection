DROP INDEX `uq_recall_check_metadata_item`;--> statement-breakpoint
ALTER TABLE `recall_check_metadata` ADD `group_key` text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_recall_check_metadata_item` ON `recall_check_metadata` (`tenant_id`,`inspection_id`,`unit_id`,`section_id`,`item_id`,`group_key`);--> statement-breakpoint
DROP INDEX `uq_recall_monitor_alert_item_notice`;--> statement-breakpoint
ALTER TABLE `recall_monitor_alerts` ADD `group_key` text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_recall_monitor_alert_item_notice` ON `recall_monitor_alerts` (`tenant_id`,`inspection_id`,`unit_id`,`section_id`,`item_id`,`group_key`,`recall_id`);--> statement-breakpoint
ALTER TABLE `recall_monitor_state` ADD `cursor_equipment_key` text;--> statement-breakpoint
ALTER TABLE `recall_monitor_state` ADD `library_synced_at` integer;