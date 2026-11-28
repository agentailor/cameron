ALTER TABLE "thread" ADD COLUMN "kind" text DEFAULT 'chat' NOT NULL;--> statement-breakpoint
-- Threads scheduled runs already wrote to become task threads.
UPDATE "thread" SET "kind" = 'task' WHERE "id" IN (SELECT "thread_id" FROM "task_run" WHERE "thread_id" IS NOT NULL);
