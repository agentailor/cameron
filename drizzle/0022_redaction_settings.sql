ALTER TABLE "channel_setting" ADD COLUMN "redact_links" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "channel_setting" ADD COLUMN "redact_emails" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "mcp_server" ADD COLUMN "redact_links" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "mcp_server" ADD COLUMN "redact_emails" boolean DEFAULT false NOT NULL;