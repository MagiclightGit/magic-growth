CREATE TABLE "workspace_feedback" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text,
	"author_name" text NOT NULL,
	"author_email" text NOT NULL,
	"page" text DEFAULT '' NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_feedback_images" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"feedback_id" uuid NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"data_base64" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "studio_budget_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product" text NOT NULL,
	"job_id" uuid NOT NULL,
	"entry_type" text NOT NULL,
	"amount_cents" integer NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"provider_billing_ref" text,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "studio_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product" text NOT NULL,
	"title" text NOT NULL,
	"region" text DEFAULT 'US' NOT NULL,
	"category" text NOT NULL,
	"summary" text NOT NULL,
	"fact_version" integer DEFAULT 1 NOT NULL,
	"verified" boolean DEFAULT false NOT NULL,
	"sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"intelligence_id" uuid,
	"created_by" text,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "studio_ideas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product" text NOT NULL,
	"title" text NOT NULL,
	"source_type" text DEFAULT 'own_idea' NOT NULL,
	"platform" text DEFAULT '' NOT NULL,
	"reference_url" text,
	"notes" text DEFAULT '' NOT NULL,
	"hook" text DEFAULT '' NOT NULL,
	"structure" text DEFAULT '' NOT NULL,
	"views" integer,
	"growth_rate" text,
	"captured_at" timestamp with time zone,
	"saved" boolean DEFAULT false NOT NULL,
	"promoted_template_id" uuid,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "studio_observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"source" text NOT NULL,
	"metric" text NOT NULL,
	"value" double precision,
	"window_key" text NOT NULL,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "studio_production_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"origin" text NOT NULL,
	"window_key" text NOT NULL,
	"event_id" uuid,
	"idea_id" uuid,
	"fact_version" integer DEFAULT 1 NOT NULL,
	"fact_snapshot" jsonb DEFAULT 'null'::jsonb,
	"rule_version_id" uuid,
	"template_version_id" uuid,
	"angle" text NOT NULL,
	"selection_reason" text DEFAULT '' NOT NULL,
	"edit_request" text,
	"edit_scene" text,
	"target_video_id" uuid,
	"base_revision_id" uuid,
	"provider_task_id" text,
	"production_state" text DEFAULT 'pending_verification' NOT NULL,
	"script" text,
	"segments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"media_url" text,
	"cover_url" text,
	"duration_sec" integer,
	"qc_report" jsonb DEFAULT 'null'::jsonb,
	"estimated_cost_cents" integer DEFAULT 0 NOT NULL,
	"reserved_cost_cents" integer DEFAULT 0 NOT NULL,
	"actual_cost_cents" integer,
	"error" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_production_jobs_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "studio_publications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"video_id" uuid NOT NULL,
	"video_revision_id" uuid NOT NULL,
	"template_version_id" uuid,
	"platform" text NOT NULL,
	"account" text NOT NULL,
	"url" text NOT NULL,
	"canonical_url" text NOT NULL,
	"published_at" timestamp with time zone NOT NULL,
	"window_hours" integer DEFAULT 24 NOT NULL,
	"views" integer NOT NULL,
	"follows" integer,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "studio_rule_previews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product" text NOT NULL,
	"input_hash" text NOT NULL,
	"draft" jsonb NOT NULL,
	"preview_result" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "studio_rule_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product" text NOT NULL,
	"version" integer NOT NULL,
	"weights" jsonb NOT NULL,
	"categories" jsonb NOT NULL,
	"timezone" text DEFAULT 'America/New_York' NOT NULL,
	"daily_hour" integer DEFAULT 9 NOT NULL,
	"daily_minute" integer DEFAULT 0 NOT NULL,
	"daily_top_n" integer DEFAULT 5 NOT NULL,
	"burst_enabled" boolean DEFAULT true NOT NULL,
	"burst_interval_hours" integer DEFAULT 3 NOT NULL,
	"burst_max_per_window" integer DEFAULT 1 NOT NULL,
	"burst_min_delta" double precision DEFAULT 100 NOT NULL,
	"burst_baseline_floor" double precision DEFAULT 50 NOT NULL,
	"auto_ingest_to_library" boolean DEFAULT true NOT NULL,
	"daily_budget_cents" integer DEFAULT 0 NOT NULL,
	"min_template_samples" integer DEFAULT 5 NOT NULL,
	"effective_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "studio_schedule_windows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product" text NOT NULL,
	"kind" text NOT NULL,
	"window_key" text NOT NULL,
	"rule_version_id" uuid,
	"status" text DEFAULT 'completed' NOT NULL,
	"jobs_created" integer DEFAULT 0 NOT NULL,
	"skip_reason" text,
	"executed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "studio_template_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"template_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"hook" text NOT NULL,
	"sequence" text NOT NULL,
	"categories" jsonb NOT NULL,
	"variables" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"duration_sec" integer DEFAULT 45 NOT NULL,
	"source" text DEFAULT '团队自建' NOT NULL,
	"canvas_binding" text DEFAULT '' NOT NULL,
	"canvas_verified" boolean DEFAULT false NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "studio_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product" text NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'candidate' NOT NULL,
	"auto_adopt" boolean DEFAULT false NOT NULL,
	"current_version_id" uuid,
	"revision" integer DEFAULT 0 NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "studio_video_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"video_id" uuid NOT NULL,
	"parent_id" uuid,
	"job_id" uuid,
	"version" integer NOT NULL,
	"media_url" text,
	"cover_url" text,
	"duration_sec" integer,
	"script" text DEFAULT '' NOT NULL,
	"segments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"edit_request" text,
	"edit_scene" text,
	"provider_task_id" text,
	"render_status" text DEFAULT 'ready' NOT NULL,
	"error" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "studio_videos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product" text NOT NULL,
	"job_id" uuid,
	"event_id" uuid,
	"fact_version" integer DEFAULT 1 NOT NULL,
	"rule_version_id" uuid,
	"template_id" uuid,
	"template_version_id" uuid,
	"origin" text NOT NULL,
	"angle" text NOT NULL,
	"title" text NOT NULL,
	"editorial_status" text DEFAULT 'unprocessed' NOT NULL,
	"production_state" text DEFAULT 'ready' NOT NULL,
	"fact_stale" boolean DEFAULT false NOT NULL,
	"selection_reason" text DEFAULT '' NOT NULL,
	"sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"qc_report" jsonb DEFAULT 'null'::jsonb,
	"current_revision_id" uuid,
	"revision" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workspace_feedback" ADD CONSTRAINT "workspace_feedback_user_id_auth_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_feedback_images" ADD CONSTRAINT "workspace_feedback_images_feedback_id_workspace_feedback_id_fk" FOREIGN KEY ("feedback_id") REFERENCES "public"."workspace_feedback"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_budget_ledger" ADD CONSTRAINT "studio_budget_ledger_product_products_id_fk" FOREIGN KEY ("product") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_budget_ledger" ADD CONSTRAINT "studio_budget_ledger_job_id_studio_production_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."studio_production_jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_events" ADD CONSTRAINT "studio_events_product_products_id_fk" FOREIGN KEY ("product") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_events" ADD CONSTRAINT "studio_events_intelligence_id_intelligence_id_fk" FOREIGN KEY ("intelligence_id") REFERENCES "public"."intelligence"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_events" ADD CONSTRAINT "studio_events_created_by_auth_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_ideas" ADD CONSTRAINT "studio_ideas_product_products_id_fk" FOREIGN KEY ("product") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_ideas" ADD CONSTRAINT "studio_ideas_promoted_template_id_studio_templates_id_fk" FOREIGN KEY ("promoted_template_id") REFERENCES "public"."studio_templates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_ideas" ADD CONSTRAINT "studio_ideas_created_by_auth_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_observations" ADD CONSTRAINT "studio_observations_event_id_studio_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."studio_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_production_jobs" ADD CONSTRAINT "studio_production_jobs_product_products_id_fk" FOREIGN KEY ("product") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_production_jobs" ADD CONSTRAINT "studio_production_jobs_event_id_studio_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."studio_events"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_production_jobs" ADD CONSTRAINT "studio_production_jobs_idea_id_studio_ideas_id_fk" FOREIGN KEY ("idea_id") REFERENCES "public"."studio_ideas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_production_jobs" ADD CONSTRAINT "studio_production_jobs_rule_version_id_studio_rule_versions_id_fk" FOREIGN KEY ("rule_version_id") REFERENCES "public"."studio_rule_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_production_jobs" ADD CONSTRAINT "studio_production_jobs_template_version_id_studio_template_versions_id_fk" FOREIGN KEY ("template_version_id") REFERENCES "public"."studio_template_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_production_jobs" ADD CONSTRAINT "studio_production_jobs_created_by_auth_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_publications" ADD CONSTRAINT "studio_publications_video_id_studio_videos_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."studio_videos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_publications" ADD CONSTRAINT "studio_publications_video_revision_id_studio_video_revisions_id_fk" FOREIGN KEY ("video_revision_id") REFERENCES "public"."studio_video_revisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_publications" ADD CONSTRAINT "studio_publications_template_version_id_studio_template_versions_id_fk" FOREIGN KEY ("template_version_id") REFERENCES "public"."studio_template_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_publications" ADD CONSTRAINT "studio_publications_created_by_auth_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_rule_previews" ADD CONSTRAINT "studio_rule_previews_product_products_id_fk" FOREIGN KEY ("product") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_rule_previews" ADD CONSTRAINT "studio_rule_previews_created_by_auth_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_rule_versions" ADD CONSTRAINT "studio_rule_versions_product_products_id_fk" FOREIGN KEY ("product") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_rule_versions" ADD CONSTRAINT "studio_rule_versions_created_by_auth_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_schedule_windows" ADD CONSTRAINT "studio_schedule_windows_product_products_id_fk" FOREIGN KEY ("product") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_schedule_windows" ADD CONSTRAINT "studio_schedule_windows_rule_version_id_studio_rule_versions_id_fk" FOREIGN KEY ("rule_version_id") REFERENCES "public"."studio_rule_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_template_versions" ADD CONSTRAINT "studio_template_versions_template_id_studio_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."studio_templates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_template_versions" ADD CONSTRAINT "studio_template_versions_created_by_auth_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_templates" ADD CONSTRAINT "studio_templates_product_products_id_fk" FOREIGN KEY ("product") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_templates" ADD CONSTRAINT "studio_templates_created_by_auth_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_video_revisions" ADD CONSTRAINT "studio_video_revisions_video_id_studio_videos_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."studio_videos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_video_revisions" ADD CONSTRAINT "studio_video_revisions_job_id_studio_production_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."studio_production_jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_video_revisions" ADD CONSTRAINT "studio_video_revisions_created_by_auth_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_videos" ADD CONSTRAINT "studio_videos_product_products_id_fk" FOREIGN KEY ("product") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_videos" ADD CONSTRAINT "studio_videos_job_id_studio_production_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."studio_production_jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_videos" ADD CONSTRAINT "studio_videos_event_id_studio_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."studio_events"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_videos" ADD CONSTRAINT "studio_videos_rule_version_id_studio_rule_versions_id_fk" FOREIGN KEY ("rule_version_id") REFERENCES "public"."studio_rule_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_videos" ADD CONSTRAINT "studio_videos_template_id_studio_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."studio_templates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_videos" ADD CONSTRAINT "studio_videos_template_version_id_studio_template_versions_id_fk" FOREIGN KEY ("template_version_id") REFERENCES "public"."studio_template_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_feedback_created_idx" ON "workspace_feedback" USING btree ("created_at","id");--> statement-breakpoint
CREATE INDEX "workspace_feedback_images_feedback_idx" ON "workspace_feedback_images" USING btree ("feedback_id");--> statement-breakpoint
CREATE INDEX "studio_budget_product_idx" ON "studio_budget_ledger" USING btree ("product","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "studio_budget_job_type_unique" ON "studio_budget_ledger" USING btree ("job_id","entry_type");--> statement-breakpoint
CREATE INDEX "studio_events_product_idx" ON "studio_events" USING btree ("product");--> statement-breakpoint
CREATE INDEX "studio_events_category_idx" ON "studio_events" USING btree ("category");--> statement-breakpoint
CREATE INDEX "studio_ideas_product_idx" ON "studio_ideas" USING btree ("product");--> statement-breakpoint
CREATE INDEX "studio_ideas_saved_idx" ON "studio_ideas" USING btree ("saved");--> statement-breakpoint
CREATE INDEX "studio_observations_event_idx" ON "studio_observations" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "studio_observations_window_idx" ON "studio_observations" USING btree ("window_key");--> statement-breakpoint
CREATE INDEX "studio_jobs_product_idx" ON "studio_production_jobs" USING btree ("product");--> statement-breakpoint
CREATE INDEX "studio_jobs_state_idx" ON "studio_production_jobs" USING btree ("production_state");--> statement-breakpoint
CREATE INDEX "studio_jobs_window_idx" ON "studio_production_jobs" USING btree ("product","window_key");--> statement-breakpoint
CREATE UNIQUE INDEX "studio_publication_idempotent" ON "studio_publications" USING btree ("video_revision_id","platform","account","canonical_url");--> statement-breakpoint
CREATE INDEX "studio_publications_video_idx" ON "studio_publications" USING btree ("video_id");--> statement-breakpoint
CREATE INDEX "studio_publications_template_ver_idx" ON "studio_publications" USING btree ("template_version_id");--> statement-breakpoint
CREATE INDEX "studio_rule_previews_product_idx" ON "studio_rule_previews" USING btree ("product");--> statement-breakpoint
CREATE UNIQUE INDEX "studio_rule_product_version" ON "studio_rule_versions" USING btree ("product","version");--> statement-breakpoint
CREATE INDEX "studio_rule_product_idx" ON "studio_rule_versions" USING btree ("product");--> statement-breakpoint
CREATE UNIQUE INDEX "studio_schedule_window_once" ON "studio_schedule_windows" USING btree ("product","kind","window_key");--> statement-breakpoint
CREATE UNIQUE INDEX "studio_template_version_unique" ON "studio_template_versions" USING btree ("template_id","version");--> statement-breakpoint
CREATE INDEX "studio_template_versions_template_idx" ON "studio_template_versions" USING btree ("template_id");--> statement-breakpoint
CREATE INDEX "studio_templates_product_idx" ON "studio_templates" USING btree ("product");--> statement-breakpoint
CREATE INDEX "studio_templates_status_idx" ON "studio_templates" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "studio_video_revision_unique" ON "studio_video_revisions" USING btree ("video_id","version");--> statement-breakpoint
CREATE INDEX "studio_video_revisions_video_idx" ON "studio_video_revisions" USING btree ("video_id");--> statement-breakpoint
CREATE INDEX "studio_videos_product_idx" ON "studio_videos" USING btree ("product");--> statement-breakpoint
CREATE INDEX "studio_videos_editorial_idx" ON "studio_videos" USING btree ("editorial_status");--> statement-breakpoint
CREATE INDEX "studio_videos_event_idx" ON "studio_videos" USING btree ("event_id");