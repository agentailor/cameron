CREATE TABLE "task" (
	"name" text PRIMARY KEY NOT NULL,
	"description" text NOT NULL,
	"schedule" text NOT NULL,
	"timezone" text,
	"tools" text[] DEFAULT '{}'::text[] NOT NULL,
	"brief" text NOT NULL,
	"created_at" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updated_at" timestamp(3) NOT NULL
);
