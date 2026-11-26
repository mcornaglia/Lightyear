PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_requests` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`collectionId` integer NOT NULL,
	`folderId` integer,
	`name` text NOT NULL,
	`method` text DEFAULT 'GET' NOT NULL,
	`url` text NOT NULL,
	`headers` text DEFAULT '[]' NOT NULL,
	`body` text,
	`bodyType` text DEFAULT 'none' NOT NULL,
	`authType` text DEFAULT 'inherit' NOT NULL,
	`bearerToken` text,
	`basicUsername` text,
	`basicPassword` text,
	`authScope` text,
	`timeoutMs` integer DEFAULT 30000 NOT NULL,
	`sortOrder` integer DEFAULT 0 NOT NULL,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_requests`("id", "collectionId", "folderId", "name", "method", "url", "headers", "body", "bodyType", "authType", "bearerToken", "authScope", "timeoutMs", "sortOrder", "createdAt", "updatedAt") SELECT "id", "collectionId", "folderId", "name", "method", "url", "headers", "body", "bodyType", "authType", "bearerToken", "authScope", "timeoutMs", "sortOrder", "createdAt", "updatedAt" FROM `requests`;--> statement-breakpoint
DROP TABLE `requests`;--> statement-breakpoint
ALTER TABLE `__new_requests` RENAME TO `requests`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `requests_collection_idx` ON `requests` (`collectionId`);--> statement-breakpoint
ALTER TABLE `collections` ADD `authType` text DEFAULT 'inherit' NOT NULL;--> statement-breakpoint
ALTER TABLE `collections` ADD `bearerToken` text;--> statement-breakpoint
ALTER TABLE `collections` ADD `basicUsername` text;--> statement-breakpoint
ALTER TABLE `collections` ADD `basicPassword` text;--> statement-breakpoint
ALTER TABLE `collections` ADD `authScope` text;--> statement-breakpoint
ALTER TABLE `folders` ADD `authType` text DEFAULT 'inherit' NOT NULL;--> statement-breakpoint
ALTER TABLE `folders` ADD `bearerToken` text;--> statement-breakpoint
ALTER TABLE `folders` ADD `basicUsername` text;--> statement-breakpoint
ALTER TABLE `folders` ADD `basicPassword` text;--> statement-breakpoint
ALTER TABLE `folders` ADD `authScope` text;--> statement-breakpoint
ALTER TABLE `projects` ADD `authType` text DEFAULT 'inherit' NOT NULL;--> statement-breakpoint
ALTER TABLE `projects` ADD `bearerToken` text;--> statement-breakpoint
ALTER TABLE `projects` ADD `basicUsername` text;--> statement-breakpoint
ALTER TABLE `projects` ADD `basicPassword` text;--> statement-breakpoint
ALTER TABLE `projects` ADD `authScope` text;