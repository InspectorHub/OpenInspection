CREATE TABLE `recall_match_feedback` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`user_id` text NOT NULL,
	`notice_id` text NOT NULL,
	`brand` text NOT NULL,
	`model` text NOT NULL,
	`serial` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_recall_match_feedback_tenant` ON `recall_match_feedback` (`tenant_id`);--> statement-breakpoint
CREATE INDEX `idx_recall_match_feedback_notice` ON `recall_match_feedback` (`notice_id`);