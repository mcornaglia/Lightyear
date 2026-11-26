CREATE TABLE `projects` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`sortOrder` integer DEFAULT 0 NOT NULL,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `collections` ADD `projectId` integer REFERENCES projects(id);--> statement-breakpoint
CREATE INDEX `collections_project_idx` ON `collections` (`projectId`);