ALTER TABLE "channel_setting" ADD COLUMN "owner_addresses" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
-- Hand-edited: keep the one address an owner already saved, as the first (and only) one.
UPDATE "channel_setting" SET "owner_addresses" = ARRAY["owner_address"] WHERE "owner_address" IS NOT NULL AND "owner_address" <> '';--> statement-breakpoint
ALTER TABLE "channel_setting" DROP COLUMN "owner_address";
