CREATE TABLE "studio_clone_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product" text NOT NULL,
	"remote_task_id" text NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"source_video_url" text NOT NULL,
	"trim_start_sec" double precision DEFAULT 0 NOT NULL,
	"trim_end_sec" double precision DEFAULT 15 NOT NULL,
	"duration_sec" double precision,
	"language" text DEFAULT 'en' NOT NULL,
	"product_name" text DEFAULT '' NOT NULL,
	"selling_points" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"requirements" text DEFAULT '' NOT NULL,
	"product_images" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"run_status" text DEFAULT 'parsing' NOT NULL,
	"stage" text,
	"analysis_result" jsonb DEFAULT 'null'::jsonb,
	"error_message" text DEFAULT '' NOT NULL,
	"generation_status" text DEFAULT 'idle' NOT NULL,
	"generation_task_id" text,
	"generation_model" text DEFAULT '' NOT NULL,
	"generation_ratio" text DEFAULT '9:16' NOT NULL,
	"generation_resolution" text DEFAULT '720' NOT NULL,
	"generation_duration_sec" integer,
	"output_video_url" text,
	"generation_error_message" text DEFAULT '' NOT NULL,
	"qc_report" jsonb DEFAULT 'null'::jsonb,
	"video_id" uuid,
	"promoted_template_id" uuid,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_clone_runs_remote_task_id_unique" UNIQUE("remote_task_id")
);
--> statement-breakpoint
CREATE TABLE "studio_magiclight_connections" (
	"id" text PRIMARY KEY NOT NULL,
	"base_url" text NOT NULL,
	"region" text DEFAULT 'en' NOT NULL,
	"cdn_host" text DEFAULT 'https://cdn2-static.magiclight.ai' NOT NULL,
	"credentials_encrypted" text NOT NULL,
	"account_user_id" text,
	"account_name" text,
	"account_email" text,
	"is_vip" boolean DEFAULT false NOT NULL,
	"credit_balance" integer,
	"status" text DEFAULT 'unconfigured' NOT NULL,
	"error" text,
	"checked_at" timestamp with time zone,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "studio_clone_runs" ADD CONSTRAINT "studio_clone_runs_product_products_id_fk" FOREIGN KEY ("product") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_clone_runs" ADD CONSTRAINT "studio_clone_runs_video_id_studio_videos_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."studio_videos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_clone_runs" ADD CONSTRAINT "studio_clone_runs_promoted_template_id_studio_templates_id_fk" FOREIGN KEY ("promoted_template_id") REFERENCES "public"."studio_templates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_clone_runs" ADD CONSTRAINT "studio_clone_runs_created_by_auth_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_magiclight_connections" ADD CONSTRAINT "studio_magiclight_connections_updated_by_auth_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."auth_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "studio_clone_runs_product_idx" ON "studio_clone_runs" USING btree ("product","created_at");--> statement-breakpoint
CREATE INDEX "studio_clone_runs_status_idx" ON "studio_clone_runs" USING btree ("run_status","generation_status");