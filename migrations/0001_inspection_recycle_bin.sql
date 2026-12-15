-- Recycle bin for deleted inspections (#610): deleted_at marks a binned
-- inspection (NULL = live); deleted_by names who deleted it. Rows are
-- permanently purged once deleted_at is past the retention window.
ALTER TABLE `inspections` ADD `deleted_at` integer;--> statement-breakpoint
ALTER TABLE `inspections` ADD `deleted_by` text;--> statement-breakpoint
CREATE INDEX `idx_inspections_tenant_deleted` ON `inspections` (`tenant_id`,`deleted_at`);