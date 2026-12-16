CREATE TABLE "studio_tiktok_imports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product" text NOT NULL,
	"created_by" text NOT NULL,
	"link" text NOT NULL,
	"start_sec" integer NOT NULL,
	"seconds" integer NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"clip" jsonb,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "studio_tiktok_imports" ADD CONSTRAINT "studio_tiktok_imports_product_products_id_fk" FOREIGN KEY ("product") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "studio_tiktok_clip" ON "studio_tiktok_imports" USING btree ("product","link","start_sec","seconds");--> statement-breakpoint
CREATE INDEX "studio_tiktok_pending" ON "studio_tiktok_imports" USING btree ("status","updated_at");