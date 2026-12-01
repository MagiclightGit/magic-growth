import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
} from 'drizzle-orm';
import { auth, outreach } from '@guangmo/database';
import {
  gmailPilotConfig,
  type OutreachMailbox,
  type ReplyCategory,
  type outreachFollowupInput,
  type outreachSendInput,
} from '@guangmo/contracts';
import type { z } from 'zod';
import { DatabaseService } from '../../platform/database.module.js';

const { creators, mailboxes, messages, replies, unsubscribes } = outreach;
const config = gmailPilotConfig(process.env);

@Injectable()
export class MailService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
  ) {}

  async mailbox(showRecipients: boolean): Promise<OutreachMailbox> {
    const { address, recipients } = config;
    const [row] = address
      ? await this.database.db
          .select()
          .from(mailboxes)
          .where(eq(mailboxes.address, address))
      : [];
    const stale =
      row?.status === 'connected' &&
      (!row.checkedAt || Date.now() - row.checkedAt.getTime() > 120000);
    return {
      address,
      recipients: showRecipients ? recipients : [],
      creatorDailyLimit: config.creatorDailyLimit,
      paused: row?.paused ?? false,
      status:
        !address || (!recipients.length && !config.creatorDailyLimit)
          ? 'unconfigured'
          : stale
            ? 'pending'
            : (row?.status ?? 'pending'),
      error: stale
        ? 'Worker 最近未完成 Gmail 检查，请检查后台服务'
        : (row?.error ?? null),
    };
  }

  async pause(paused: boolean) {
    const address = this.address();
    await this.database.db
      .insert(mailboxes)
      .values({ address, paused })
      .onConflictDoUpdate({ target: mailboxes.address, set: { paused } });
    return this.mailbox(true);
  }

  private address() {
    if (
      !config.address ||
      (!config.recipients.length && !config.creatorDailyLimit)
    )
      throw new ServiceUnavailableException(
        '请先配置 Gmail 试接邮箱和受控收件地址',
      );
    return config.address;
  }

  async list(product: string, creatorId: string) {
    const db = this.database.db;
    const [creator] = await db
      .select()
      .from(creators)
      .where(and(eq(creators.product, product), eq(creators.id, creatorId)));
    if (!creator) throw new NotFoundException('创作者记录不存在');
    const rows = await db
      .select()
      .from(messages)
      .where(
        and(eq(messages.product, product), eq(messages.creatorId, creatorId)),
      )
      .orderBy(asc(messages.createdAt));
    const messageReplies = await db
      .select({
        id: replies.id,
        rootId: replies.rootId,
        sender: replies.sender,
        body: replies.body,
        receivedAt: replies.receivedAt,
      })
      .from(replies)
      .innerJoin(messages, eq(replies.rootId, messages.id))
      .where(
        and(eq(messages.product, product), eq(messages.creatorId, creatorId)),
      )
      .orderBy(asc(replies.receivedAt));
    return {
      creator,
      messages: rows.map(
        ({
          id,
          creatorId,
          parentId,
          followupStep,
          followupPlan,
          followupsStoppedAt,
          mailbox,
          recipient,
          subject,
          body,
          status,
          error,
          sendAt,
          gmailId,
          threadId,
          sentAt,
          checkedAt,
        }) => ({
          id,
          creatorId,
          parentId,
          followupStep,
          automaticFollowups: followupPlan !== null,
          followupsStoppedAt,
          mailbox,
          recipient,
          subject,
          body,
          status,
          error,
          sendAt,
          gmailId,
          threadId,
          sentAt,
          checkedAt,
        }),
      ),
      replies: messageReplies,
    };
  }

  async today(product: string, actorId: string) {
    const since = sql`date_trunc('day', now(), 'Asia/Shanghai')`;
    const { rows } = await this.database.db.execute<{
      newCreators: number;
      sent: number;
      inbound: number;
      interested: number;
      agreements: number;
      personalDecisions: number;
      failedRuns: number;
    }>(sql`
      select
        (select count(*)::int from ${creators} where product = ${product} and created_at >= ${since}) as "newCreators",
        (select count(*)::int from ${messages} where product = ${product} and sent_at >= ${since}) as "sent",
        (select count(*)::int from ${replies} inner join ${messages} on ${messages.id} = ${replies.rootId}
          where ${messages.product} = ${product} and ${replies.receivedAt} >= ${since}) as "inbound",
        (select count(distinct ${messages.creatorId})::int from ${replies} inner join ${messages} on ${messages.id} = ${replies.rootId}
          where ${messages.product} = ${product} and ${replies.category} = '有意向' and ${replies.receivedAt} >= ${since}) as "interested",
        (select count(*)::int from ${creators} where product = ${product} and engagement->'cooperation'->>'stage' = '已达成') as "agreements",
        (select count(*)::int from ${replies} inner join ${messages} on ${messages.id} = ${replies.rootId}
          where ${messages.product} = ${product} and ${replies.ownerId} = ${actorId}
          and (${replies.category} is null or ${replies.category} = '不确定')) as "personalDecisions",
        (select count(*)::int from ${outreach.discoveryRuns} where product = ${product} and status = 'failed' and finished_at >= ${since}) as "failedRuns"
    `);
    return rows[0];
  }

  inbox(product: string, before?: string, decisionOwner?: string) {
    return this.database.db
      .select({
        id: replies.id,
        creatorId: messages.creatorId,
        creatorName: creators.name,
        mailbox: messages.mailbox,
        subject: messages.subject,
        receivedAt: replies.receivedAt,
        excerpt: sql<string>`left(${replies.body}, 240)`,
        category: replies.category,
        ownerId: replies.ownerId,
        ownerName: auth.user.name,
      })
      .from(replies)
      .innerJoin(messages, eq(messages.id, replies.rootId))
      .leftJoin(auth.user, eq(auth.user.id, replies.ownerId))
      .innerJoin(
        creators,
        and(eq(creators.id, messages.creatorId), eq(creators.product, product)),
      )
      .where(
        and(
          eq(messages.product, product),
          decisionOwner
            ? and(
                eq(replies.ownerId, decisionOwner),
                or(isNull(replies.category), eq(replies.category, '不确定')),
              )
            : undefined,
          before
            ? sql`(${replies.receivedAt}, ${replies.id}) < (
          select cursor.received_at, cursor.id
          from outreach_replies cursor join outreach_messages root on root.id = cursor.root_id
          where cursor.id = ${before} and root.product = ${product}
        )`
            : undefined,
        ),
      )
      .orderBy(desc(replies.receivedAt), desc(replies.id))
      .limit(50);
  }

  async reviewReply(
    product: string,
    id: string,
    actorId: string,
    category?: ReplyCategory,
  ) {
    const db = this.database.db;
    return db.transaction(async (tx) => {
      const [item] = await tx
        .select({
          ownerId: replies.ownerId,
          recipient: messages.recipient,
          mailbox: messages.mailbox,
        })
        .from(replies)
        .innerJoin(messages, eq(messages.id, replies.rootId))
        .where(and(eq(replies.id, id), eq(messages.product, product)))
        .for('update', { of: replies });
      if (!item) throw new NotFoundException('回信不存在');
      if (item.ownerId && item.ownerId !== actorId)
        throw new ConflictException('回信已由其他成员接手');
      if (category && !item.ownerId)
        throw new ConflictException('请先接手回信');
      const [saved] = await tx
        .update(replies)
        .set(category ? { category } : { ownerId: actorId })
        .where(eq(replies.id, id))
        .returning({ id: replies.id });
      if (category === '退订') {
        await tx
          .insert(unsubscribes)
          .values({ mailbox: item.mailbox, recipient: item.recipient })
          .onConflictDoNothing();
      }
      return saved;
    });
  }

  async enqueue(
    product: string,
    actorId: string,
    input: z.infer<typeof outreachSendInput>,
  ) {
    const db = this.database.db;
    const { confirmed, ...mail } = input;
    if (mail.followupPlan && !confirmed)
      throw new ConflictException('自动跟进仅用于已人工确认的正式邀约');
    return db.transaction(async (tx) => {
      if (confirmed)
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${'creator-outreach:' + mail.recipient}, 0))`,
        );
      const condition = and(
        eq(messages.product, product),
        eq(messages.actorId, actorId),
        eq(messages.key, input.key),
      );
      const reuse = (existing: typeof messages.$inferSelect) => {
        if (
          existing.creatorId !== input.creatorId ||
          existing.recipient !== input.recipient ||
          existing.subject !== input.subject ||
          existing.body !== input.body ||
          !isDeepStrictEqual(
            existing.followupPlan,
            input.followupPlan ?? null,
          ) ||
          existing.creatorOutreach !== confirmed
        )
          throw new ConflictException('此请求标识已用于另一封邮件');
        return { id: existing.id, status: existing.status };
      };
      const [existing] = await tx.select().from(messages).where(condition);
      if (existing) return reuse(existing);
      const mailbox = this.address();
      if (!confirmed && !config.recipients.includes(input.recipient))
        throw new ConflictException('收件地址未获准用于 Gmail 试接');
      const [creator] = await tx
        .select({
          id: creators.id,
          engagement: creators.engagement,
          verification: creators.contactVerification,
        })
        .from(creators)
        .where(
          and(eq(creators.product, product), eq(creators.id, input.creatorId)),
        );
      if (!creator) throw new NotFoundException('创作者记录不存在');
      if (confirmed) {
        if (
          !config.creatorDailyLimit ||
          creator.engagement?.contact?.email !== mail.recipient
        )
          throw new ConflictException(
            '正式邀约需要启用额度并确认档案中的商务邮箱',
          );
        if (
          creator.verification?.email === mail.recipient &&
          (creator.verification.status === 'invalid' ||
            creator.verification.status === 'disposable')
        )
          throw new ConflictException('商务邮箱无效或是临时邮箱，请更新档案');
        const [suppression] = await tx
          .select({ recipient: unsubscribes.recipient })
          .from(unsubscribes)
          .where(eq(unsubscribes.recipient, mail.recipient))
          .limit(1);
        if (suppression) throw new ConflictException('此联系人已退订');
        const [previous] = await tx
          .select({ id: messages.id })
          .from(messages)
          .where(
            and(
              eq(messages.recipient, mail.recipient),
              eq(messages.creatorOutreach, true),
              isNull(messages.parentId),
            ),
          )
          .limit(1);
        if (previous) throw new ConflictException('此商务邮箱已有正式邀约记录');
      }
      const [row] = await tx
        .insert(messages)
        .values({
          ...mail,
          product,
          actorId,
          mailbox,
          creatorOutreach: confirmed,
        })
        .onConflictDoNothing({
          target: [messages.product, messages.actorId, messages.key],
        })
        .returning({ id: messages.id, status: messages.status });
      if (row) return row;
      const [duplicate] = await tx.select().from(messages).where(condition);
      return reuse(duplicate!);
    });
  }

  async followup(
    product: string,
    id: string,
    actorId: string,
    input: z.infer<typeof outreachFollowupInput>,
  ) {
    const sendAt = new Date(input.sendAt);
    const db = this.database.db;
    const [root] = await db
      .select()
      .from(messages)
      .where(and(eq(messages.product, product), eq(messages.id, id)));
    if (!root) throw new NotFoundException('邮件记录不存在');
    if (
      root.parentId ||
      root.status !== 'sent' ||
      !root.threadId ||
      !root.messageId ||
      root.mailbox !== this.address()
    )
      throw new ConflictException(
        '原信须已在当前试接邮箱发送，且有 Gmail 线程标识',
      );
    const target = and(
      eq(messages.parentId, id),
      eq(messages.followupStep, input.step),
    );
    const [existing] = await db.select().from(messages).where(target);
    if (existing) return { id: existing.id };
    if (root.followupPlan) throw new ConflictException('此邀约已安排自动跟进');
    if (input.step === 2) {
      const [first] = await db
        .select({ id: messages.id })
        .from(messages)
        .where(
          and(
            eq(messages.parentId, id),
            eq(messages.followupStep, 1),
            eq(messages.status, 'sent'),
          ),
        );
      if (!first)
        throw new ConflictException('首次跟进发送成功后才能安排第二次跟进');
    }
    const [reply] = await db
      .select({ id: replies.id })
      .from(replies)
      .where(eq(replies.rootId, id))
      .limit(1);
    if (reply) throw new ConflictException('原线程已收到回复');
    if (sendAt.getTime() <= Date.now())
      throw new ConflictException('跟进时间须晚于当前时间');
    const [row] = await db
      .insert(messages)
      .values({
        product,
        actorId,
        creatorId: root.creatorId,
        parentId: id,
        followupStep: input.step,
        mailbox: root.mailbox,
        recipient: root.recipient,
        creatorOutreach: root.creatorOutreach,
        subject: root.subject,
        body: input.body,
        sendAt,
      })
      .onConflictDoNothing({
        target: [messages.parentId, messages.followupStep],
      })
      .returning({ id: messages.id });
    if (row) return row;
    const [duplicate] = await db
      .select({ id: messages.id })
      .from(messages)
      .where(target);
    return duplicate!;
  }

  async unsubscribe(product: string, id: string) {
    const db = this.database.db;
    const [row] = await db
      .select()
      .from(messages)
      .where(and(eq(messages.product, product), eq(messages.id, id)));
    if (!row) throw new NotFoundException('邮件记录不存在');
    await db.transaction(async (tx) => {
      await tx
        .select()
        .from(mailboxes)
        .where(eq(mailboxes.address, row.mailbox))
        .for('update');
      await tx
        .insert(unsubscribes)
        .values({ mailbox: row.mailbox, recipient: row.recipient })
        .onConflictDoNothing();
    });
    return { unsubscribed: true };
  }

  async stopFollowups(product: string, id: string) {
    const db = this.database.db;
    const condition = and(eq(messages.product, product), eq(messages.id, id));
    return db.transaction(async (tx) => {
      const [root] = await tx.select().from(messages).where(condition);
      if (!root) throw new NotFoundException('邮件记录不存在');
      if (!root.followupPlan)
        throw new ConflictException('此邀约没有自动跟进计划');
      await tx
        .insert(mailboxes)
        .values({ address: root.mailbox })
        .onConflictDoNothing();
      await tx
        .select({ address: mailboxes.address })
        .from(mailboxes)
        .where(eq(mailboxes.address, root.mailbox))
        .for('update');
      await tx
        .update(messages)
        .set({ followupsStoppedAt: new Date() })
        .where(and(condition, isNull(messages.followupsStoppedAt)));
      await tx
        .update(messages)
        .set({
          status: 'stopped',
          error: '管理员已停止自动跟进',
          retryApproved: false,
        })
        .where(
          and(
            eq(messages.parentId, root.id),
            inArray(messages.status, ['queued', 'failed']),
          ),
        );
      await tx
        .update(messages)
        .set({ retryApproved: false })
        .where(
          and(eq(messages.parentId, root.id), eq(messages.status, 'uncertain')),
        );
      return { stopped: true };
    });
  }

  async retry(product: string, id: string) {
    const db = this.database.db;
    const [row] = await db
      .update(messages)
      .set({ retryApproved: true })
      .where(
        and(
          eq(messages.product, product),
          eq(messages.id, id),
          eq(messages.mailbox, this.address()),
          or(
            eq(messages.status, 'failed'),
            and(
              eq(messages.status, 'uncertain'),
              isNotNull(messages.checkedAt),
              lt(messages.attemptedAt, new Date(Date.now() - 120000)),
            ),
          ),
        ),
      )
      .returning({ id: messages.id });
    if (!row)
      throw new ConflictException(
        '当前邮件无法重试。发送结果未知时，请等待 Worker 核对 Gmail 已发送邮件',
      );
    return row;
  }
}
