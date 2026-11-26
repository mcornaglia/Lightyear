CREATE TABLE `collections` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`sortOrder` integer DEFAULT 0 NOT NULL,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `entra_config` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`tenantId` text DEFAULT '' NOT NULL,
	`clientId` text DEFAULT '' NOT NULL,
	`clientSecret` text DEFAULT '' NOT NULL,
	`defaultScope` text DEFAULT '' NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`updatedAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `requests` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`collectionId` integer NOT NULL,
	`name` text NOT NULL,
	`method` text DEFAULT 'GET' NOT NULL,
	`url` text NOT NULL,
	`headers` text DEFAULT '[]' NOT NULL,
	`body` text,
	`bodyType` text DEFAULT 'none' NOT NULL,
	`authType` text DEFAULT 'none' NOT NULL,
	`bearerToken` text,
	`authScope` text,
	`timeoutMs` integer DEFAULT 30000 NOT NULL,
	`sortOrder` integer DEFAULT 0 NOT NULL,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `requests_collection_idx` ON `requests` (`collectionId`);--> statement-breakpoint
CREATE TABLE `run_results` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`runId` integer NOT NULL,
	`requestId` integer,
	`requestName` text NOT NULL,
	`method` text NOT NULL,
	`url` text NOT NULL,
	`statusCode` integer,
	`latencyMs` integer NOT NULL,
	`responseSize` integer DEFAULT 0 NOT NULL,
	`error` text,
	`responseSnippet` text,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `run_results_run_idx` ON `run_results` (`runId`);--> statement-breakpoint
CREATE INDEX `run_results_request_idx` ON `run_results` (`requestId`);--> statement-breakpoint
CREATE INDEX `run_results_created_idx` ON `run_results` (`createdAt`);--> statement-breakpoint
CREATE TABLE `runs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`triggerType` text DEFAULT 'manual' NOT NULL,
	`collectionId` integer,
	`collectionName` text,
	`scheduleId` integer,
	`startedAt` integer NOT NULL,
	`finishedAt` integer,
	`total` integer DEFAULT 0 NOT NULL,
	`okCount` integer DEFAULT 0 NOT NULL,
	`failCount` integer DEFAULT 0 NOT NULL,
	`errorCount` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `runs_started_idx` ON `runs` (`startedAt`);--> statement-breakpoint
CREATE TABLE `schedules` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`targetType` text DEFAULT 'collection' NOT NULL,
	`targetId` integer NOT NULL,
	`intervalSec` integer NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`lastRunAt` integer,
	`nextRunAt` integer,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`token` text NOT NULL,
	`userId` integer NOT NULL,
	`expiresAt` integer NOT NULL,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sessions_token_unique` ON `sessions` (`token`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`email` text,
	`name` text,
	`entraOid` text,
	`createdAt` integer NOT NULL,
	`lastLoginAt` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_entraOid_unique` ON `users` (`entraOid`);