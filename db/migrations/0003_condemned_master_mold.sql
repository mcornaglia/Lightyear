CREATE TABLE `folders` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`collectionId` integer NOT NULL,
	`name` text NOT NULL,
	`sortOrder` integer DEFAULT 0 NOT NULL,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `folders_collection_idx` ON `folders` (`collectionId`);--> statement-breakpoint
ALTER TABLE `requests` ADD `folderId` integer;--> statement-breakpoint
ALTER TABLE `runs` ADD `execListId` integer;--> statement-breakpoint
ALTER TABLE `runs` ADD `plannedTotal` integer;