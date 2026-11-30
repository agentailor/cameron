CREATE TABLE "channel_notification" (
	"channel" text NOT NULL,
	"key" text NOT NULL,
	"run_id" text,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"provider_id" text,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp(3) NOT NULL,
	"sent_at" timestamp(3)
);
--> statement-breakpoint
ALTER TABLE "channel_setting" ADD COLUMN "notified_through" timestamp(3);--> statement-breakpoint
ALTER TABLE "task_run" ADD COLUMN "status_changed_at" timestamp(3);--> statement-breakpoint
CREATE UNIQUE INDEX "channel_notification_key" ON "channel_notification" USING btree ("channel","key");--> statement-breakpoint
-- Existing runs: the best known time their status last changed.
UPDATE "task_run" SET "status_changed_at" = COALESCE("finished_at", "started_at") WHERE "status_changed_at" IS NULL;--> statement-breakpoint
UPDATE "channel_setting" SET "notified_through" = "enabled_at" WHERE "enabled" AND "notified_through" IS NULL;
