CREATE TABLE "contact_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"provider" text DEFAULT 'icloud' NOT NULL,
	"username" text NOT NULL,
	"secret" text NOT NULL,
	"last_sync_at" timestamp with time zone,
	"sync_requested_at" timestamp with time zone,
	"last_error" text,
	"contact_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contact_accounts_user_id_unique" UNIQUE("user_id")
);
--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "source" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "external_id" text;--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "birthday" text;--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "relation_to_me" text;--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "org" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "self_person_id" uuid;--> statement-breakpoint
ALTER TABLE "contact_accounts" ADD CONSTRAINT "contact_accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "people_user_external_uq" ON "people" USING btree ("user_id","external_id");