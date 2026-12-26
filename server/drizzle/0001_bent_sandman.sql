CREATE TABLE `alerts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`type` enum('heart_rate','spo2','temperature','device','system') NOT NULL,
	`severity` enum('critical','warning','info') NOT NULL DEFAULT 'warning',
	`title` varchar(120) NOT NULL,
	`message` text NOT NULL,
	`value` varchar(40),
	`threshold` varchar(80),
	`status` enum('active','acknowledged','resolved') NOT NULL DEFAULT 'active',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`acknowledgedAt` timestamp,
	`acknowledgedBy` int,
	`notifiedAt` timestamp,
	CONSTRAINT `alerts_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `app_meta` (
	`key` varchar(64) NOT NULL,
	`value` text,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `app_meta_key` PRIMARY KEY(`key`)
);
--> statement-breakpoint
CREATE TABLE `patient_profiles` (
	`userId` int NOT NULL,
	`medicalNotes` text,
	`deviceName` varchar(120) NOT NULL DEFAULT 'Xiaomi Smart Band 11 Active',
	`deviceId` varchar(120),
	`dateOfBirth` varchar(20),
	`emergencyContact` varchar(120),
	`hrMin` int NOT NULL DEFAULT 50,
	`hrMax` int NOT NULL DEFAULT 120,
	`spo2Min` int NOT NULL DEFAULT 92,
	`tempMin` double NOT NULL DEFAULT 35.5,
	`tempMax` double NOT NULL DEFAULT 37.5,
	`staleMinutes` int NOT NULL DEFAULT 10,
	`bridgeKeyHash` varchar(64),
	`bridgeKeyPrefix` varchar(12),
	`bridgeKeyCreatedAt` timestamp,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `patient_profiles_userId` PRIMARY KEY(`userId`)
);
--> statement-breakpoint
CREATE TABLE `push_tokens` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`token` varchar(255) NOT NULL,
	`platform` varchar(20) NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `push_tokens_id` PRIMARY KEY(`id`),
	CONSTRAINT `push_tokens_token_unique` UNIQUE(`token`)
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`tokenHash` varchar(64) NOT NULL,
	`expiresAt` timestamp NOT NULL,
	`lastSeenAt` timestamp NOT NULL DEFAULT (now()),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `sessions_id` PRIMARY KEY(`id`),
	CONSTRAINT `sessions_tokenHash_unique` UNIQUE(`tokenHash`)
);
--> statement-breakpoint
CREATE TABLE `vitals` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`heartRate` int,
	`spo2` int,
	`temperature` double,
	`source` enum('demo','ble','health','manual','bridge') NOT NULL DEFAULT 'demo',
	`measuredAt` timestamp NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `vitals_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `users` MODIFY COLUMN `loginMethod` varchar(64) DEFAULT 'password';--> statement-breakpoint
ALTER TABLE `users` MODIFY COLUMN `role` enum('admin','patient') NOT NULL DEFAULT 'patient';--> statement-breakpoint
ALTER TABLE `users` ADD `passwordHash` text;--> statement-breakpoint
ALTER TABLE `users` ADD `isActive` boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `photoUrl` text;--> statement-breakpoint
ALTER TABLE `users` ADD CONSTRAINT `users_email_unique` UNIQUE(`email`);--> statement-breakpoint
CREATE INDEX `alerts_user_time_idx` ON `alerts` (`userId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `alerts_status_idx` ON `alerts` (`status`);--> statement-breakpoint
CREATE INDEX `push_tokens_user_idx` ON `push_tokens` (`userId`);--> statement-breakpoint
CREATE INDEX `sessions_user_idx` ON `sessions` (`userId`);--> statement-breakpoint
CREATE INDEX `vitals_user_time_idx` ON `vitals` (`userId`,`measuredAt`);--> statement-breakpoint
CREATE INDEX `vitals_time_idx` ON `vitals` (`measuredAt`);