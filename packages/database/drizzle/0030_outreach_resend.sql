ALTER TABLE "outreach_mailboxes" ADD COLUMN "received_through" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "outreach_messages" ADD COLUMN "provider" text DEFAULT 'gmail' NOT NULL;--> statement-breakpoint
ALTER TABLE "outreach_messages" ADD COLUMN "resend_id" text;--> statement-breakpoint
ALTER TABLE "outreach_messages" ADD CONSTRAINT "outreach_resend_message_unique" UNIQUE("resend_id");--> statement-breakpoint
UPDATE "outreach_messages"
SET "status" = 'stopped', "retry_approved" = false, "error" = 'Gmail 渠道已下线，原邮件保留供查阅'
WHERE "provider" = 'gmail' AND "status" IN ('queued', 'failed');--> statement-breakpoint
UPDATE "outreach_messages"
SET "status" = 'uncertain', "retry_approved" = false, "error" = 'Gmail 渠道已下线，请在原邮箱核对发送结果'
WHERE "provider" = 'gmail' AND "status" IN ('sending', 'uncertain');
