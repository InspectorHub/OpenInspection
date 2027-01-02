DROP INDEX `uq_recall_check_metadata_item`;--> statement-breakpoint
ALTER TABLE `recall_check_metadata` ADD `report_id` text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_recall_check_metadata_item` ON `recall_check_metadata` (`tenant_id`,`inspection_id`,`report_id`,`unit_id`,`section_id`,`item_id`,`group_key`);