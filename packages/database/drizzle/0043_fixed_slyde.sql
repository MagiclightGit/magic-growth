CREATE TABLE "studio_social_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product" text NOT NULL,
	"video_id" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"actor" text NOT NULL,
	"platform" text NOT NULL,
	"account" text NOT NULL,
	"name" text NOT NULL,
	"content" jsonb NOT NULL,
	"scheduled_at" timestamp with time zone NOT NULL,
	"next_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"post_id" text,
	"url" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "studio_social_teams" (
	"product" text PRIMARY KEY NOT NULL,
	"team_id" text NOT NULL,
	CONSTRAINT "studio_social_teams_team_id_unique" UNIQUE("team_id")
);
--> statement-breakpoint
ALTER TABLE "studio_social_jobs" ADD CONSTRAINT "studio_social_jobs_product_studio_social_teams_product_fk" FOREIGN KEY ("product") REFERENCES "public"."studio_social_teams"("product") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_social_jobs" ADD CONSTRAINT "studio_social_jobs_video_id_studio_videos_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."studio_videos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_social_jobs" ADD CONSTRAINT "studio_social_jobs_revision_id_studio_video_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."studio_video_revisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_social_jobs" ADD CONSTRAINT "studio_social_jobs_actor_auth_user_id_fk" FOREIGN KEY ("actor") REFERENCES "public"."auth_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_social_teams" ADD CONSTRAINT "studio_social_teams_product_products_id_fk" FOREIGN KEY ("product") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "social_due" ON "studio_social_jobs" USING btree ("status","next_at");--> statement-breakpoint
CREATE INDEX "social_product" ON "studio_social_jobs" USING btree ("product","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "social_once" ON "studio_social_jobs" USING btree ("revision_id","platform","account") WHERE "studio_social_jobs"."status" not in ('failed','cancelled');