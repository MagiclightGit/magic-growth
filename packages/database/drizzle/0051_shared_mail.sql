CREATE TABLE IF NOT EXISTS "shared_mail_events" (
	"event_id" bigserial PRIMARY KEY NOT NULL,
	"message_id" uuid NOT NULL,
	"type" text NOT NULL,
	"reply_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"external_id" text,
	"text" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shared_mail_events_external_id_unique" UNIQUE("external_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "shared_mail_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant" text NOT NULL,
	"request_key" text NOT NULL,
	"mailbox" text NOT NULL,
	"recipient" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"reason" text,
	"reference" text,
	"created" timestamp with time zone DEFAULT now() NOT NULL,
	"updated" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shared_mail_jobs_tenant_request_key_unique" UNIQUE("tenant","request_key")
);
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'public.shared_mail_events'::regclass AND conname = 'shared_mail_events_message_id_shared_mail_jobs_id_fk') THEN
    ALTER TABLE "shared_mail_events" ADD CONSTRAINT "shared_mail_events_message_id_shared_mail_jobs_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."shared_mail_jobs"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "shared_mail_queue" ON "shared_mail_jobs" USING btree ("mailbox","status","created");
