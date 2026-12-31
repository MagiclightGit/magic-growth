CREATE TABLE "outreach_personal_templates" (
	"product" text NOT NULL,
	"actor_id" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "outreach_personal_templates_product_actor_id_pk" PRIMARY KEY("product","actor_id")
);
--> statement-breakpoint
ALTER TABLE "outreach_personal_templates" ADD CONSTRAINT "outreach_personal_templates_product_products_id_fk" FOREIGN KEY ("product") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outreach_personal_templates" ADD CONSTRAINT "outreach_personal_templates_actor_id_auth_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."auth_user"("id") ON DELETE cascade ON UPDATE no action;