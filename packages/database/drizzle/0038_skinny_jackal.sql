ALTER TABLE "collection_runs" ADD COLUMN "trends" jsonb;--> statement-breakpoint
ALTER TABLE "feed_sources" ADD COLUMN "trends_keyword" text;