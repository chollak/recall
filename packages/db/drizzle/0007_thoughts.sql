CREATE TYPE "public"."thought_relation" AS ENUM('develops', 'contradicts', 'example', 'similar');--> statement-breakpoint
CREATE TYPE "public"."thought_status" AS ENUM('proposed', 'kept', 'dismissed');--> statement-breakpoint
CREATE TABLE "briefs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"day" text NOT NULL,
	"text" text,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "thought_links" (
	"from_thought_id" uuid NOT NULL,
	"to_thought_id" uuid NOT NULL,
	"relation" "thought_relation" NOT NULL,
	"score" real NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "thought_links_from_thought_id_to_thought_id_pk" PRIMARY KEY("from_thought_id","to_thought_id")
);
--> statement-breakpoint
CREATE TABLE "thoughts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"quote" text,
	"status" "thought_status" DEFAULT 'proposed' NOT NULL,
	"user_take" text,
	"telegram_message_id" bigint,
	"take_item_id" uuid,
	"embedding" vector(1536),
	"decided_at" timestamp with time zone,
	"last_shown_at" timestamp with time zone,
	"show_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "thoughts_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "brief_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "brief_hour" smallint DEFAULT 9 NOT NULL;--> statement-breakpoint
ALTER TABLE "briefs" ADD CONSTRAINT "briefs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "thought_links" ADD CONSTRAINT "thought_links_from_thought_id_thoughts_id_fk" FOREIGN KEY ("from_thought_id") REFERENCES "public"."thoughts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "thought_links" ADD CONSTRAINT "thought_links_to_thought_id_thoughts_id_fk" FOREIGN KEY ("to_thought_id") REFERENCES "public"."thoughts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "thoughts" ADD CONSTRAINT "thoughts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "thoughts" ADD CONSTRAINT "thoughts_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "thoughts" ADD CONSTRAINT "thoughts_take_item_id_items_id_fk" FOREIGN KEY ("take_item_id") REFERENCES "public"."items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "briefs_user_day_uq" ON "briefs" USING btree ("user_id","day");--> statement-breakpoint
CREATE INDEX "thoughts_user_status_created_idx" ON "thoughts" USING btree ("user_id","status","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "thoughts_item_idx" ON "thoughts" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "thoughts_embedding_hnsw" ON "thoughts" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "thoughts_user_tg_message_uq" ON "thoughts" USING btree ("user_id","telegram_message_id");