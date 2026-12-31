import {
  type Database,
  outreach,
  recordMailEvent,
  sharedMail,
  tattooTenant,
  testRecipients,
} from '@guangmo/database';
import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import type { GmailClient } from './gmail.js';
import { GmailApiClient } from './gmail-api.js';

const jobs = sharedMail.mailJobs;
type Client = Pick<GmailClient, 'verify' | 'send' | 'pollReplies'>;
type Job = typeof jobs.$inferSelect;

async function finish(
  db: Database,
  job: Job,
  status: 'sent' | 'uncertain' | 'failed',
  reason: string | null,
  reference?: string,
) {
  await db.transaction(async (transaction) => {
    const [changed] = await transaction
      .update(jobs)
      .set({ status, reason, reference, updated: new Date() })
      .where(and(eq(jobs.id, job.id), eq(jobs.status, 'sending')))
      .returning({ id: jobs.id });
    if (changed)
      await recordMailEvent(transaction, { messageId: job.id, type: status });
  });
}

async function claim(db: Database, mailbox: string) {
  return db.transaction(async (transaction) => {
    await transaction.execute(sql`select pg_advisory_xact_lock(903271, 2)`);
    const scope = and(eq(jobs.tenant, tattooTenant), eq(jobs.mailbox, mailbox));
    const [used] = await transaction
      .select({ count: sql<number>`count(*)::int` })
      .from(jobs)
      .where(
        and(
          scope,
          inArray(jobs.status, ['sending', 'uncertain', 'sent']),
          sql`${jobs.updated} >= now() - interval '24 hours'`,
        ),
      );
    if (!used || used.count >= 1000) return;
    const testScope = sql`${jobs.requestKey} not like 'marketing:%' and ${jobs.requestKey} not like 'confirm:%'`;
    const [tests] = await transaction
      .select({ count: sql<number>`count(*)::int` })
      .from(jobs)
      .where(
        and(
          scope,
          testScope,
          inArray(jobs.status, ['sending', 'uncertain', 'sent']),
          sql`${jobs.updated} >= now() - interval '24 hours'`,
        ),
      );
    const [next] = await transaction
      .select()
      .from(jobs)
      .where(
        and(
          scope,
          eq(jobs.status, 'queued'),
          tests && tests.count < 10 ? undefined : sql`not (${testScope})`,
        ),
      )
      .orderBy(jobs.created)
      .limit(1)
      .for('update', { skipLocked: true });
    if (!next) return;
    await transaction
      .update(jobs)
      .set({ status: 'sending', updated: new Date() })
      .where(eq(jobs.id, next.id));
    await recordMailEvent(transaction, { messageId: next.id, type: 'sending' });
    return next;
  });
}

const preferences = 'https://api.magictattoo.ai/tattoo-ops/preferences';
export async function subscriberContent(
  job: Pick<Job, 'requestKey' | 'recipient' | 'body'>,
) {
  const [purpose, id] = job.requestKey.split(':');
  if (
    !id ||
    !/^([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/.test(
      id,
    )
  )
    return;
  if (
    process.env.TATTOO_MAIL_SUBSCRIPTIONS !== 'true' ||
    (purpose !== 'confirm' &&
      (purpose !== 'marketing' || process.env.TATTOO_MAIL_MARKETING !== 'true'))
  )
    return;
  const response = await fetch(`${preferences}/check/${id}`, {
    method: 'POST',
    redirect: 'error',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ purpose, recipient: job.recipient }),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) return;
  const decision: unknown = await response.json();
  if (
    !decision ||
    typeof decision !== 'object' ||
    !('allowed' in decision) ||
    decision.allowed !== true
  )
    return;
  if (purpose === 'confirm')
    return {
      body: `${job.body}\n\nConfirm subscription: ${preferences}/confirm/${id}`,
    };
  const unsubscribeUrl = `${preferences}/unsubscribe/${id}`;
  return {
    body: `${job.body}\n\nYou subscribed to MagicTattoo updates.\nUnsubscribe: ${unsubscribeUrl}`,
    unsubscribeUrl,
  };
}

export async function processTestMailbox(
  db: Database,
  client: Client,
  mailbox: string,
  sendEnabled: boolean,
  allowed: string[],
  since: Date,
) {
  const [owned] = await db
    .select({ address: outreach.mailboxes.address })
    .from(outreach.mailboxes)
    .where(sql`lower(${outreach.mailboxes.address}) = ${mailbox}`)
    .limit(1);
  if (owned) throw new Error('Mailbox reserved for outreach');
  const scope = and(eq(jobs.tenant, tattooTenant), eq(jobs.mailbox, mailbox));
  const stale = await db
    .select()
    .from(jobs)
    .where(
      and(
        scope,
        eq(jobs.status, 'sending'),
        lt(jobs.updated, new Date(Date.now() - 600000)),
      ),
    );
  for (const job of stale)
    await finish(db, job, 'uncertain', 'worker_interrupted');
  await client.verify();
  for (const reply of await client.pollReplies(since)) {
    if (!reply.references.size) continue;
    const matches = await db
      .select({ id: jobs.id })
      .from(jobs)
      .where(
        and(
          scope,
          eq(jobs.status, 'sent'),
          eq(jobs.recipient, reply.sender.toLowerCase()),
          inArray(jobs.reference, [...reply.references]),
        ),
      )
      .limit(2);
    if (matches.length !== 1 || !matches[0]) continue;
    const messageId = matches[0].id;
    await db.transaction((transaction) =>
      recordMailEvent(transaction, {
        messageId,
        type: 'reply',
        externalId: `${mailbox}:${reply.externalId}`,
        text: reply.body,
        occurredAt: reply.receivedAt,
      }),
    );
  }
  if (!sendEnabled) return;
  for (let index = 0; index < 30; index++) {
    const job = await claim(db, mailbox);
    if (!job) return;
    const subscriber = /^(marketing|confirm):/.test(job.requestKey);
    if (
      (!subscriber && !allowed.includes(job.recipient)) ||
      Date.now() - job.created.getTime() > 86400000
    ) {
      await finish(db, job, 'failed', 'recipient_removed_or_expired');
      continue;
    }
    const content = subscriber
      ? await subscriberContent(job).catch(() => undefined)
      : { body: job.body };
    if (!content) {
      await finish(db, job, 'failed', 'consent_not_verified');
      continue;
    }
    let result;
    try {
      result = await client.send({
        id: job.id,
        mailbox,
        recipient: job.recipient,
        subject: job.subject,
        ...content,
      });
    } catch {
      return finish(db, job, 'uncertain', 'check_mailbox');
    }
    await finish(db, job, 'sent', null, result.messageId);
  }
}

let lastPoll = 0;
export async function pollTestMailbox(db: Database) {
  const mailbox = process.env.TATTOO_MAIL_ADDRESS?.trim().toLowerCase();
  if (!mailbox || process.env.TATTOO_MAIL_WORKER !== 'true') return;
  const started = Date.now();
  const since = new Date(lastPoll ? lastPoll - 300000 : started - 7 * 86400000);
  await processTestMailbox(
    db,
    new GmailApiClient(mailbox, 'MagicTattoo', { delegated: true }),
    mailbox,
    process.env.TATTOO_MAIL_SEND === 'true',
    testRecipients(),
    since,
  );
  lastPoll = started;
}
