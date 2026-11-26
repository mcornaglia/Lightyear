CREATE TABLE `cosmoman_observations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`runResultId` integer NOT NULL,
	`winstonIssueId` text NOT NULL,
	`sourceIssueId` text NOT NULL,
	`summary` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`sentAt` integer NOT NULL,
	`resolvedAt` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cosmoman_observations_runResultId_unique` ON `cosmoman_observations` (`runResultId`);--> statement-breakpoint
CREATE INDEX `cosmoman_observations_winston_issue_idx` ON `cosmoman_observations` (`winstonIssueId`);
