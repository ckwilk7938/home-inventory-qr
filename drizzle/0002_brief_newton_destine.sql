ALTER TABLE `items` ADD `checked_out_at` text;--> statement-breakpoint
ALTER TABLE `items` ADD `checked_out_by` text DEFAULT '' NOT NULL;