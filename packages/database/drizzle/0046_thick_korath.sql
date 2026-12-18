CREATE TABLE "studio_remix_uploads" (
	"url" text PRIMARY KEY NOT NULL,
	"product" text NOT NULL,
	"metadata" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "studio_clone_runs" ADD COLUMN "remix_references" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "studio_remix_uploads" ADD CONSTRAINT "studio_remix_uploads_product_products_id_fk" FOREIGN KEY ("product") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;