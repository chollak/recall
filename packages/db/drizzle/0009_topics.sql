CREATE TABLE "topic_links" (
	"from_topic_id" uuid NOT NULL,
	"to_topic_id" uuid NOT NULL,
	CONSTRAINT "topic_links_from_topic_id_to_topic_id_pk" PRIMARY KEY("from_topic_id","to_topic_id")
);
--> statement-breakpoint
CREATE TABLE "topic_sources" (
	"topic_id" uuid NOT NULL,
	"thought_id" uuid NOT NULL,
	"ref" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "topic_sources_topic_id_thought_id_pk" PRIMARY KEY("topic_id","thought_id")
);
--> statement-breakpoint
CREATE TABLE "topics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"parent_id" uuid,
	"title" text NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"embedding" vector(1536),
	"revision" integer DEFAULT 0 NOT NULL,
	"written_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "topics_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "topic_links" ADD CONSTRAINT "topic_links_from_topic_id_topics_id_fk" FOREIGN KEY ("from_topic_id") REFERENCES "public"."topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_links" ADD CONSTRAINT "topic_links_to_topic_id_topics_id_fk" FOREIGN KEY ("to_topic_id") REFERENCES "public"."topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_sources" ADD CONSTRAINT "topic_sources_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_sources" ADD CONSTRAINT "topic_sources_thought_id_thoughts_id_fk" FOREIGN KEY ("thought_id") REFERENCES "public"."thoughts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topics" ADD CONSTRAINT "topics_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topics" ADD CONSTRAINT "topics_parent_id_topics_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."topics"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "topic_links_to_idx" ON "topic_links" USING btree ("to_topic_id");--> statement-breakpoint
CREATE UNIQUE INDEX "topic_sources_topic_ref_uq" ON "topic_sources" USING btree ("topic_id","ref");--> statement-breakpoint
CREATE INDEX "topic_sources_thought_idx" ON "topic_sources" USING btree ("thought_id");--> statement-breakpoint
CREATE UNIQUE INDEX "topics_user_title_uq" ON "topics" USING btree ("user_id",lower("title"));--> statement-breakpoint
CREATE INDEX "topics_user_parent_idx" ON "topics" USING btree ("user_id","parent_id");--> statement-breakpoint
CREATE INDEX "topics_embedding_hnsw" ON "topics" USING hnsw ("embedding" vector_cosine_ops);