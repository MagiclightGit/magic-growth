import { sql } from 'drizzle-orm';
import {
  boolean,
  integer,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import type {
  CreatorEngagement,
  ContactVerification,
  DiscoveryRuleInput,
  DiscoveryRun,
  CsvRow,
  OutreachMailbox,
  OutreachProvider,
  OutreachReplyOriginal,
  AttachmentSync,
  OutreachFollowupPlan,
  OutreachStatus,
  ReplyCategory,
  RiskResolution,
  YouTubeSource,
} from '@guangmo/contracts';
import { products } from './products.js';
import { user } from './auth.js';

export const personalTemplates = pgTable(
  'outreach_personal_templates',
  {
    product: text('product')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    actorId: text('actor_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    subject: text('subject').notNull(),
    body: text('body').notNull(),
    revision: integer('revision').notNull().default(1),
  },
  (table) => [primaryKey({ columns: [table.product, table.actorId] })],
);

const time = (name: string) => timestamp(name, { withTimezone: true });

export const discoveryRules = pgTable(
  'outreach_discovery_rules',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    product: text('product')
      .notNull()
      .references(() => products.id),
    actorId: text('actor_id').notNull(),
    settings: jsonb('settings').$type<DiscoveryRuleInput>().notNull(),
    revision: integer('revision').notNull().default(1),
    updatedAt: time('updated_at').notNull().defaultNow(),
  },
  (table) => [
    index('outreach_discovery_rule_product_idx').on(
      table.product,
      table.updatedAt,
    ),
  ],
);

export const discoveryRuns = pgTable(
  'outreach_discovery_runs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    product: text('product')
      .notNull()
      .references(() => products.id),
    ruleId: uuid('rule_id')
      .notNull()
      .references(() => discoveryRules.id),
    actorId: text('actor_id').notNull(),
    window: text('window').notNull(),
    snapshot: jsonb('snapshot').$type<DiscoveryRun['snapshot']>().notNull(),
    status: text('status')
      .$type<DiscoveryRun['status']>()
      .notNull()
      .default('queued'),
    result: jsonb('result').$type<NonNullable<DiscoveryRun['result']>>(),
    error: text('error'),
    createdAt: time('created_at').notNull().defaultNow(),
    finishedAt: time('finished_at'),
  },
  (table) => [
    unique('outreach_discovery_rule_window_unique').on(
      table.ruleId,
      table.window,
    ),
    index('outreach_discovery_run_product_idx').on(
      table.product,
      table.createdAt,
    ),
    index('outreach_discovery_run_queue_idx').on(table.status, table.createdAt),
  ],
);
export const discoveryBudget = pgTable('outreach_youtube_discovery_budget', {
  quotaDay: text('quota_day').primaryKey(),
  searches: integer('searches').notNull().default(0),
  units: integer('units').notNull().default(0),
});
export const batches = pgTable(
  'outreach_batches',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    product: text('product')
      .notNull()
      .references(() => products.id),
    filename: text('filename').notNull(),
    actorId: text('actor_id').notNull(),
    rows: jsonb('rows').$type<CsvRow[]>().notNull(),
    createdAt: time('created_at').notNull().defaultNow(),
  },
  (t) => [index('outreach_batch_product_idx').on(t.product, t.createdAt)],
);

export const creators = pgTable(
  'outreach_creators',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    product: text('product')
      .notNull()
      .references(() => products.id),
    link: text('link').notNull(),
    normalizedLink: text('normalized_link').notNull(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    creatorType: text('creator_type'),
    country: text('country'),
    actorId: text('actor_id').notNull(),
    batchId: uuid('batch_id').references(() => batches.id),
    youtubeSource: jsonb('youtube_source').$type<YouTubeSource>(),
    engagement: jsonb('engagement').$type<CreatorEngagement>(),
    deletedAt: time('deleted_at'),
    contactVerification: jsonb(
      'contact_verification',
    ).$type<ContactVerification>(),
    createdAt: time('created_at').notNull().defaultNow(),
  },
  (t) => [
    unique('outreach_creator_link_unique').on(t.product, t.normalizedLink),
    index('outreach_creator_product_idx').on(t.product, t.createdAt),
    index('outreach_creator_profile_idx').on(
      t.product,
      t.country,
      t.creatorType,
    ),
  ],
);

export const mailboxes = pgTable('outreach_mailboxes', {
  address: text('address').primaryKey(),
  provider: text('provider')
    .$type<OutreachProvider>()
    .notNull()
    .default('resend'),
  displayName: text('display_name').notNull().default(''),
  dailyLimit: integer('daily_limit').notNull().default(30),
  enabled: boolean('enabled').notNull().default(true),
  credentialsEncrypted: text('credentials_encrypted'),
  replacedBy: text('replaced_by'),
  status: text('status')
    .$type<OutreachMailbox['status']>()
    .notNull()
    .default('pending'),
  paused: boolean('paused').notNull().default(false),
  error: text('error'),
  checkedAt: time('checked_at'),
  receivedThrough: time('received_through'),
  createdAt: time('created_at').notNull().defaultNow(),
  updatedAt: time('updated_at').notNull().defaultNow(),
});

export const messages = pgTable(
  'outreach_messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    product: text('product')
      .notNull()
      .references(() => products.id),
    creatorId: uuid('creator_id')
      .notNull()
      .references(() => creators.id),
    actorId: text('actor_id').notNull(),
    key: uuid('request_key'),
    parentId: uuid('parent_id').references((): AnyPgColumn => messages.id),
    replyToReplyId: uuid('reply_to_reply_id').references(
      (): AnyPgColumn => replies.id,
    ),
    followupStep: integer('followup_step').$type<1 | 2>().notNull().default(1),
    followupPlan: jsonb('followup_plan').$type<OutreachFollowupPlan>(),
    followupsStoppedAt: time('followups_stopped_at'),
    creatorOutreach: boolean('creator_outreach').notNull().default(false),
    mailbox: text('mailbox').notNull(),
    autoMailbox: boolean('auto_mailbox').notNull().default(false),
    provider: text('provider')
      .$type<OutreachProvider>()
      .notNull()
      .default('gmail'),
    recipient: text('recipient').notNull(),
    subject: text('subject').notNull(),
    body: text('body').notNull(),
    htmlBody: text('html_body'),
    templateId: text('template_id'),
    status: text('status').$type<OutreachStatus>().notNull().default('queued'),
    error: text('error'),
    sendAt: time('send_at').notNull().defaultNow(),
    attemptedAt: time('attempted_at'),
    checkedAt: time('checked_at'),
    retryApproved: boolean('retry_approved').notNull().default(false),
    gmailId: text('gmail_id'),
    resendId: text('resend_id'),
    threadId: text('thread_id'),
    messageId: text('message_id'),
    sentAt: time('sent_at'),
    syncedAt: time('synced_at'),
    createdAt: time('created_at').notNull().defaultNow(),
  },
  (t) => [
    unique('outreach_message_request_unique').on(t.product, t.actorId, t.key),
    uniqueIndex('outreach_message_followup_step_unique')
      .on(t.parentId, t.followupStep)
      .where(sql`${t.parentId} is not null and ${t.replyToReplyId} is null`),
    unique('outreach_gmail_message_unique').on(t.mailbox, t.gmailId),
    unique('outreach_resend_message_unique').on(t.resendId),
    index('outreach_message_creator_idx').on(
      t.product,
      t.creatorId,
      t.createdAt,
    ),
    index('outreach_message_reply_to_idx')
      .on(t.replyToReplyId)
      .where(sql`${t.replyToReplyId} is not null`),
    index('outreach_message_queue_idx').on(t.mailbox, t.status, t.sendAt),
    index('outreach_message_thread_sync_idx')
      .on(t.mailbox, t.syncedAt)
      .where(sql`${t.parentId} is null and ${t.threadId} is not null`),
    index('outreach_message_recipient_idx').on(t.mailbox, t.recipient),
  ],
);

export const replies = pgTable(
  'outreach_replies',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    rootId: uuid('root_id')
      .notNull()
      .references(() => messages.id),
    externalId: text('gmail_id').notNull(),
    messageId: text('message_id'),
    sender: text('sender').notNull(),
    body: text('body').notNull(),
    original: jsonb('original').$type<OutreachReplyOriginal>(),
    attachmentSync: jsonb('attachment_sync').$type<
      AttachmentSync & { actorId: string; at: number; key: string }
    >(),
    resolution: jsonb('resolution').$type<RiskResolution>(),
    receivedAt: time('received_at').notNull(),
    category: text('category').$type<ReplyCategory>(),
    ownerId: text('owner_id'),
  },
  (t) => [unique('outreach_reply_unique').on(t.rootId, t.externalId)],
);

export const mailFiles = pgTable(
  'outreach_mail_files',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    messageId: uuid('message_id')
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    replyId: uuid('reply_id').references(() => replies.id, {
      onDelete: 'cascade',
    }),
    filename: text('filename').notNull(),
    size: integer('size').notNull(),
    content: text('content'),
    imageType: text('image_type'),
  },
  (table) => [
    index('mail_file_message_idx').on(table.messageId),
    index('mail_file_reply_idx').on(table.replyId),
  ],
);

export const unsubscribes = pgTable(
  'outreach_unsubscribes',
  {
    mailbox: text('mailbox').notNull(),
    recipient: text('recipient').notNull(),
    createdAt: time('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.mailbox, t.recipient] })],
);
