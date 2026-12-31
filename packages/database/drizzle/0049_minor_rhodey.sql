CREATE TABLE "studio_social_pool" (
	"team_id" text PRIMARY KEY NOT NULL,
	"product" text NOT NULL,
	"imported" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "studio_social_slots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product" text NOT NULL,
	"platform" text,
	"team_id" text,
	"identity" text,
	"expires" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_social_slots_identity_unique" UNIQUE("identity")
);
--> statement-breakpoint
ALTER TABLE "studio_social_jobs" ADD COLUMN "team_id" text;--> statement-breakpoint
ALTER TABLE "studio_social_pool" ADD CONSTRAINT "studio_social_pool_product_studio_social_teams_product_fk" FOREIGN KEY ("product") REFERENCES "public"."studio_social_teams"("product") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_social_slots" ADD CONSTRAINT "studio_social_slots_product_products_id_fk" FOREIGN KEY ("product") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_social_slots" ADD CONSTRAINT "studio_social_slots_team_id_studio_social_pool_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."studio_social_pool"("team_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "social_slot_destination" ON "studio_social_slots" USING btree ("team_id","platform");--> statement-breakpoint
ALTER TABLE "studio_social_jobs" ADD CONSTRAINT "studio_social_jobs_team_id_studio_social_pool_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."studio_social_pool"("team_id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
INSERT INTO studio_social_pool (team_id, product, imported) SELECT team_id, product, false FROM studio_social_teams;
--> statement-breakpoint
INSERT INTO studio_social_slots (team_id, product, platform)
SELECT team_id, product, platform FROM studio_social_teams CROSS JOIN unnest(ARRAY['INSTAGRAM','FACEBOOK','TIKTOK','YOUTUBE']) AS platforms(platform);
