DROP INDEX "feed_source_url_product";--> statement-breakpoint
ALTER TABLE "feed_sources" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "feed_source_url_product" ON "feed_sources" USING btree ("product","canonical_url") WHERE "feed_sources"."archived_at" is null;