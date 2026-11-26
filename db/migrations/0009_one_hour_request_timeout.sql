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
	`timeoutMs` integer DEFAULT 3600000 NOT NULL,
	`sortOrder` integer DEFAULT 0 NOT NULL,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_requests`("id", "collectionId", "folderId", "name", "method", "url", "headers", "body", "bodyType", "authType", "bearerToken", "basicUsername", "basicPassword", "authScope", "timeoutMs", "sortOrder", "createdAt", "updatedAt")
SELECT "id", "collectionId", "folderId", "name", "method", "url", "headers", "body", "bodyType", "authType", "bearerToken", "basicUsername", "basicPassword", "authScope", CASE WHEN "timeoutMs" > 3600000 THEN 3600000 ELSE "timeoutMs" END, "sortOrder", "createdAt", "updatedAt"
FROM `requests`;--> statement-breakpoint
DROP TABLE `requests`;--> statement-breakpoint
ALTER TABLE `__new_requests` RENAME TO `requests`;--> statement-breakpoint
CREATE INDEX `requests_collection_idx` ON `requests` (`collectionId`);--> statement-breakpoint
PRAGMA foreign_keys=ON;
