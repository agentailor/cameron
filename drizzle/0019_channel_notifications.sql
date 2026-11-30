CREATE TABLE "channel_notification" (
	"channel" text NOT NULL,
	"key" text NOT NULL,
	"run_id" text,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"provider_id" text,
	"created_at" timestamp(3) NOT NULL,
	"sent_at" timestamp(3)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "channel_notification_key" ON "channel_notification" USING btree ("channel","key");