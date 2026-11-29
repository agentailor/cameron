CREATE TABLE "task_run_write" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"tool_call_id" text NOT NULL,
	"tool" text NOT NULL,
	"source" text NOT NULL,
	"args" jsonb NOT NULL,
	"result" jsonb,
	"targets" jsonb,
	"created_at" timestamp(3) NOT NULL,
	"undone_at" timestamp(3)
);
--> statement-breakpoint
ALTER TABLE "task_run" ADD COLUMN "thread_deleted_at" timestamp(3);--> statement-breakpoint
ALTER TABLE "task_run_write" ADD CONSTRAINT "task_run_write_run_id_task_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."task_run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_run_write_run_id_idx" ON "task_run_write" USING btree ("run_id");