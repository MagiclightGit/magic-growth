ALTER TABLE "intelligence" ADD COLUMN "first_collected_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "intelligence" ADD COLUMN "approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "intelligence_candidates" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "research_extractions" ADD COLUMN "outcome" text;--> statement-breakpoint
ALTER TABLE "research_extractions" ADD COLUMN "error_category" text;--> statement-breakpoint
ALTER TABLE "research_extractions" ADD COLUMN "last_attempt_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "research_extractions" ADD COLUMN "request_id" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "research_subject" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "target_users" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "primary_markets" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "example_questions" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "competitor_focus_example" text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE INDEX "intelligence_first_collected_idx" ON "intelligence" USING btree ("first_collected_at");--> statement-breakpoint
UPDATE "intelligence" i
SET
  "first_collected_at" = COALESCE(
    (SELECT MIN(c."created_at") FROM "intelligence_candidates" c WHERE c."intelligence_id" = i."id"),
    i."created_at"
  ),
  "approved_at" = COALESCE(
    (SELECT MIN(c."reviewed_at") FROM "intelligence_candidates" c WHERE c."intelligence_id" = i."id" AND c."status" = 'approved'),
    CASE WHEN i."status" = 'verified' THEN i."created_at" ELSE NULL END
  );--> statement-breakpoint
UPDATE "intelligence_candidates"
SET "updated_at" = COALESCE("reviewed_at", "created_at");
