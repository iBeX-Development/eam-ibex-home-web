CREATE TABLE "vibration_standard_reviews" (
	"id" text PRIMARY KEY NOT NULL,
	"author" text NOT NULL,
	"reviewer" text NOT NULL,
	"packet" text NOT NULL,
	"status" text NOT NULL,
	"note" text NOT NULL,
	"created_at" text NOT NULL,
	"decided_at" text
);
--> statement-breakpoint
CREATE INDEX "vstd_inbox" ON "vibration_standard_reviews" USING btree ("reviewer","status","created_at");--> statement-breakpoint
CREATE INDEX "vstd_author" ON "vibration_standard_reviews" USING btree ("author","status","created_at");