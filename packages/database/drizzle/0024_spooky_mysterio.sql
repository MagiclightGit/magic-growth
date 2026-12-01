ALTER TABLE "outreach_messages" DROP CONSTRAINT "outreach_message_followup_unique";--> statement-breakpoint
ALTER TABLE "outreach_messages" ADD COLUMN "followup_step" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "outreach_messages" ADD CONSTRAINT "outreach_message_followup_step_unique" UNIQUE("parent_id","followup_step");