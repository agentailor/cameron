DROP INDEX "task_run_slot_key";--> statement-breakpoint
ALTER TABLE "channel_message" ADD COLUMN "run_thread_id" text;--> statement-breakpoint
ALTER TABLE "task_run" ADD COLUMN "source_kind" text DEFAULT 'task' NOT NULL;--> statement-breakpoint
ALTER TABLE "task_run" ADD COLUMN "source_ref" text;--> statement-breakpoint
CREATE UNIQUE INDEX "task_run_source_ref_key" ON "task_run" USING btree ("source_kind","task_name","source_ref") WHERE "task_run"."source_ref" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "task_run_slot_key" ON "task_run" USING btree ("task_name","slot") WHERE "task_run"."source_kind" = 'task';