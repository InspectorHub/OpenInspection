CREATE TABLE `session_invalidations` (
	`subject` text PRIMARY KEY NOT NULL,
	`invalidated_at` integer NOT NULL,
	`reason` text NOT NULL,
	`created_at` integer NOT NULL
);
