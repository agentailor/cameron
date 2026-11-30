CREATE TABLE "channel_message" (
	"channel" text NOT NULL,
	"message_id" text NOT NULL,
	"thread_id" text NOT NULL,
	"verdict" text NOT NULL,
	"received_at" timestamp(3) NOT NULL,
	"claimed_at" timestamp(3) NOT NULL,
	"status" text NOT NULL,
	"error" text,
	"settled_at" timestamp(3)
);
--> statement-breakpoint
CREATE TABLE "channel_setting" (
	"channel" text PRIMARY KEY NOT NULL,
	"enabled" boolean NOT NULL,
	"enabled_at" timestamp(3),
	"owner_address" text,
	"channel_address" text,
	"notify_needs_you" boolean DEFAULT true NOT NULL,
	"notify_failed" boolean DEFAULT true NOT NULL,
	"include_figures" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp(3) NOT NULL
);
--> statement-breakpoint
ALTER TABLE "task_setting" ADD COLUMN "email_summary" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "channel_message_key" ON "channel_message" USING btree ("channel","message_id");--> statement-breakpoint
CREATE INDEX "channel_message_status_idx" ON "channel_message" USING btree ("channel","status");