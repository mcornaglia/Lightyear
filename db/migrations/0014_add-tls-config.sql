CREATE TABLE `tls_config` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`validateCertificates` integer DEFAULT true NOT NULL,
	`caCert` text DEFAULT '' NOT NULL,
	`updatedAt` integer NOT NULL
);
