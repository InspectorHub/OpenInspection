DROP INDEX `uq_recall_monitor_alert_item_notice`;--> statement-breakpoint
ALTER TABLE `recall_monitor_alerts` ADD `report_id` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `recall_monitor_state` ADD `cursor_report_id` text;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_recall_monitor_alert_item_notice` ON `recall_monitor_alerts` (`tenant_id`,`inspection_id`,`report_id`,`unit_id`,`section_id`,`item_id`,`group_key`,`recall_id`);;--> statement-breakpoint
UPDATE `recall_monitor_alerts` SET `report_id` = (
  SELECT `reports`.`id` FROM `reports`
  WHERE `reports`.`tenant_id` = `recall_monitor_alerts`.`tenant_id`
    AND `reports`.`inspection_id` = `recall_monitor_alerts`.`inspection_id`
    AND `reports`.`kind` = 'primary'
) WHERE EXISTS (
  SELECT 1 FROM `reports`
  WHERE `reports`.`tenant_id` = `recall_monitor_alerts`.`tenant_id`
    AND `reports`.`inspection_id` = `recall_monitor_alerts`.`inspection_id`
    AND `reports`.`kind` = 'primary'
);
