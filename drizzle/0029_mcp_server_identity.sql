CREATE TABLE "mcp_server_identity" (
	"server_id" text PRIMARY KEY NOT NULL,
	"title" text,
	"description" text,
	"website_url" text,
	"version" text,
	"info_hash" text NOT NULL,
	"icon_type" text,
	"icon_data" text,
	"icon_source" text,
	"icon_checked_at" timestamp(3) NOT NULL,
	"updated_at" timestamp(3) NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mcp_server_identity" ADD CONSTRAINT "mcp_server_identity_server_id_mcp_server_id_fk" FOREIGN KEY ("server_id") REFERENCES "public"."mcp_server"("id") ON DELETE cascade ON UPDATE no action;