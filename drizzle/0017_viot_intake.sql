CREATE TABLE `vibration_iot_points` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`equipment_id` text NOT NULL,
	`point_id` text NOT NULL,
	`binding` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `viot_point_binding` ON `vibration_iot_points` (`workspace_id`,`point_id`);--> statement-breakpoint
ALTER TABLE `vibration_iot_packets` ADD `input_state` text;--> statement-breakpoint
ALTER TABLE `vibration_iot_packets` ADD `stream_class` text;--> statement-breakpoint
ALTER TABLE `vibration_iot_packets` ADD `seq_no` real;--> statement-breakpoint
ALTER TABLE `vibration_iot_packets` ADD `session_ref` text;--> statement-breakpoint
ALTER TABLE `vibration_iot_packets` ADD `gap_after` real;--> statement-breakpoint
CREATE INDEX `viot_sequence` ON `vibration_iot_packets` (`device`,`session_ref`,`seq_no`);--> statement-breakpoint
CREATE INDEX `viot_inputs` ON `vibration_iot_packets` (`device`,`kind`,`received`,`id`);