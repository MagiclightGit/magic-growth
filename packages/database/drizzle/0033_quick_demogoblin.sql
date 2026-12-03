ALTER TABLE "outreach_mailboxes" ADD COLUMN "provider" text DEFAULT 'resend' NOT NULL;--> statement-breakpoint
ALTER TABLE "outreach_mailboxes" ADD COLUMN "display_name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "outreach_mailboxes" ADD COLUMN "daily_limit" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "outreach_mailboxes" ADD COLUMN "enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "outreach_mailboxes" ADD COLUMN "credentials_encrypted" text;--> statement-breakpoint
ALTER TABLE "outreach_mailboxes" ADD COLUMN "replaced_by" text;--> statement-breakpoint
ALTER TABLE "outreach_mailboxes" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "outreach_mailboxes" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;