-- A call is recorded once per thread. Rows recorded twice before this keep everything but the later
-- ones' call id, which nothing reads: an upgrade must not stop on them, and no record is deleted.
UPDATE "write_record" w SET "tool_call_id" = ''
FROM (
  SELECT "id", row_number() OVER (PARTITION BY "thread_id", "tool_call_id" ORDER BY "created_at", "id") AS n
  FROM "write_record"
  WHERE "thread_id" IS NOT NULL AND "tool_call_id" <> ''
) d
WHERE d."id" = w."id" AND d.n > 1;--> statement-breakpoint
CREATE UNIQUE INDEX "write_record_thread_call_key" ON "write_record" USING btree ("thread_id","tool_call_id") WHERE "write_record"."thread_id" is not null and "write_record"."tool_call_id" <> '';
