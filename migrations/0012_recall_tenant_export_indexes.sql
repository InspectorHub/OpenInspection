DROP INDEX `idx_recall_match_feedback_tenant`;--> statement-breakpoint
CREATE INDEX `idx_recall_match_feedback_tenant_id` ON `recall_match_feedback` (`tenant_id`,`id`);--> statement-breakpoint
CREATE INDEX `idx_recall_check_metadata_tenant_id` ON `recall_check_metadata` (`tenant_id`,`id`);--> statement-breakpoint
CREATE INDEX `idx_recall_monitor_alerts_tenant_id` ON `recall_monitor_alerts` (`tenant_id`,`id`);