ALTER TABLE "items" ADD COLUMN "telegram_file_id" text;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "media_duration_sec" integer;--> statement-breakpoint
CREATE UNIQUE INDEX "items_user_tg_message_uq" ON "items" USING btree ("user_id","telegram_message_id");