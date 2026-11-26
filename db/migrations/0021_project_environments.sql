ALTER TABLE `projects` ADD `environments` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `projects` ADD `activeEnvironment` text;