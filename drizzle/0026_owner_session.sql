CREATE TABLE "owner_session" (
	"id" text PRIMARY KEY NOT NULL,
	"token_hash" text NOT NULL,
	"owner_email" text NOT NULL,
	"created_at" timestamp(3) NOT NULL,
	"last_seen_at" timestamp(3) NOT NULL,
	"expires_at" timestamp(3) NOT NULL,
	"revoked_at" timestamp(3),
	"ip" text,
	"user_agent" text
);
--> statement-breakpoint
CREATE UNIQUE INDEX "owner_session_token_hash_key" ON "owner_session" USING btree ("token_hash");--> statement-breakpoint
-- Hand-written: not granted to cameron_analytics, so run_sql can't read session rows. Checked,
-- since a default privilege or a grant to PUBLIC would reach a new table.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cameron_analytics')
     AND has_table_privilege('cameron_analytics', 'public.owner_session', 'SELECT') THEN
    RAISE EXCEPTION 'cameron_analytics can read owner_session; check default privileges and grants to PUBLIC';
  END IF;
END
$$;
