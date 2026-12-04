CREATE TABLE "security_event" (
	"id" text PRIMARY KEY NOT NULL,
	"occurred_at" timestamp(3) NOT NULL,
	"kind" text NOT NULL,
	"session_id" text,
	"ip" text,
	"user_agent" text,
	"detail" jsonb NOT NULL
);
--> statement-breakpoint
CREATE INDEX "security_event_occurred_at_idx" ON "security_event" USING btree ("occurred_at","id");--> statement-breakpoint
-- Hand-written from here (drizzle-kit can't express triggers): the log is insert-only, for every
-- role including the table's owner. docs/SECURITY_LOG.md has the retention steps that lift it.
CREATE OR REPLACE FUNCTION security_event_insert_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'security_event is insert-only: % refused', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END
$$;
--> statement-breakpoint
CREATE TRIGGER security_event_no_update_delete
  BEFORE UPDATE OR DELETE ON "security_event"
  FOR EACH ROW EXECUTE FUNCTION security_event_insert_only();
--> statement-breakpoint
CREATE TRIGGER security_event_no_truncate
  BEFORE TRUNCATE ON "security_event"
  FOR EACH STATEMENT EXECUTE FUNCTION security_event_insert_only();
--> statement-breakpoint
-- Not granted to cameron_analytics: run_sql must not read the log. Checked, not assumed, since a
-- default privilege or a grant to PUBLIC would reach a new table.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cameron_analytics')
     AND has_table_privilege('cameron_analytics', 'public.security_event', 'SELECT') THEN
    RAISE EXCEPTION 'cameron_analytics can read security_event; check default privileges and grants to PUBLIC';
  END IF;
END
$$;
