CREATE TABLE `performance_events` (
	`id` text PRIMARY KEY NOT NULL,
	`operation` text NOT NULL,
	`duration_ms` integer NOT NULL,
	`detail_json` text DEFAULT '{}' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `performance_events_operation_created_at_idx`
ON `performance_events` (`operation`, `created_at`);
