ALTER TABLE "outreach_creators" ADD COLUMN "creator_type" text;--> statement-breakpoint
ALTER TABLE "outreach_creators" ADD COLUMN "country" text;--> statement-breakpoint
CREATE INDEX "outreach_creator_profile_idx" ON "outreach_creators" USING btree ("product","country","creator_type");