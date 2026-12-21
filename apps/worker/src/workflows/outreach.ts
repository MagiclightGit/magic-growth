import {
  and,
  asc,
  eq,
  inArray,
  isNull,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import {
  auth,
  canAccessProduct,
  catalog,
  decryptMailboxCredentials,
  outreach,
  type Database,
} from '@guangmo/database';
import {
  replyIntent,
  isWithinEasternSendWindow,
  outreachMailConfig,
  pickRandomEasternSendTime,
  type OutreachFollowupPlan,
} from '@guangmo/contracts';
import {
  ResendOutreach,
  ResendError,
  buildThreadHeaders,
  normalizeRfcMessageId,
  replyAddress,
  replyMessageId,
  replyReferences,
} from './resend.js';
import {
  GmailSmtpImapClient,
  GmailTransportError,
  type GmailClient,
} from './gmail.js';
import { GmailApiClient } from './gmail-api.js';
import { replyOriginal } from './reply-original.js';
import { outgoingFiles } from './mail-files.js';

const { creators, mailboxes, messages, replies, unsubscribes } = outreach;
const config = outreachMailConfig(process.env);
type Mail = typeof messages.$inferSelect;
type MailboxRow = typeof mailboxes.$inferSelect;
type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

async function rerouteOutreachJob(tx: Transaction, job: Mail) {
  if (
    !job.autoMailbox ||
    job.parentId ||
    job.status !== 'queued' ||
    job.attemptedAt ||
    job.messageId ||
    job.gmailId ||
    job.resendId
  )
    return false;
  const {
    rows: [target],
  } = await tx.execute<{ address: string; provider: Mail['provider'] }>(sql`
    select candidate.address, candidate.provider
    from ${mailboxes} candidate
    cross join lateral (
      select count(*) filter (where usage.status in ('sent', 'sending', 'uncertain')
        and coalesce(usage.sent_at, usage.attempted_at) >= date_trunc('day', now(), 'Asia/Shanghai')) as used,
        count(*) filter (where usage.status = 'queued' and usage.send_at <= now()) as queued
      from ${messages} usage
      where usage.creator_outreach and usage.provider = candidate.provider
        and (candidate.provider = 'resend' or usage.mailbox = candidate.address)
    ) load
    cross join lateral (
      select case when candidate.provider = 'resend' then ${config.creatorDailyLimit}::int
                  else candidate.daily_limit end as daily_limit
    ) quota
    where candidate.enabled and not candidate.paused and candidate.status = 'connected'
      and ((candidate.provider = 'gmail' and candidate.credentials_encrypted is not null
        and candidate.address <> ${job.mailbox})
        or (candidate.provider = 'resend' and ${job.provider} <> 'resend'
          and candidate.address = any(${sql.param(config.addresses)}::text[])))
      and load.used < quota.daily_limit
    order by (load.used + load.queued)::numeric / nullif(quota.daily_limit, 0), random()
    limit 1
  `);
  if (!target) return false;
  await tx
    .update(messages)
    .set({
      mailbox: target.address,
      provider: target.provider,
      status: 'queued',
      sendAt: job.sendAt,
      error: null,
      attemptedAt: null,
      checkedAt: null,
      retryApproved: false,
    })
    .where(eq(messages.id, job.id));
  return true;
}

export async function reconcileOutreach(db: Database) {
  await reconcileResendOutreach(db).catch((error: unknown) =>
    console.error(
      'Resend outreach reconciliation failed:',
      error instanceof Error ? error.name : 'UnknownError',
    ),
  );
  await reconcileGmailOutreach(db).catch((error: unknown) =>
    console.error(
      'Gmail outreach reconciliation failed:',
      error instanceof Error ? error.name : 'UnknownError',
    ),
  );
}

async function reconcileResendOutreach(db: Database) {
  const { addresses, recipients, creatorDailyLimit } = config;
  if (!addresses.length) return;
  await db.transaction(async (lock) => {
    const { rows } = await lock.execute<{ acquired: boolean }>(
      sql`select pg_try_advisory_xact_lock(hashtextextended('resend-outreach', 0)) as acquired`,
    );
    if (!rows[0]?.acquired) return;
    await db
      .insert(mailboxes)
      .values(
        addresses.map((address) => ({
          address,
          provider: 'resend' as const,
          paused: true,
        })),
      )
      .onConflictDoNothing();

    const updateMailbox = (
      status: typeof mailboxes.$inferSelect.status,
      error: string | null,
    ) =>
      db
        .update(mailboxes)
        .set({ status, error, checkedAt: new Date() })
        .where(inArray(mailboxes.address, addresses));

    const key = process.env.RESEND_API_KEY?.trim();
    if (!key || (!recipients.length && !creatorDailyLimit)) {
      await updateMailbox(
        'unconfigured',
        '请配置 Resend API 密钥、发件地址及试发地址或正式额度',
      );
      return;
    }
    const resend = new ResendOutreach(key);
    try {
      const pool = await db
        .select()
        .from(mailboxes)
        .where(inArray(mailboxes.address, addresses));
      if (!(await resend.verifyDomains(addresses))) {
        await updateMailbox('unconfigured', '请在 Resend 验证发件域并启用收信');
        return;
      }
      await db
        .update(messages)
        .set({ status: 'uncertain', error: unknownSend, retryApproved: false })
        .where(
          and(eq(messages.provider, 'resend'), eq(messages.status, 'sending')),
        );
      await pollReplies(db, resend, pool);
      await updateMailbox('connected', null);
      const available = pool
        .filter((mailbox) => !mailbox.paused)
        .map(({ address }) => address);
      if (!available.length) return;
      const [job] = await db
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.provider, 'resend'),
            inArray(messages.mailbox, available),
            lte(messages.sendAt, new Date()),
            or(
              eq(messages.status, 'queued'),
              and(
                eq(messages.status, 'failed'),
                eq(messages.retryApproved, true),
              ),
            ),
          ),
        )
        .orderBy(
          sql`${messages.replyToReplyId} is null`,
          asc(messages.sendAt),
          asc(messages.id),
        )
        .limit(1);
      if (job) await dispatch(db, resend, job);
    } catch (error) {
      await updateMailbox(
        'failed',
        error instanceof ResendError
          ? error.message
          : 'Resend 同步未完成，后台将继续检查',
      );
    }
  });
}

const unknownSend = '发送结果未知，请在 Resend 核对。系统已暂停重发此邮件';

function hasCustomWindow(plan: OutreachFollowupPlan): boolean {
  return (
    plan.mode !== 'eastern_random' &&
    Boolean(plan.timezone) &&
    Boolean(plan.startsAt) &&
    Boolean(plan.endsAt)
  );
}

function nextSendWindow(plan: OutreachFollowupPlan, since: SQL, days = 0) {
  return sql`(
    select min(greatest(candidate.day + ${plan.startsAt!}::time, anchor.local_time))
      at time zone ${plan.timezone!}
    from (select timezone(${plan.timezone!}, (${since})::timestamptz)
        + make_interval(days => ${days}) as local_time) anchor
    cross join lateral (
      select anchor.local_time::date + day_offset as day
      from generate_series(0, 7) day_offset
    ) candidate
    where anchor.local_time < candidate.day + ${plan.endsAt!}::time
      and (not ${plan.weekdaysOnly}::boolean or extract(isodow from candidate.day) <= 5)
  )`;
}

async function recordSent(
  db: Transaction,
  job: Mail,
  meta: { resendId?: string; messageId?: string; gmailId?: string },
) {
  const sentAt = new Date();
  const [sent] = await db
    .update(messages)
    .set({
      status: 'sent',
      ...(meta.resendId ? { resendId: meta.resendId } : {}),
      ...(meta.messageId ? { messageId: meta.messageId } : {}),
      ...(meta.gmailId ? { gmailId: meta.gmailId } : {}),
      sentAt,
      error: null,
      retryApproved: false,
    })
    .where(
      and(
        eq(messages.id, job.id),
        inArray(messages.status, ['sending', 'uncertain']),
      ),
    )
    .returning({ id: messages.id });
  if (
    !sent ||
    !job.creatorOutreach ||
    job.replyToReplyId ||
    (job.parentId && job.followupStep === 2)
  )
    return;
  const [root] = await db
    .select()
    .from(messages)
    .where(eq(messages.id, job.parentId ?? job.id));
  const plan = root?.followupPlan;
  if (!plan || root.followupsStoppedAt) return;
  const [reply] = await db
    .select({ id: replies.id })
    .from(replies)
    .where(eq(replies.rootId, root.id))
    .limit(1);
  if (reply) return;
  const followupStep = job.parentId ? 2 : 1;
  const days = followupStep === 1 ? 3 : 4;
  await db
    .insert(messages)
    .values({
      product: root.product,
      actorId: root.actorId,
      creatorId: root.creatorId,
      parentId: root.id,
      followupStep,
      mailbox: root.mailbox,
      provider: root.provider,
      recipient: root.recipient,
      creatorOutreach: true,
      subject: root.subject,
      body: followupStep === 1 ? plan.first : plan.second,
      sendAt: hasCustomWindow(plan)
        ? nextSendWindow(plan, sql`${sentAt.toISOString()}`, days)
        : pickRandomEasternSendTime({
            from: sentAt,
            minDaysOffset: days,
            weekdaysOnly: plan.weekdaysOnly,
          }),
    })
    .onConflictDoNothing({
      target: [messages.parentId, messages.followupStep],
      where: sql`${messages.parentId} is not null and ${messages.replyToReplyId} is null`,
    });
}

async function loadMessageId(db: Database, resend: ResendOutreach, mail: Mail) {
  if (mail.messageId) return mail.messageId;
  if (!mail.resendId) return null;
  const messageId = await resend.messageId(mail.resendId);
  if (messageId)
    await db
      .update(messages)
      .set({ messageId })
      .where(eq(messages.id, mail.id));
  return messageId;
}

async function pollReplies(
  db: Database,
  resend: ResendOutreach,
  pool: (typeof mailboxes.$inferSelect)[],
) {
  const now = new Date();
  const addresses = pool.map(({ address }) => address);
  const start = new Date(
    Math.min(
      ...pool.map(
        (mailbox) =>
          (mailbox.receivedThrough?.getTime() ?? now.getTime()) - 5 * 60_000,
      ),
    ),
  );
  let after: string | undefined;
  while (true) {
    const page = await resend.listReceived(addresses, start, now, after);
    for (const received of page.data) {
      const sender = replyAddress(received.from);
      const deliveredTo = received.to
        .map(replyAddress)
        .filter((address) => addresses.includes(address));
      if (!deliveredTo.length) continue;
      const [existing] = await db
        .select({
          id: replies.id,
          hasOriginal: sql<boolean>`${replies.original} is not null`,
          hasMessageId: sql<boolean>`${replies.messageId} is not null`,
        })
        .from(replies)
        .where(eq(replies.externalId, 'resend:' + received.id))
        .limit(1);
      if (existing) {
        if (!existing.hasOriginal || !existing.hasMessageId) {
          const full = await resend.readReceived(received.id);
          const msgId = replyMessageId(full.headers, full.message_id);
          await db
            .update(replies)
            .set({
              ...(!existing.hasOriginal
                ? {
                    original: replyOriginal(
                      full.subject ?? undefined,
                      full.text,
                      full.html,
                    ),
                  }
                : {}),
              ...(!existing.hasMessageId && msgId ? { messageId: msgId } : {}),
            })
            .where(eq(replies.id, existing.id));
        }
        continue;
      }
      const candidates = await db
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.provider, 'resend'),
            eq(messages.recipient, sender),
            inArray(messages.mailbox, deliveredTo),
            eq(messages.status, 'sent'),
            lte(messages.sentAt, received.created_at),
          ),
        );
      if (!candidates.length) continue;
      const full = await resend.readReceived(received.id);
      const references = replyReferences(full.headers);
      if (!references.size) continue;
      const roots = new Map<string, string>();
      for (const mail of candidates) {
        const messageId = await loadMessageId(db, resend, mail);
        if (!messageId) throw new Error('Resend 邮件标识暂未就绪');
        if (references.has(messageId))
          roots.set(mail.parentId ?? mail.id, mail.mailbox);
      }
      if (!roots.size) continue;
      const body = (full.text ?? '').replaceAll('\0', '').slice(0, 4000);
      const { unsubscribe } = replyIntent(
        full.text?.trim() ||
          full.html
            ?.split(/<blockquote\b/iu, 1)[0]
            ?.replace(/<[^>]*>/g, ' ')
            .replaceAll('&nbsp;', ' ') ||
          body,
      );
      const inboundMessageId = replyMessageId(full.headers, full.message_id);
      const files = full.attachments?.length
        ? await resend.files(received.id).catch(() => [
            {
              filename: '附件获取失败，请查看原邮箱',
              size: 0,
              content: null,
              imageType: null,
            },
          ])
        : [];
      await db.transaction(async (tx) => {
        for (const [rootId, mailbox] of roots) {
          const [inserted] = await tx
            .insert(replies)
            .values({
              rootId,
              externalId: 'resend:' + received.id,
              messageId: inboundMessageId,
              sender,
              body,
              category: unsubscribe ? '退订' : undefined,
              original: replyOriginal(
                full.subject ?? undefined,
                full.text,
                full.html,
              ),
              receivedAt: received.created_at,
            })
            .onConflictDoNothing()
            .returning({ id: replies.id });
          if (inserted && files.length)
            await tx.insert(outreach.mailFiles).values(
              files.map((file) => ({
                ...file,
                messageId: rootId,
                replyId: inserted.id,
              })),
            );
          await tx
            .update(messages)
            .set({
              status: 'stopped',
              error: '原线程已收到回复',
              retryApproved: false,
            })
            .where(
              and(
                eq(messages.parentId, rootId),
                isNull(messages.replyToReplyId),
                inArray(messages.status, ['queued', 'failed']),
              ),
            );
          if (unsubscribe)
            await tx
              .insert(unsubscribes)
              .values({ mailbox, recipient: sender })
              .onConflictDoNothing();
          await tx
            .update(messages)
            .set({ followupsStoppedAt: new Date() })
            .where(
              and(eq(messages.id, rootId), isNull(messages.followupsStoppedAt)),
            );
        }
      });
    }
    if (!page.has_more) break;
    const next = page.data.at(-1)?.id;
    if (!next || next === after) throw new Error('Resend 收信分页异常');
    after = next;
  }
  await db
    .update(mailboxes)
    .set({ receivedThrough: now })
    .where(inArray(mailboxes.address, addresses));
}

export async function hasWriteAccess(
  tx: Transaction,
  actorId: string,
  product: string,
) {
  const [actor] = await tx
    .select()
    .from(auth.user)
    .where(eq(auth.user.id, actorId))
    .for('share');
  if (!actor || !['admin', 'operator'].includes(actor.role)) return false;
  await tx
    .select({ id: catalog.products.id })
    .from(catalog.products)
    .where(eq(catalog.products.id, product))
    .for('share');
  return canAccessProduct(tx, actorId, product, true);
}

async function dispatch(db: Database, resend: ResendOutreach, job: Mail) {
  const isOperatorReply = Boolean(job.replyToReplyId);
  const isRecipientAllowed = isOperatorReply
    ? config.creatorDailyLimit > 0 || config.recipients.includes(job.recipient)
    : job.creatorOutreach
      ? config.creatorDailyLimit > 0
      : config.recipients.includes(job.recipient);
  const [parent] = job.parentId
    ? await db
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.id, job.parentId),
            eq(messages.provider, 'resend'),
            eq(messages.mailbox, job.mailbox),
            eq(messages.status, 'sent'),
          ),
        )
    : [];
  let parentMessageId: string | null = null;
  if (parent) {
    parentMessageId = await loadMessageId(db, resend, parent);
    if (!parentMessageId && !isOperatorReply) {
      await db
        .update(messages)
        .set({
          sendAt: new Date(Date.now() + 60000),
          error: '等待 Resend 原信邮件标识',
        })
        .where(eq(messages.id, job.id));
      return;
    }
  }
  let targetReplyMessageId: string | null = null;
  let priorThreadMessageIds: string[] = [];
  if (isOperatorReply && job.replyToReplyId) {
    const [targetReply] = await db
      .select({
        id: replies.id,
        externalId: replies.externalId,
        messageId: replies.messageId,
      })
      .from(replies)
      .where(eq(replies.id, job.replyToReplyId))
      .limit(1);
    if (targetReply) {
      targetReplyMessageId = normalizeRfcMessageId(targetReply.messageId);
      if (
        !targetReplyMessageId &&
        targetReply.externalId.startsWith('resend:')
      ) {
        try {
          const full = await resend.readReceived(
            targetReply.externalId.slice('resend:'.length),
          );
          targetReplyMessageId = replyMessageId(full.headers, full.message_id);
          if (targetReplyMessageId) {
            await db
              .update(replies)
              .set({ messageId: targetReplyMessageId })
              .where(eq(replies.id, targetReply.id));
          }
        } catch {
          // Fallback to parentMessageId if historical received email cannot be fetched
        }
      }
    }
    if (job.parentId) {
      const priorSent = await db
        .select()
        .from(messages)
        .where(
          and(eq(messages.parentId, job.parentId), eq(messages.status, 'sent')),
        )
        .orderBy(asc(messages.sentAt), asc(messages.id));
      const ids: string[] = [];
      for (const item of priorSent) {
        const id =
          item.messageId ??
          (item.resendId
            ? await loadMessageId(db, resend, item).catch(() => null)
            : null);
        if (id) ids.push(id);
      }
      priorThreadMessageIds = ids;
    }
  }
  const threading = isOperatorReply
    ? buildThreadHeaders(
        [parentMessageId, ...priorThreadMessageIds, targetReplyMessageId],
        targetReplyMessageId ?? parentMessageId,
      )
    : parentMessageId
      ? buildThreadHeaders([parentMessageId], parentMessageId)
      : undefined;

  const claimed = await db
    .update(messages)
    .set({
      status: 'sending',
      attemptedAt: new Date(),
      checkedAt: null,
      retryApproved: false,
      error: null,
    })
    .where(
      and(
        eq(messages.id, job.id),
        eq(messages.status, job.status),
        eq(messages.mailbox, job.mailbox),
        lte(messages.sendAt, new Date()),
      ),
    )
    .returning({ id: messages.id });
  if (!claimed.length) return;

  const providerError = await db.transaction(async (tx) => {
    const [mailbox] = await tx
      .select()
      .from(mailboxes)
      .where(eq(mailboxes.address, job.mailbox))
      .for('update');
    const [intent] = await tx
      .select({ status: messages.status })
      .from(messages)
      .where(eq(messages.id, job.id))
      .for('update');
    if (intent?.status !== 'sending') return;
    const update = (status: Mail['status'], error: string) =>
      tx
        .update(messages)
        .set({ status, error, retryApproved: false })
        .where(eq(messages.id, job.id));
    const [creator] = await tx
      .select({
        deletedAt: creators.deletedAt,
        engagement: creators.engagement,
        verification: creators.contactVerification,
      })
      .from(creators)
      .where(
        and(eq(creators.id, job.creatorId), eq(creators.product, job.product)),
      )
      .for('share');
    if (!creator || creator.deletedAt) {
      await update('stopped', '创作者已从资源库删除');
      return;
    }
    if (job.parentId && !isOperatorReply) {
      const [root] = await tx
        .select({ stoppedAt: messages.followupsStoppedAt })
        .from(messages)
        .where(eq(messages.id, job.parentId));
      if (root?.stoppedAt) {
        await update('stopped', '原线程已停止自动跟进');
        return;
      }
    }
    if (!mailbox || mailbox.paused) {
      await tx
        .update(messages)
        .set({
          status: job.status,
          error: job.error,
          retryApproved: job.retryApproved,
          attemptedAt: job.attemptedAt,
          checkedAt: job.checkedAt,
        })
        .where(eq(messages.id, job.id));
      return;
    }
    if (
      !isRecipientAllowed ||
      !(await hasWriteAccess(tx, job.actorId, job.product)) ||
      (!isOperatorReply &&
        parent &&
        parent.actorId !== job.actorId &&
        !(await hasWriteAccess(tx, parent.actorId, parent.product)))
    ) {
      await update('stopped', '发信权限已撤回、产品已归档或收件地址已移除');
      return;
    }
    const [optOut] = await tx
      .select()
      .from(unsubscribes)
      .where(eq(unsubscribes.recipient, job.recipient))
      .limit(1);
    if (optOut) {
      await update('stopped', '此联系人已退订');
      return;
    }
    if (job.creatorOutreach) {
      if (!isOperatorReply) {
        if (creator.engagement?.contact?.email !== job.recipient) {
          await update('stopped', '商务邮箱已变更，请核对创作者档案');
          return;
        }
        if (
          creator.verification?.email === job.recipient &&
          (creator.verification.status === 'invalid' ||
            creator.verification.status === 'disposable')
        ) {
          await update('stopped', '商务邮箱无效或是临时邮箱');
          return;
        }
      }
      const [usage] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(messages)
        .where(
          and(
            eq(messages.provider, 'resend'),
            sql`${messages.id} <> ${job.id}`,
            eq(messages.creatorOutreach, true),
            sql`coalesce(${messages.sentAt}, ${messages.attemptedAt}) >= date_trunc('day', now(), 'Asia/Shanghai')`,
            inArray(messages.status, ['sent', 'sending', 'uncertain']),
          ),
        );
      if ((usage?.count ?? 0) >= config.creatorDailyLimit) {
        if (isOperatorReply) {
          await update(
            'failed',
            'Resend 已达到当日发信上限，请调整额度或明日点击重试',
          );
          return;
        }
        if (await rerouteOutreachJob(tx, job)) return;
        await tx
          .update(messages)
          .set({
            status: job.status,
            error: '已达到当日发信额度，已顺延至美东次日随机时段',
            retryApproved: job.retryApproved,
            attemptedAt: job.attemptedAt,
            checkedAt: job.checkedAt,
            sendAt: pickRandomEasternSendTime({
              from: new Date(),
              minDaysOffset: 1,
            }),
          })
          .where(eq(messages.id, job.id));
        return;
      }
    }
    if (job.parentId) {
      if (isOperatorReply) {
        if (!parent || !threading) {
          await update('failed', '无法确认原线程的邮件标识');
          return;
        }
      } else {
        const [reply] = await tx
          .select({ id: replies.id })
          .from(replies)
          .where(eq(replies.rootId, job.parentId))
          .limit(1);
        if (reply) {
          await update('stopped', '原线程已收到回复');
          return;
        }
        if (!parent || !threading) {
          await update('failed', '无法确认 Resend 原信的邮件标识');
          return;
        }
      }
    }
    const plan = isOperatorReply ? null : parent?.followupPlan;
    if (plan) {
      if (hasCustomWindow(plan)) {
        const next = nextSendWindow(plan, sql`statement_timestamp()`);
        const {
          rows: [window],
        } = await tx.execute<{ blocked: boolean }>(sql`
          select ${next} > statement_timestamp() as blocked
        `);
        if (!window) throw new Error('无法计算跟进发送窗口');
        if (window.blocked) {
          await tx
            .update(messages)
            .set({
              status: job.status,
              retryApproved: job.retryApproved,
              attemptedAt: job.attemptedAt,
              checkedAt: job.checkedAt,
              sendAt: next,
              error: '已顺延至收件人发送窗口',
            })
            .where(eq(messages.id, job.id));
          return;
        }
      } else {
        const now = new Date();
        if (!isWithinEasternSendWindow(now, plan.weekdaysOnly)) {
          await tx
            .update(messages)
            .set({
              status: job.status,
              retryApproved: job.retryApproved,
              attemptedAt: job.attemptedAt,
              checkedAt: job.checkedAt,
              sendAt: pickRandomEasternSendTime({
                from: now,
                weekdaysOnly: plan.weekdaysOnly,
              }),
              error: '已顺延至美东随机发送时段',
            })
            .where(eq(messages.id, job.id));
          return;
        }
      }
    }
    let result: { id: string };
    try {
      result = await resend.send(
        job.replyToReplyId
          ? { ...job, attachments: await outgoingFiles(db, job.id) }
          : job,
        threading,
      );
    } catch (error) {
      if (
        error instanceof ResendError &&
        error.status >= 400 &&
        error.status < 500 &&
        ![408, 409, 425].includes(error.status)
      ) {
        const retryable = [401, 429].includes(error.status);
        await update(retryable ? 'queued' : 'failed', error.message);
        return error;
      } else {
        await update('uncertain', unknownSend);
      }
      return;
    }
    await recordSent(tx, job, { resendId: result.id });
  });
  if (providerError) throw providerError;
}

const unknownGmailSend =
  'Google 邮件发送结果未知，请在已发送邮件中核对。系统已暂停自动重发此邮件';

async function reconcileGmailOutreach(db: Database) {
  const secret = process.env.BETTER_AUTH_SECRET?.trim();
  const gmailRows = await db
    .select()
    .from(mailboxes)
    .where(and(eq(mailboxes.provider, 'gmail'), eq(mailboxes.enabled, true)))
    .orderBy(asc(mailboxes.address));
  if (!gmailRows.length) return;

  for (const row of gmailRows) {
    await reconcileSingleGmailMailbox(db, row, secret).catch(
      (error: unknown) => {
        console.error(
          `Gmail mailbox reconciliation failed (${row.address}):`,
          error instanceof Error ? error.message : 'UnknownError',
        );
      },
    );
  }
}

async function reconcileSingleGmailMailbox(
  db: Database,
  row: MailboxRow,
  secret: string | undefined,
) {
  await db.transaction(async (lock) => {
    const { rows } = await lock.execute<{ acquired: boolean }>(
      sql`select pg_try_advisory_xact_lock(hashtextextended(${'gmail-outreach:' + row.address}, 0)) as acquired`,
    );
    if (!rows[0]?.acquired) return;

    const updateState = (
      status: MailboxRow['status'],
      error: string | null,
      extra?: Partial<Pick<MailboxRow, 'receivedThrough'>>,
    ) =>
      db
        .update(mailboxes)
        .set({
          status,
          error,
          checkedAt: new Date(),
          updatedAt: new Date(),
          ...extra,
        })
        .where(
          and(
            eq(mailboxes.address, row.address),
            row.credentialsEncrypted
              ? eq(mailboxes.credentialsEncrypted, row.credentialsEncrypted)
              : isNull(mailboxes.credentialsEncrypted),
          ),
        );

    if (!secret || !row.credentialsEncrypted) {
      await updateState(
        'unconfigured',
        '缺少发件箱凭据或加密密钥，请重新连接 Google 邮箱',
      );
      return;
    }

    let client: GmailClient;
    try {
      const credentials = decryptMailboxCredentials(
        row.credentialsEncrypted,
        secret,
      );
      client =
        'refreshToken' in credentials || 'delegated' in credentials
          ? new GmailApiClient(row.address, row.displayName, credentials)
          : new GmailSmtpImapClient({
              address: row.address,
              displayName: row.displayName,
              credentials,
            });
    } catch (error) {
      await updateState(
        'failed',
        error instanceof Error ? error.message : '无法解密发件箱凭据',
      );
      return;
    }

    // Recover stuck sending messages
    await db
      .update(messages)
      .set({
        status: 'uncertain',
        error: unknownGmailSend,
        retryApproved: false,
      })
      .where(
        and(
          eq(messages.provider, 'gmail'),
          eq(messages.mailbox, row.address),
          eq(messages.status, 'sending'),
        ),
      );

    const now = new Date();
    const shouldVerifyAndPoll =
      row.status !== 'connected' ||
      !row.checkedAt ||
      now.getTime() - row.checkedAt.getTime() >= 60_000;

    try {
      if (shouldVerifyAndPoll) {
        if (row.status !== 'connected') {
          await client.verify();
        }
        await pollGmailReplies(db, client, row);
        await updateState('connected', null, { receivedThrough: now });
      }
      if (row.paused) return;

      const [job] = await db
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.provider, 'gmail'),
            eq(messages.mailbox, row.address),
            lte(messages.sendAt, new Date()),
            or(
              eq(messages.status, 'queued'),
              and(
                eq(messages.status, 'failed'),
                eq(messages.retryApproved, true),
              ),
            ),
          ),
        )
        .orderBy(
          sql`${messages.replyToReplyId} is null`,
          asc(messages.sendAt),
          asc(messages.id),
        )
        .limit(1);

      if (job) {
        await dispatchGmail(db, client, row, job);
      }
    } catch (error) {
      await updateState(
        'failed',
        error instanceof GmailTransportError
          ? error.message
          : 'Google 邮箱同步未完成，后台将继续检查',
      );
    }
  });
}

async function pollGmailReplies(
  db: Database,
  client: GmailClient,
  mailbox: MailboxRow,
) {
  const now = new Date();
  const since = new Date(
    (mailbox.receivedThrough?.getTime() ?? now.getTime() - 24 * 60 * 60_000) -
      5 * 60_000,
  );
  const incoming = await client.pollReplies(since);
  for (const received of incoming) {
    if (!received.references.size) continue;
    const [existing] = await db
      .select({
        id: replies.id,
        hasOriginal: sql<boolean>`${replies.original} is not null`,
        hasMessageId: sql<boolean>`${replies.messageId} is not null`,
      })
      .from(replies)
      .where(eq(replies.externalId, received.externalId))
      .limit(1);
    if (existing) {
      if (
        (!existing.hasOriginal && received.original) ||
        (!existing.hasMessageId && received.messageId)
      ) {
        await db
          .update(replies)
          .set({
            ...(!existing.hasOriginal && received.original
              ? { original: received.original }
              : {}),
            ...(!existing.hasMessageId && received.messageId
              ? { messageId: received.messageId }
              : {}),
          })
          .where(eq(replies.id, existing.id));
      }
      continue;
    }

    const sentTo = (recipients: string[]) =>
      db
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.provider, 'gmail'),
            eq(messages.mailbox, mailbox.address),
            inArray(messages.recipient, recipients),
            eq(messages.status, 'sent'),
            lte(messages.sentAt, received.receivedAt),
          ),
        );

    const roots = new Set<string>();
    for (const mail of await sentTo([received.sender])) {
      if (mail.messageId && received.references.has(mail.messageId)) {
        roots.add(mail.parentId ?? mail.id);
      }
    }
    const repairedIds = new Map<string, string>();
    if (!roots.size && client.sentReferences) {
      const sentCopies = await client.sentReferences(received);
      if (!sentCopies.length) continue;
      const candidates = await sentTo([
        ...new Set(sentCopies.map((copy) => copy.recipient)),
      ]);
      for (const copy of sentCopies) {
        const matches = candidates.filter(
          (mail) =>
            mail.recipient === copy.recipient &&
            (mail.gmailId
              ? mail.gmailId === copy.gmailId
              : mail.subject === copy.subject &&
                mail.attemptedAt &&
                mail.sentAt &&
                copy.sentAt.getTime() >= mail.attemptedAt.getTime() - 60_000 &&
                copy.sentAt.getTime() <= mail.sentAt.getTime() + 60_000),
        );
        const [match] = matches;
        if (matches.length !== 1 || !match) continue;
        roots.add(match.parentId ?? match.id);
        repairedIds.set(match.id, copy.messageId);
      }
      if (roots.size !== 1) continue;
    }
    if (!roots.size) continue;
    const { unsubscribe } = replyIntent(
      received.original?.text || received.body,
    );
    await db.transaction(async (tx) => {
      for (const [mailId, messageId] of repairedIds) {
        await tx
          .update(messages)
          .set({ messageId })
          .where(eq(messages.id, mailId));
      }
      for (const rootId of roots) {
        const [inserted] = await tx
          .insert(replies)
          .values({
            rootId,
            externalId: received.externalId,
            messageId: received.messageId ?? null,
            sender: received.sender,
            body: received.body,
            category: unsubscribe ? '退订' : undefined,
            original: received.original,
            receivedAt: received.receivedAt,
          })
          .onConflictDoNothing()
          .returning({ id: replies.id });
        if (inserted && received.attachments?.length)
          await tx.insert(outreach.mailFiles).values(
            received.attachments.map((file) => ({
              ...file,
              messageId: rootId,
              replyId: inserted.id,
            })),
          );
        await tx
          .update(messages)
          .set({
            status: 'stopped',
            error: '原线程已收到回复',
            retryApproved: false,
          })
          .where(
            and(
              eq(messages.parentId, rootId),
              isNull(messages.replyToReplyId),
              inArray(messages.status, ['queued', 'failed']),
            ),
          );
        if (unsubscribe) {
          await tx
            .insert(unsubscribes)
            .values({ mailbox: mailbox.address, recipient: received.sender })
            .onConflictDoNothing();
        }
        await tx
          .update(messages)
          .set({ followupsStoppedAt: new Date() })
          .where(
            and(eq(messages.id, rootId), isNull(messages.followupsStoppedAt)),
          );
      }
    });
  }
}

async function dispatchGmail(
  db: Database,
  client: GmailClient,
  mailboxRow: MailboxRow,
  job: Mail,
) {
  const isOperatorReply = Boolean(job.replyToReplyId);
  const isRecipientAllowed = isOperatorReply
    ? mailboxRow.dailyLimit > 0 || config.recipients.includes(job.recipient)
    : job.creatorOutreach
      ? mailboxRow.dailyLimit > 0
      : config.recipients.includes(job.recipient);
  const [parent] = job.parentId
    ? await db
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.id, job.parentId),
            eq(messages.provider, 'gmail'),
            eq(messages.mailbox, job.mailbox),
            eq(messages.status, 'sent'),
          ),
        )
    : [];
  const parentMessageId = parent?.messageId ?? null;
  let targetReplyMessageId: string | null = null;
  let priorThreadMessageIds: string[] = [];
  if (isOperatorReply && job.replyToReplyId) {
    const [targetReply] = await db
      .select({
        id: replies.id,
        externalId: replies.externalId,
        messageId: replies.messageId,
      })
      .from(replies)
      .where(eq(replies.id, job.replyToReplyId))
      .limit(1);
    if (targetReply) {
      targetReplyMessageId =
        normalizeRfcMessageId(targetReply.messageId) ??
        (targetReply.externalId.startsWith('imap:')
          ? normalizeRfcMessageId(targetReply.externalId.slice('imap:'.length))
          : null);
      if (targetReplyMessageId && !targetReply.messageId) {
        await db
          .update(replies)
          .set({ messageId: targetReplyMessageId })
          .where(eq(replies.id, targetReply.id));
      }
    }
    if (job.parentId) {
      const priorSent = await db
        .select({ messageId: messages.messageId })
        .from(messages)
        .where(
          and(eq(messages.parentId, job.parentId), eq(messages.status, 'sent')),
        )
        .orderBy(asc(messages.sentAt), asc(messages.id));
      priorThreadMessageIds = priorSent
        .map((item) => item.messageId)
        .filter((id): id is string => Boolean(id));
    }
  }
  const threading = isOperatorReply
    ? buildThreadHeaders(
        [parentMessageId, ...priorThreadMessageIds, targetReplyMessageId],
        targetReplyMessageId ?? parentMessageId,
      )
    : parentMessageId
      ? buildThreadHeaders([parentMessageId], parentMessageId)
      : undefined;

  const claimed = await db
    .update(messages)
    .set({
      status: 'sending',
      attemptedAt: new Date(),
      checkedAt: null,
      retryApproved: false,
      error: null,
    })
    .where(
      and(
        eq(messages.id, job.id),
        eq(messages.status, job.status),
        eq(messages.mailbox, job.mailbox),
        lte(messages.sendAt, new Date()),
      ),
    )
    .returning({ id: messages.id });
  if (!claimed.length) return;

  const providerError = await db.transaction(async (tx) => {
    const [mailbox] = await tx
      .select()
      .from(mailboxes)
      .where(eq(mailboxes.address, job.mailbox))
      .for('update');
    const [intent] = await tx
      .select({ status: messages.status })
      .from(messages)
      .where(eq(messages.id, job.id))
      .for('update');
    if (intent?.status !== 'sending') return;

    const update = (status: Mail['status'], error: string) =>
      tx
        .update(messages)
        .set({ status, error, retryApproved: false })
        .where(eq(messages.id, job.id));

    const [creator] = await tx
      .select({
        deletedAt: creators.deletedAt,
        engagement: creators.engagement,
        verification: creators.contactVerification,
      })
      .from(creators)
      .where(
        and(eq(creators.id, job.creatorId), eq(creators.product, job.product)),
      )
      .for('share');
    if (!creator || creator.deletedAt) {
      await update('stopped', '创作者已从资源库删除');
      return;
    }
    if (job.parentId && !isOperatorReply) {
      const [root] = await tx
        .select({ stoppedAt: messages.followupsStoppedAt })
        .from(messages)
        .where(eq(messages.id, job.parentId));
      if (root?.stoppedAt) {
        await update('stopped', '原线程已停止自动跟进');
        return;
      }
    }
    if (
      !mailbox ||
      !mailbox.enabled ||
      mailbox.paused ||
      mailbox.credentialsEncrypted !== mailboxRow.credentialsEncrypted
    ) {
      await tx
        .update(messages)
        .set({
          status: job.status,
          error: job.error,
          retryApproved: job.retryApproved,
          attemptedAt: job.attemptedAt,
          checkedAt: job.checkedAt,
        })
        .where(eq(messages.id, job.id));
      return;
    }
    if (
      !isRecipientAllowed ||
      !(await hasWriteAccess(tx, job.actorId, job.product)) ||
      (!isOperatorReply &&
        parent &&
        parent.actorId !== job.actorId &&
        !(await hasWriteAccess(tx, parent.actorId, parent.product)))
    ) {
      await update('stopped', '发信权限已撤回、产品已归档或收件地址已移除');
      return;
    }
    const [optOut] = await tx
      .select()
      .from(unsubscribes)
      .where(eq(unsubscribes.recipient, job.recipient))
      .limit(1);
    if (optOut) {
      await update('stopped', '此联系人已退订');
      return;
    }
    if (job.creatorOutreach) {
      if (!isOperatorReply) {
        if (creator.engagement?.contact?.email !== job.recipient) {
          await update('stopped', '商务邮箱已变更，请核对创作者档案');
          return;
        }
        if (
          creator.verification?.email === job.recipient &&
          (creator.verification.status === 'invalid' ||
            creator.verification.status === 'disposable')
        ) {
          await update('stopped', '商务邮箱无效或是临时邮箱');
          return;
        }
      }
      const [usage] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(messages)
        .where(
          and(
            eq(messages.provider, 'gmail'),
            eq(messages.mailbox, job.mailbox),
            sql`${messages.id} <> ${job.id}`,
            eq(messages.creatorOutreach, true),
            sql`coalesce(${messages.sentAt}, ${messages.attemptedAt}) >= date_trunc('day', now(), 'Asia/Shanghai')`,
            inArray(messages.status, ['sent', 'sending', 'uncertain']),
          ),
        );
      if ((usage?.count ?? 0) >= mailbox.dailyLimit) {
        if (isOperatorReply) {
          await update(
            'failed',
            '该邮箱已达到当日发信上限，请调整上限或明日点击重试',
          );
          return;
        }
        if (await rerouteOutreachJob(tx, job)) return;
        await tx
          .update(messages)
          .set({
            status: job.status,
            error: '该邮箱已达到当日上限，已顺延至美东次日随机时段',
            retryApproved: job.retryApproved,
            attemptedAt: job.attemptedAt,
            checkedAt: job.checkedAt,
            sendAt: pickRandomEasternSendTime({
              from: new Date(),
              minDaysOffset: 1,
            }),
          })
          .where(eq(messages.id, job.id));
        return;
      }
    }
    if (job.parentId) {
      if (isOperatorReply) {
        if (!parent || !threading) {
          await update('failed', '无法确认原线程的邮件标识');
          return;
        }
      } else {
        const [reply] = await tx
          .select({ id: replies.id })
          .from(replies)
          .where(eq(replies.rootId, job.parentId))
          .limit(1);
        if (reply) {
          await update('stopped', '原线程已收到回复');
          return;
        }
        if (!parent || !threading) {
          await update('failed', '无法确认原信的邮件标识');
          return;
        }
      }
    }
    const plan = isOperatorReply ? null : parent?.followupPlan;
    if (plan) {
      if (hasCustomWindow(plan)) {
        const next = nextSendWindow(plan, sql`statement_timestamp()`);
        const {
          rows: [window],
        } = await tx.execute<{ blocked: boolean }>(sql`
          select ${next} > statement_timestamp() as blocked
        `);
        if (!window) throw new Error('无法计算跟进发送窗口');
        if (window.blocked) {
          await tx
            .update(messages)
            .set({
              status: job.status,
              retryApproved: job.retryApproved,
              attemptedAt: job.attemptedAt,
              checkedAt: job.checkedAt,
              sendAt: next,
              error: '已顺延至收件人发送窗口',
            })
            .where(eq(messages.id, job.id));
          return;
        }
      } else {
        const now = new Date();
        if (!isWithinEasternSendWindow(now, plan.weekdaysOnly)) {
          await tx
            .update(messages)
            .set({
              status: job.status,
              retryApproved: job.retryApproved,
              attemptedAt: job.attemptedAt,
              checkedAt: job.checkedAt,
              sendAt: pickRandomEasternSendTime({
                from: now,
                weekdaysOnly: plan.weekdaysOnly,
              }),
              error: '已顺延至美东随机发送时段',
            })
            .where(eq(messages.id, job.id));
          return;
        }
      }
    }

    let result: Awaited<ReturnType<GmailClient['send']>>;
    try {
      result = await client.send(
        job.replyToReplyId
          ? { ...job, attachments: await outgoingFiles(db, job.id) }
          : job,
        threading,
      );
    } catch (error) {
      if (error instanceof GmailTransportError) {
        await update(error.retryable ? 'queued' : 'failed', error.message);
        return error;
      }
      await update('uncertain', unknownGmailSend);
      return;
    }
    await recordSent(tx, job, result);
  });
  if (providerError) throw providerError;
}
