CREATE TYPE "public"."topic_kind" AS ENUM('topic', 'person', 'project');--> statement-breakpoint
CREATE TABLE "topic_facts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"topic_id" uuid NOT NULL,
	"statement" text NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"thought_id" uuid,
	"item_id" uuid,
	"superseded_at" timestamp with time zone,
	"superseded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "topic_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"topic_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"title" text NOT NULL,
	"summary" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "topics" ADD COLUMN "kind" "topic_kind" DEFAULT 'topic' NOT NULL;--> statement-breakpoint
ALTER TABLE "topics" ADD COLUMN "person_id" uuid;--> statement-breakpoint
ALTER TABLE "topic_facts" ADD CONSTRAINT "topic_facts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_facts" ADD CONSTRAINT "topic_facts_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_facts" ADD CONSTRAINT "topic_facts_thought_id_thoughts_id_fk" FOREIGN KEY ("thought_id") REFERENCES "public"."thoughts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_facts" ADD CONSTRAINT "topic_facts_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_facts" ADD CONSTRAINT "topic_facts_superseded_by_topic_facts_id_fk" FOREIGN KEY ("superseded_by") REFERENCES "public"."topic_facts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_revisions" ADD CONSTRAINT "topic_revisions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_revisions" ADD CONSTRAINT "topic_revisions_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "topic_facts_topic_idx" ON "topic_facts" USING btree ("topic_id","superseded_at","observed_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "topic_facts_user_idx" ON "topic_facts" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "topic_revisions_topic_rev_uq" ON "topic_revisions" USING btree ("topic_id","revision");--> statement-breakpoint
ALTER TABLE "topics" ADD CONSTRAINT "topics_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "topics_user_person_uq" ON "topics" USING btree ("user_id","person_id") WHERE "topics"."person_id" is not null;