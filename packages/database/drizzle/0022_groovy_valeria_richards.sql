CREATE TABLE "outreach_discovery_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product" text NOT NULL,
	"actor_id" text NOT NULL,
	"settings" jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "outreach_discovery_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product" text NOT NULL,
	"rule_id" uuid NOT NULL,
	"actor_id" text NOT NULL,
	"window" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"result" jsonb,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "outreach_discovery_rule_window_unique" UNIQUE("rule_id","window")
);
--> statement-breakpoint
ALTER TABLE "outreach_discovery_rules" ADD CONSTRAINT "outreach_discovery_rules_product_products_id_fk" FOREIGN KEY ("product") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outreach_discovery_runs" ADD CONSTRAINT "outreach_discovery_runs_product_products_id_fk" FOREIGN KEY ("product") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outreach_discovery_runs" ADD CONSTRAINT "outreach_discovery_runs_rule_id_outreach_discovery_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."outreach_discovery_rules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "outreach_discovery_rule_product_idx" ON "outreach_discovery_rules" USING btree ("product","updated_at");--> statement-breakpoint
CREATE INDEX "outreach_discovery_run_product_idx" ON "outreach_discovery_runs" USING btree ("product","created_at");--> statement-breakpoint
CREATE INDEX "outreach_discovery_run_queue_idx" ON "outreach_discovery_runs" USING btree ("status","created_at");