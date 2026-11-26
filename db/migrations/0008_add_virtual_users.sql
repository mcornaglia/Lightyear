CREATE TABLE `virtual_users` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`projectId` integer NOT NULL,
	`name` text NOT NULL,
	`authType` text DEFAULT 'none' NOT NULL,
	`bearerToken` text,
	`basicUsername` text,
	`basicPassword` text,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`projectId`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `virtual_users_project_idx` ON `virtual_users` (`projectId`);
