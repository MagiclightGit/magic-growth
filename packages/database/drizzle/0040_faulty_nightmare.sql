ALTER TABLE "outreach_messages" DROP CONSTRAINT "outreach_message_followup_step_unique";--> statement-breakpoint
ALTER TABLE "outreach_messages" ADD COLUMN "reply_to_reply_id" uuid;--> statement-breakpoint
ALTER TABLE "outreach_replies" ADD COLUMN "message_id" text;--> statement-breakpoint
ALTER TABLE "outreach_messages" ADD CONSTRAINT "outreach_messages_reply_to_reply_id_outreach_replies_id_fk" FOREIGN KEY ("reply_to_reply_id") REFERENCES "public"."outreach_replies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "outreach_message_followup_step_unique" ON "outreach_messages" USING btree ("parent_id","followup_step") WHERE "outreach_messages"."parent_id" is not null and "outreach_messages"."reply_to_reply_id" is null;--> statement-breakpoint
CREATE INDEX "outreach_message_reply_to_idx" ON "outreach_messages" USING btree ("reply_to_reply_id") WHERE "outreach_messages"."reply_to_reply_id" is not null;