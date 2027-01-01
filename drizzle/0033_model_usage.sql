CREATE TABLE "model_usage" (
	"id" text PRIMARY KEY NOT NULL,
	"origin" text NOT NULL,
	"run_id" text,
	"thread_id" text,
	"message_id" text,
	"purpose" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"input_tokens" integer,
	"cache_read_tokens" integer,
	"cache_write_tokens" integer,
	"output_tokens" integer,
	"cost" numeric(16, 10),
	"created_at" timestamp(3) NOT NULL
);
--> statement-breakpoint
CREATE INDEX "model_usage_thread_id_idx" ON "model_usage" USING btree ("thread_id","created_at");--> statement-breakpoint
CREATE INDEX "model_usage_run_id_idx" ON "model_usage" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "model_usage_created_at_idx" ON "model_usage" USING btree ("created_at");--> statement-breakpoint
-- Hand-written: not granted to cameron_analytics, so run_sql can't read it. Checked, since a
-- default privilege or a grant to PUBLIC would reach a new table.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cameron_analytics')
     AND has_table_privilege('cameron_analytics', 'public.model_usage', 'SELECT') THEN
    RAISE EXCEPTION 'cameron_analytics can read model_usage; check default privileges and grants to PUBLIC';
  END IF;
END
$$;
