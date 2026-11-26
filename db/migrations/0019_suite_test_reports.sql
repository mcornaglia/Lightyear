ALTER TABLE `run_results` ADD `execListItemId` integer;--> statement-breakpoint
ALTER TABLE `run_results` ADD `userIndex` integer;--> statement-breakpoint
ALTER TABLE `run_results` ADD `userName` text;--> statement-breakpoint
ALTER TABLE `run_results` ADD `executionNumber` integer;--> statement-breakpoint
ALTER TABLE `runs` ADD `testType` text;--> statement-breakpoint
ALTER TABLE `runs` ADD `userCount` integer;--> statement-breakpoint
ALTER TABLE `runs` ADD `rounds` integer;--> statement-breakpoint
ALTER TABLE `runs` ADD `rampDelayMs` integer;