import { and, desc, eq, gt, lt, sql } from 'drizzle-orm';
import type { Database } from './index.js';
import {
  mailJobs as jobs,
  mailEvents as events,
} from './schema/shared-mail.js';

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
const summary = {
  id: jobs.id,
  status: jobs.status,
  updated: jobs.updated,
  reason: jobs.reason,
};
export const tattooTenant = 'tattoo-ops';
export function testRecipients() {
  return (process.env.TATTOO_MAIL_TEST_RECIPIENTS ?? '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
}

export async function recordMailEvent(
  transaction: Transaction,
  event: typeof events.$inferInsert,
) {
  await transaction.execute(sql`select pg_advisory_xact_lock(903271, 1)`);
  await transaction.insert(events).values(event).onConflictDoNothing();
}

export async function queueTestMail(
  db: Database,
  input: Pick<
    typeof jobs.$inferInsert,
    'tenant' | 'requestKey' | 'mailbox' | 'recipient' | 'subject' | 'body'
  >,
) {
  return db.transaction(async (transaction) => {
    const [created] = await transaction
      .insert(jobs)
      .values(input)
      .onConflictDoNothing()
      .returning(summary);
    if (created) {
      await recordMailEvent(transaction, {
        messageId: created.id,
        type: 'queued',
      });
      return created;
    }
    const [existing] = await transaction
      .select(summary)
      .from(jobs)
      .where(
        and(
          eq(jobs.tenant, input.tenant),
          eq(jobs.requestKey, input.requestKey),
          eq(jobs.mailbox, input.mailbox),
          eq(jobs.recipient, input.recipient),
          eq(jobs.subject, input.subject),
          eq(jobs.body, input.body),
        ),
      );
    return existing;
  });
}

export async function mailStatus(
  db: Database,
  tenant: string,
  id: string,
  cancel = false,
) {
  const scope = and(eq(jobs.tenant, tenant), eq(jobs.id, id));
  if (cancel) {
    const cancelled = await db.transaction(async (transaction) => {
      const [row] = await transaction
        .update(jobs)
        .set({ status: 'cancelled', updated: new Date() })
        .where(and(scope, eq(jobs.status, 'queued')))
        .returning(summary);
      if (row)
        await recordMailEvent(transaction, {
          messageId: id,
          type: 'cancelled',
        });
      return row;
    });
    if (cancelled) return cancelled;
  }
  const [row] = await db.select(summary).from(jobs).where(scope);
  return row;
}

export async function mailboxPage(
  db: Database,
  tenant: string,
  folder: 'inbox' | 'outbox',
  before?: number,
) {
  const rows = await db
    .select({
      eventId: events.eventId,
      messageId: jobs.id,
      occurredAt: events.occurredAt,
      recipient: jobs.recipient,
      subject: jobs.subject,
      body: jobs.body,
      status: jobs.status,
      reply: events.text,
    })
    .from(events)
    .innerJoin(jobs, eq(events.messageId, jobs.id))
    .where(
      and(
        eq(jobs.tenant, tenant),
        eq(events.type, folder === 'inbox' ? 'reply' : 'queued'),
        before === undefined ? undefined : lt(events.eventId, before),
      ),
    )
    .orderBy(desc(events.eventId))
    .limit(21);
  return {
    items: rows.slice(0, 20),
    next: rows.length > 20 ? rows[19]!.eventId : null,
  };
}

export async function mailFeed(db: Database, tenant: string, after: number) {
  const items = await db
    .select({
      eventId: events.eventId,
      messageId: events.messageId,
      type: events.type,
      occurredAt: events.occurredAt,
      replyId: sql<
        string | null
      >`case when ${events.type}='reply' then ${events.replyId} end`,
      text: events.text,
    })
    .from(events)
    .innerJoin(jobs, eq(events.messageId, jobs.id))
    .where(and(eq(jobs.tenant, tenant), gt(events.eventId, after)))
    .orderBy(events.eventId)
    .limit(100);
  return { items, nextCursor: items.at(-1)?.eventId ?? after };
}
