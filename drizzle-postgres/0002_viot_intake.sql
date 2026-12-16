CREATE TABLE "vibration_iot_points" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"equipment_id" text NOT NULL,
	"point_id" text NOT NULL,
	"binding" text NOT NULL,
	"created_at" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "vibration_iot_packets" ADD COLUMN "input_state" text;--> statement-breakpoint
ALTER TABLE "vibration_iot_packets" ADD COLUMN "stream_class" text;--> statement-breakpoint
ALTER TABLE "vibration_iot_packets" ADD COLUMN "seq_no" double precision;--> statement-breakpoint
ALTER TABLE "vibration_iot_packets" ADD COLUMN "session_ref" text;--> statement-breakpoint
ALTER TABLE "vibration_iot_packets" ADD COLUMN "gap_after" double precision;--> statement-breakpoint
CREATE UNIQUE INDEX "viot_point_binding" ON "vibration_iot_points" USING btree ("workspace_id","point_id");--> statement-breakpoint
CREATE INDEX "viot_sequence" ON "vibration_iot_packets" USING btree ("device","session_ref","seq_no");--> statement-breakpoint
CREATE INDEX "viot_inputs" ON "vibration_iot_packets" USING btree ("device","kind","received","id");