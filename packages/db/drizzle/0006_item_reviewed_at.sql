ALTER TABLE "items" ADD COLUMN "reviewed_at" timestamp with time zone;--> statement-breakpoint
-- Records saved before the inbox existed count as already looked at.
UPDATE "items" SET "reviewed_at" = "created_at";