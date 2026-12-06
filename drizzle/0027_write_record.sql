-- task_run_write becomes write_record: one record of every write, whatever started it. Hand-written
-- because drizzle-kit would drop and recreate the table: this renames it and keeps every row.
ALTER TABLE "task_run_write" RENAME TO "write_record";--> statement-breakpoint
ALTER TABLE "write_record" RENAME COLUMN "source" TO "allowance";--> statement-breakpoint
ALTER TABLE "write_record" RENAME CONSTRAINT "task_run_write_run_id_task_run_id_fk" TO "write_record_run_id_task_run_id_fk";--> statement-breakpoint
ALTER INDEX "task_run_write_pkey" RENAME TO "write_record_pkey";--> statement-breakpoint
ALTER INDEX "task_run_write_run_id_idx" RENAME TO "write_record_run_id_idx";--> statement-breakpoint
ALTER TABLE "write_record" ADD COLUMN "origin" text;--> statement-breakpoint
ALTER TABLE "write_record" ADD COLUMN "thread_id" text;--> statement-breakpoint
ALTER TABLE "write_record" ADD COLUMN "before" jsonb;--> statement-breakpoint
-- Existing rows: a run's writes keep their run; origin and thread come from that run.
UPDATE "write_record" w SET
  "origin" = CASE WHEN r."source_kind" = 'channel' THEN 'email' ELSE 'task' END,
  "thread_id" = r."thread_id"
FROM "task_run" r WHERE r."id" = w."run_id";--> statement-breakpoint
UPDATE "write_record" SET "origin" = 'task' WHERE "origin" IS NULL;--> statement-breakpoint
ALTER TABLE "write_record" ALTER COLUMN "origin" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "write_record" ALTER COLUMN "run_id" DROP NOT NULL;--> statement-breakpoint
CREATE INDEX "write_record_created_at_idx" ON "write_record" USING btree ("created_at","id");--> statement-breakpoint
CREATE INDEX "write_record_origin_created_at_idx" ON "write_record" USING btree ("origin","created_at","id");
