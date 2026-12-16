CREATE TABLE `vibration_iot_devices` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`device_id` text NOT NULL,
	`gateway_id` text NOT NULL,
	`config` text NOT NULL,
	`token_hash` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `viot_workspace_device` ON `vibration_iot_devices` (`workspace_id`,`device_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `viot_token` ON `vibration_iot_devices` (`token_hash`);--> statement-breakpoint
CREATE TABLE `vibration_iot_log` (
	`id` text PRIMARY KEY NOT NULL,
	`device` text NOT NULL,
	`action` text NOT NULL,
	`at` text NOT NULL,
	`detail` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `viot_log_time` ON `vibration_iot_log` (`device`,`at`);--> statement-breakpoint
CREATE TABLE `vibration_iot_packets` (
	`id` text PRIMARY KEY NOT NULL,
	`device` text NOT NULL,
	`message_id` text NOT NULL,
	`captured` text NOT NULL,
	`received` text NOT NULL,
	`kind` text NOT NULL,
	`fingerprint` text NOT NULL,
	`body` text NOT NULL,
	`raw_key` text,
	`alert` text,
	`acknowledged` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `viot_device_message` ON `vibration_iot_packets` (`device`,`message_id`);--> statement-breakpoint
CREATE INDEX `viot_order` ON `vibration_iot_packets` (`device`,`captured`,`id`);--> statement-breakpoint
CREATE INDEX `viot_received` ON `vibration_iot_packets` (`device`,`received`);