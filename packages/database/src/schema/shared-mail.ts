import {
  bigserial,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  index,
} from 'drizzle-orm/pg-core';

export const mailJobs = pgTable(
  'shared_mail_jobs',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenant: text().notNull(),
    requestKey: text('request_key').notNull(),
    mailbox: text().notNull(),
    recipient: text().notNull(),
    subject: text().notNull(),
    body: text().notNull(),
    status: text({
      enum: ['queued', 'sending', 'sent', 'cancelled', 'uncertain', 'failed'],
    })
      .notNull()
      .default('queued'),
    reason: text(),
    reference: text(),
    created: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updated: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique().on(table.tenant, table.requestKey),
    index('shared_mail_queue').on(table.mailbox, table.status, table.created),
  ],
);

export const mailEvents = pgTable('shared_mail_events', {
  eventId: bigserial('event_id', { mode: 'number' }).primaryKey(),
  messageId: uuid('message_id')
    .notNull()
    .references(() => mailJobs.id),
  type: text().notNull(),
  replyId: uuid('reply_id').defaultRandom().notNull(),
  externalId: text('external_id').unique(),
  text: text(),
  occurredAt: timestamp('occurred_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});
