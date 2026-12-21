CREATE TABLE "outreach_mail_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"message_id" uuid NOT NULL,
	"reply_id" uuid,
	"filename" text NOT NULL,
	"size" integer NOT NULL,
	"content" text,
	"image_type" text
);
--> statement-breakpoint
ALTER TABLE "outreach_mail_files" ADD CONSTRAINT "outreach_mail_files_message_id_outreach_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."outreach_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outreach_mail_files" ADD CONSTRAINT "outreach_mail_files_reply_id_outreach_replies_id_fk" FOREIGN KEY ("reply_id") REFERENCES "public"."outreach_replies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mail_file_message_idx" ON "outreach_mail_files" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "mail_file_reply_idx" ON "outreach_mail_files" USING btree ("reply_id");