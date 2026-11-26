CREATE TABLE `request_instances` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`requestId` integer NOT NULL,
	`name` text NOT NULL,
	`url` text NOT NULL,
	`body` text,
	`bodyType` text DEFAULT 'none' NOT NULL,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	FOREIGN KEY (`requestId`) REFERENCES `requests`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `request_instances_request_idx` ON `request_instances` (`requestId`);
--> statement-breakpoint
ALTER TABLE `run_results` ADD `instanceId` integer;
--> statement-breakpoint
CREATE INDEX `run_results_instance_idx` ON `run_results` (`instanceId`);
