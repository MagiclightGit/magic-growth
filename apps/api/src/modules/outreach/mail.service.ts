import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomInt, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
} from 'drizzle-orm';
import {
  auth,
  encryptMailboxCredentials,
  growth,
  outreach,
} from '@guangmo/database';
import {
  replyIntent,
  personalizeOutreach,
  personalTemplateInput,
  type PersonalTemplate,
  type RiskResolution,
  formatReplySubject,
  outreachMailConfig,
  pickRandomEasternSendTime,
  type GmailMailboxCreateInput,
  type GmailMailboxReplaceInput,
  type GmailMailboxUpdateInput,
  type MagicTattooTemplateId,
  type OutreachBatchSendInput,
  type OutreachBatchSendResult,
  type OutreachInboxDetail,
  type OutreachInboxItem,
  type OutreachMailbox,
  type OutreachMailboxItem,
  type OutreachProvider,
  type OutreachReplySendInput,
  type OutreachReplySendResult,
  type OutreachThreadItem,
  type ReplyCategory,
  type outreachFollowupInput,
  type outreachSendInput,
  youtubeEmailTarget,
} from '@guangmo/contracts';
import type { z } from 'zod';
import { env } from '../../config/env.js';
import { DatabaseService } from '../../platform/database.module.js';
import {
  listMagicTattooTemplates,
  pickMagicTattooTemplateId,
  renderMagicTattooTemplate,
} from './magictattoo-templates.js';

import {
  mailImageType,
  type MailFile,
  type AttachmentSync,
} from '@guangmo/contracts';
const { creators, mailboxes, messages, replies, unsubscribes, mailFiles } =
  outreach;
function fileList(incoming: boolean) {
  const condition = incoming
    ? sql`f.reply_id = outreach_replies.id`
    : sql`f.message_id = outreach_messages.id and f.reply_id is null`;
  return sql<
    MailFile[]
  >`(select coalesce(json_agg(json_build_object('id',f.id,'filename',f.filename,'size',f.size,'imageType',f.image_type,'available',f.content is not null) order by f.filename),'[]'::json) from ${mailFiles} f where ${condition})`;
}
const config = outreachMailConfig(process.env);
const syncState = sql<AttachmentSync | null>`${replies.attachmentSync} - 'actorId' - 'key' - 'at'`;

@Injectable()
export class MailService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
  ) {}

  async mailbox(showRecipients: boolean): Promise<OutreachMailbox> {
    const {
      addresses: resendAddresses,
      recipients,
      creatorDailyLimit: resendDailyLimit,
    } = config;
    const db = this.database.db;

    const [allRows, sentRows, queuedRows] = await Promise.all([
      db
        .select()
        .from(mailboxes)
        .where(
          resendAddresses.length
            ? or(
                inArray(mailboxes.address, resendAddresses),
                eq(mailboxes.provider, 'gmail'),
              )
            : eq(mailboxes.provider, 'gmail'),
        )
        .orderBy(desc(mailboxes.enabled), asc(mailboxes.address)),
      db
        .select({
          mailbox: messages.mailbox,
          count: sql<number>`count(*)::int`,
        })
        .from(messages)
        .where(
          and(
            eq(messages.creatorOutreach, true),
            sql`coalesce(${messages.sentAt}, ${messages.attemptedAt}) >= date_trunc('day', now(), 'Asia/Shanghai')`,
            inArray(messages.status, ['sent', 'sending', 'uncertain']),
          ),
        )
        .groupBy(messages.mailbox),
      db
        .select({
          mailbox: messages.mailbox,
          count: sql<number>`count(*)::int`,
        })
        .from(messages)
        .where(eq(messages.status, 'queued'))
        .groupBy(messages.mailbox),
    ]);

    const rowByAddress = new Map(allRows.map((row) => [row.address, row]));
    const sentMap = new Map(sentRows.map((row) => [row.mailbox, row.count]));
    const queuedMap = new Map(
      queuedRows.map((row) => [row.mailbox, row.count]),
    );

    const items: OutreachMailboxItem[] = [];
    const nowMs = Date.now();

    // 1. Resend addresses from env (Worker verifies RESEND_API_KEY and updates status)
    const resendConfigured =
      resendAddresses.length > 0 &&
      (recipients.length > 0 || resendDailyLimit > 0);
    for (const address of resendAddresses) {
      const row = rowByAddress.get(address);
      const stale =
        row?.status === 'connected' &&
        (!row.checkedAt || nowMs - row.checkedAt.getTime() > 120_000);
      const status: OutreachMailboxItem['status'] = !resendConfigured
        ? 'unconfigured'
        : !row
          ? 'pending'
          : row.status === 'failed'
            ? 'failed'
            : row.status === 'unconfigured'
              ? 'unconfigured'
              : !stale && row.status === 'connected'
                ? 'connected'
                : 'pending';
      items.push({
        address,
        provider: 'resend',
        displayName: row?.displayName ?? '',
        status,
        paused: row ? row.paused : true,
        enabled: true,
        dailyLimit: resendDailyLimit,
        sentToday: sentMap.get(address) ?? 0,
        queuedCount: queuedMap.get(address) ?? 0,
        error: row?.error ?? (stale ? 'Worker 最近未完成 Resend 检查' : null),
        checkedAt: row?.checkedAt?.toISOString() ?? null,
        replacedBy: null,
        managedInDb: false,
      });
    }

    // 2. DB-managed Gmail mailboxes
    for (const row of allRows) {
      if (row.provider !== 'gmail') continue;
      const stale =
        row.enabled &&
        row.status === 'connected' &&
        (!row.checkedAt || nowMs - row.checkedAt.getTime() > 180_000);
      const status: OutreachMailboxItem['status'] = !row.credentialsEncrypted
        ? 'unconfigured'
        : row.status === 'failed'
          ? 'failed'
          : row.status === 'unconfigured'
            ? 'unconfigured'
            : !stale && row.status === 'connected'
              ? 'connected'
              : 'pending';
      items.push({
        address: row.address,
        provider: 'gmail',
        displayName: row.displayName,
        status,
        paused: row.paused,
        enabled: row.enabled,
        dailyLimit: row.dailyLimit,
        sentToday: sentMap.get(row.address) ?? 0,
        queuedCount: queuedMap.get(row.address) ?? 0,
        error:
          row.error ?? (stale ? 'Worker 最近未完成 Google 邮箱检查' : null),
        checkedAt: row.checkedAt?.toISOString() ?? null,
        replacedBy: row.replacedBy,
        managedInDb: true,
      });
    }

    const enabledItems = items.filter((item) => item.enabled);
    const connectedItems = enabledItems.filter(
      (item) => item.status === 'connected',
    );
    const sendableItems = connectedItems.filter((item) => !item.paused);
    const failedItem = enabledItems.find((item) => item.status === 'failed');
    const pendingItem = enabledItems.find((item) => item.status === 'pending');

    const resendActive = items.some(
      (item) =>
        item.provider === 'resend' &&
        item.enabled &&
        item.status === 'connected' &&
        !item.paused,
    );
    const gmailActiveLimit = sendableItems
      .filter((item) => item.provider === 'gmail')
      .reduce((sum, item) => sum + item.dailyLimit, 0);
    const gmailConfiguredLimit = enabledItems
      .filter(
        (item) => item.provider === 'gmail' && item.status !== 'unconfigured',
      )
      .reduce((sum, item) => sum + item.dailyLimit, 0);

    const totalActiveDailyLimit =
      (resendActive ? resendDailyLimit : 0) + gmailActiveLimit;
    const totalConfiguredDailyLimit =
      (resendConfigured ? resendDailyLimit : 0) + gmailConfiguredLimit;

    const summaryAddresses = (
      sendableItems.length > 0 ? sendableItems : enabledItems
    ).map((item) => item.address);

    const status: OutreachMailbox['status'] =
      enabledItems.length === 0 ||
      enabledItems.every((item) => item.status === 'unconfigured')
        ? 'unconfigured'
        : connectedItems.length > 0
          ? 'connected'
          : failedItem
            ? 'failed'
            : pendingItem
              ? 'pending'
              : 'unconfigured';

    return {
      address: summaryAddresses[0] ?? null,
      gmailOAuthConfigured: Boolean(
        env.GMAIL_OAUTH_CLIENT_ID && env.GMAIL_OAUTH_CLIENT_SECRET,
      ),
      addresses: summaryAddresses,
      creatorDailyLimit:
        sendableItems.length > 0
          ? totalActiveDailyLimit
          : totalConfiguredDailyLimit,
      resendDailyLimit,
      recipients: showRecipients ? recipients : [],
      paused:
        connectedItems.length > 0
          ? sendableItems.length === 0
          : enabledItems.every((item) => item.paused),
      status,
      error: failedItem
        ? `${failedItem.address}：${failedItem.error ?? '连接失败'}`
        : status === 'unconfigured'
          ? '请配置 Resend 或添加 Google 应用专用密码发件箱'
          : null,
      mailboxes: items,
    };
  }

  async pause(paused: boolean, address?: string) {
    const db = this.database.db;
    if (address) {
      const normalized = address.trim().toLowerCase();
      if (config.addresses.includes(normalized)) {
        await db
          .insert(mailboxes)
          .values({ address: normalized, provider: 'resend', paused })
          .onConflictDoUpdate({
            target: mailboxes.address,
            set: { paused, updatedAt: new Date() },
          });
        return this.mailbox(true);
      }
      const [existing] = await db
        .select()
        .from(mailboxes)
        .where(
          and(
            eq(mailboxes.address, normalized),
            eq(mailboxes.provider, 'gmail'),
          ),
        );
      if (!existing) throw new NotFoundException('发件邮箱不存在');
      if (!paused && !existing.enabled) {
        throw new ConflictException(
          '已停用的邮箱不能恢复发信，请重新启用或替换',
        );
      }
      await db
        .update(mailboxes)
        .set({ paused, updatedAt: new Date() })
        .where(eq(mailboxes.address, normalized));
      return this.mailbox(true);
    }

    const state = await this.mailbox(false);
    const targets = state.mailboxes.filter(
      (item) => item.enabled && item.status !== 'unconfigured',
    );
    if (!targets.length || (!paused && state.status !== 'connected'))
      throw new ConflictException(
        '请先完成发件箱配置并等待至少一个邮箱连接通过',
      );
    for (const item of targets) {
      await db
        .insert(mailboxes)
        .values({ address: item.address, provider: item.provider, paused })
        .onConflictDoUpdate({
          target: mailboxes.address,
          set: { paused, updatedAt: new Date() },
        });
    }
    return this.mailbox(true);
  }

  async createGmailMailbox(input: GmailMailboxCreateInput) {
    return this.saveGmailMailbox(input, input);
  }

  async saveGmailMailbox(
    input: Pick<
      GmailMailboxCreateInput,
      'address' | 'displayName' | 'dailyLimit'
    >,
    credentials: Parameters<typeof encryptMailboxCredentials>[0],
  ) {
    if (config.addresses.includes(input.address)) {
      throw new ConflictException(
        '该地址已配置在 Resend 发件池中，不能重复添加',
      );
    }
    const encrypted = encryptMailboxCredentials(
      credentials,
      env.BETTER_AUTH_SECRET,
    );
    const now = new Date();
    await this.database.db
      .insert(mailboxes)
      .values({
        address: input.address,
        provider: 'gmail',
        displayName: input.displayName,
        dailyLimit: input.dailyLimit,
        enabled: true,
        paused: false,
        status: 'pending',
        error: null,
        replacedBy: null,
        credentialsEncrypted: encrypted,
        checkedAt: null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: mailboxes.address,
        set: {
          provider: 'gmail',
          displayName: input.displayName,
          dailyLimit: input.dailyLimit,
          status: 'pending',
          error: null,
          credentialsEncrypted: encrypted,
          checkedAt: null,
          updatedAt: now,
        },
      });
    return this.mailbox(true);
  }

  async updateGmailMailbox(address: string, input: GmailMailboxUpdateInput) {
    const normalized = address.trim().toLowerCase();
    const db = this.database.db;
    const [existing] = await db
      .select()
      .from(mailboxes)
      .where(
        and(eq(mailboxes.address, normalized), eq(mailboxes.provider, 'gmail')),
      );
    if (!existing) throw new NotFoundException('Google 发件邮箱不存在');

    const patch: Partial<typeof mailboxes.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (input.displayName !== undefined) patch.displayName = input.displayName;
    if (input.dailyLimit !== undefined) patch.dailyLimit = input.dailyLimit;
    if (input.paused !== undefined) patch.paused = input.paused;
    if (input.enabled !== undefined) {
      patch.enabled = input.enabled;
      if (!input.enabled) patch.paused = true;
    }
    if (input.appPassword) {
      patch.credentialsEncrypted = encryptMailboxCredentials(
        { appPassword: input.appPassword },
        env.BETTER_AUTH_SECRET,
      );
      patch.status = 'pending';
      patch.error = null;
      patch.checkedAt = null;
    }
    await db
      .update(mailboxes)
      .set(patch)
      .where(eq(mailboxes.address, normalized));
    return this.mailbox(true);
  }

  async replaceGmailMailbox(
    oldAddressRaw: string,
    input: GmailMailboxReplaceInput,
  ) {
    const oldAddress = oldAddressRaw.trim().toLowerCase();
    const newAddress = input.newAddress.trim().toLowerCase();
    if (oldAddress === newAddress) {
      throw new BadRequestException(
        '新邮箱地址不能与原邮箱相同，修改密码请使用编辑',
      );
    }
    if (config.addresses.includes(newAddress)) {
      throw new ConflictException('新地址已在 Resend 发件池中，请换一个地址');
    }
    const encrypted = encryptMailboxCredentials(
      { appPassword: input.appPassword },
      env.BETTER_AUTH_SECRET,
    );
    const now = new Date();
    const migratedCount = await this.database.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(mailboxes)
        .where(
          and(
            eq(mailboxes.address, oldAddress),
            eq(mailboxes.provider, 'gmail'),
          ),
        )
        .for('update');
      if (!existing) throw new NotFoundException('原 Google 发件邮箱不存在');

      await tx
        .update(mailboxes)
        .set({
          enabled: false,
          paused: true,
          replacedBy: newAddress,
          credentialsEncrypted: null,
          updatedAt: now,
        })
        .where(eq(mailboxes.address, oldAddress));

      await tx
        .insert(mailboxes)
        .values({
          address: newAddress,
          provider: 'gmail',
          displayName: input.displayName,
          dailyLimit: input.dailyLimit,
          enabled: true,
          paused: false,
          status: 'pending',
          error: null,
          replacedBy: null,
          credentialsEncrypted: encrypted,
          checkedAt: null,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: mailboxes.address,
          set: {
            provider: 'gmail',
            displayName: input.displayName,
            dailyLimit: input.dailyLimit,
            enabled: true,
            paused: false,
            status: 'pending',
            error: null,
            replacedBy: null,
            credentialsEncrypted: encrypted,
            checkedAt: null,
            updatedAt: now,
          },
        });

      if (!input.migrateQueued) return 0;
      const migrated = await tx
        .update(messages)
        .set({
          mailbox: newAddress,
          provider: 'gmail',
        })
        .where(
          and(
            eq(messages.mailbox, oldAddress),
            isNull(messages.parentId),
            eq(messages.status, 'queued'),
          ),
        )
        .returning({ id: messages.id });
      return migrated.length;
    });
    return {
      mailbox: await this.mailbox(true),
      migratedCount,
    };
  }

  async removeGmailMailbox(addressRaw: string, migrateQueued = true) {
    const address = addressRaw.trim().toLowerCase();
    const now = new Date();
    const result = await this.database.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(mailboxes)
        .where(
          and(eq(mailboxes.address, address), eq(mailboxes.provider, 'gmail')),
        )
        .for('update');
      if (!existing) throw new NotFoundException('Google 发件邮箱不存在');

      let migratedCount = 0;
      if (migrateQueued) {
        const [fallback] = await tx
          .select({
            address: mailboxes.address,
            provider: mailboxes.provider,
          })
          .from(mailboxes)
          .where(
            and(
              eq(mailboxes.enabled, true),
              eq(mailboxes.paused, false),
              eq(mailboxes.status, 'connected'),
              sql`${mailboxes.address} <> ${address}`,
            ),
          )
          .limit(1);
        if (fallback) {
          const migrated = await tx
            .update(messages)
            .set({
              mailbox: fallback.address,
              provider: fallback.provider,
            })
            .where(
              and(
                eq(messages.mailbox, address),
                isNull(messages.parentId),
                eq(messages.status, 'queued'),
              ),
            )
            .returning({ id: messages.id });
          migratedCount = migrated.length;
        }
      }

      const [hasHistory] = await tx
        .select({ id: messages.id })
        .from(messages)
        .where(eq(messages.mailbox, address))
        .limit(1);

      if (hasHistory) {
        await tx
          .update(mailboxes)
          .set({
            enabled: false,
            paused: true,
            credentialsEncrypted: null,
            updatedAt: now,
          })
          .where(eq(mailboxes.address, address));
        return { deleted: false, migratedCount };
      }
      await tx.delete(mailboxes).where(eq(mailboxes.address, address));
      return { deleted: true, migratedCount };
    });
    return {
      mailbox: await this.mailbox(true),
      ...result,
    };
  }

  async list(product: string, creatorId: string) {
    const db = this.database.db;
    const [creator] = await db
      .select()
      .from(creators)
      .where(and(eq(creators.product, product), eq(creators.id, creatorId)));
    if (!creator) throw new NotFoundException('创作者记录不存在');
    const rows = await db
      .select({
        ...getTableColumns(messages),
        attachments: fileList(false),
        unsubscribed: sql<boolean>`exists (select 1 from outreach_unsubscribes u where u.recipient = outreach_messages.recipient)`,
      })
      .from(messages)
      .where(
        and(eq(messages.product, product), eq(messages.creatorId, creatorId)),
      )
      .orderBy(asc(messages.createdAt));
    const messageReplies = await db
      .select({
        original: replies.original,
        attachments: fileList(true),
        attachmentSync: syncState,
        id: replies.id,
        rootId: replies.rootId,
        sender: replies.sender,
        body: replies.body,
        resolution: replies.resolution,
        unsubscribed: sql<boolean>`exists (select 1 from outreach_unsubscribes u where u.recipient = outreach_replies.sender)`,
        intentText: sql<string>`coalesce(nullif(${replies.original}->>'text',''),${replies.body})`,
        subject: sql<
          string | null
        >`nullif(${replies.original}->>'subject', '')`,
        category: replies.category,
        ownerName: auth.user.name,
        receivedAt: replies.receivedAt,
      })
      .from(replies)
      .innerJoin(messages, eq(replies.rootId, messages.id))
      .leftJoin(auth.user, eq(auth.user.id, replies.ownerId))
      .where(
        and(eq(messages.product, product), eq(messages.creatorId, creatorId)),
      )
      .orderBy(asc(replies.receivedAt));
    const contact = creator.engagement?.contact?.email || creator.email;
    const [suppression] = contact
      ? await db
          .select({ recipient: unsubscribes.recipient })
          .from(unsubscribes)
          .where(eq(unsubscribes.recipient, contact))
          .limit(1)
      : [];
    return {
      creator: { ...creator, unsubscribed: Boolean(suppression) },
      messages: rows.map(
        ({
          attachments,
          id,
          creatorId,
          parentId,
          replyToReplyId,
          followupStep,
          followupPlan,
          followupsStoppedAt,
          mailbox,
          recipient,
          unsubscribed,
          subject,
          body,
          status,
          error,
          sendAt,
          gmailId,
          provider,
          resendId,
          templateId,
          threadId,
          sentAt,
          checkedAt,
        }) => ({
          attachments,
          id,
          creatorId,
          parentId,
          replyToReplyId,
          followupStep,
          automaticFollowups: followupPlan !== null,
          followupsStoppedAt,
          mailbox,
          recipient,
          unsubscribed,
          subject,
          body,
          status,
          error,
          sendAt,
          gmailId,
          provider,
          resendId,
          templateId,
          threadId,
          sentAt,
          checkedAt,
        }),
      ),
      replies: messageReplies.map(({ intentText, ...r }) => ({
        ...r,
        intent: replyIntent(intentText),
      })),
    };
  }

  async today(product: string, actorId: string) {
    const since = sql`date_trunc('day', now(), 'Asia/Shanghai')`;
    const dailyEmailGoal =
      product === 'MagicTattoo'
        ? youtubeEmailTarget(process.env.YOUTUBE_DISCOVERY_EMAIL_TARGET)
        : 0;
    const hasContactExpr = sql`coalesce(nullif(${creators.engagement}->'contact'->>'email', ''), nullif(${creators.email}, '')) is not null`;
    const contactedExpr = sql`exists (
      select 1 from ${messages} m
      where m.product = ${creators.product}
        and m.creator_id = ${creators.id}
        and m.creator_outreach = true
        and m.parent_id is null
        and m.status in ('queued', 'sending', 'sent', 'uncertain')
    )`;
    const { rows } = await this.database.db.execute<{
      newCreators: number;
      newCreatorsWithEmail: number;
      dailyEmailGoal: number;
      readyToSend: number;
      missingEmail: number;
      sent: number;
      inbound: number;
      interested: number;
      agreements: number;
      personalDecisions: number;
      failedRuns: number;
    }>(sql`
      select
        (select count(*)::int from ${creators} where product = ${product} and deleted_at is null and created_at >= ${since}) as "newCreators",
        (select count(*)::int from ${creators} where product = ${product} and deleted_at is null and ${hasContactExpr} and created_at >= ${since}) as "newCreatorsWithEmail",
        ${
          dailyEmailGoal > 0
            ? sql`${dailyEmailGoal}::int`
            : sql`coalesce((select sum((settings->>'limit')::int)::int from ${outreach.discoveryRules} where product = ${product} and (settings->>'enabled')::boolean = true), 0)`
        } as "dailyEmailGoal",
        (select count(*)::int from ${creators} where product = ${product} and deleted_at is null and ${hasContactExpr} and not (${contactedExpr})) as "readyToSend",
        (select count(*)::int from ${creators} where product = ${product} and deleted_at is null and not (${hasContactExpr})) as "missingEmail",
        (select count(*)::int from ${messages} where product = ${product} and sent_at >= ${since}) as "sent",
        (select count(*)::int from ${replies} inner join ${messages} on ${messages.id} = ${replies.rootId}
          where ${messages.product} = ${product} and ${replies.receivedAt} >= ${since}) as "inbound",
        (select count(distinct ${messages.creatorId})::int from ${replies} inner join ${messages} on ${messages.id} = ${replies.rootId}
          where ${messages.product} = ${product} and ${replies.category} = '有意向' and ${replies.receivedAt} >= ${since}) as "interested",
        (select count(*)::int from ${creators} where product = ${product} and deleted_at is null and engagement->'cooperation'->>'stage' = '已达成') as "agreements",
        (select count(*)::int from ${replies} inner join ${messages} on ${messages.id} = ${replies.rootId}
          where ${messages.product} = ${product} and ${replies.ownerId} = ${actorId}
          and (${replies.category} is null or ${replies.category} = '不确定')) as "personalDecisions",
        (select count(*)::int from ${outreach.discoveryRuns} where product = ${product} and status = 'failed' and finished_at >= ${since}) as "failedRuns"
    `);
    return rows[0];
  }

  async inbox(
    product: string,
    before?: string,
    decisionOwner?: string,
  ): Promise<OutreachInboxItem[]> {
    const db = this.database.db;
    const rows = await db
      .select({
        id: replies.id,
        rootId: replies.rootId,
        creatorId: messages.creatorId,
        creatorName: creators.name,
        creatorType: creators.creatorType,
        country: creators.country,
        provider: messages.provider,
        mailbox: messages.mailbox,
        sender: replies.sender,
        subject: sql<string>`coalesce(nullif(${replies.original}->>'subject', ''), ${messages.subject})`,
        receivedAt: replies.receivedAt,
        excerpt: sql<string>`left(${replies.body}, 240)`,
        resolution: replies.resolution,
        intentText: sql<string>`coalesce(nullif(${replies.original}->>'text',''),${replies.body})`,
        category: replies.category,
        ownerId: replies.ownerId,
        ownerName: auth.user.name,
        unsubscribed: sql<boolean>`exists (select 1 from outreach_unsubscribes u where u.recipient = outreach_replies.sender)`,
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

    if (!rows.length) return [];

    const rootIds = [...new Set(rows.map((row) => row.rootId))];
    const outboundReplies = await db
      .select({
        id: messages.id,
        parentId: messages.parentId,
        replyToReplyId: messages.replyToReplyId,
        status: messages.status,
        sendAt: messages.sendAt,
        sentAt: messages.sentAt,
        createdAt: messages.createdAt,
        error: messages.error,
      })
      .from(messages)
      .where(
        and(
          eq(messages.product, product),
          inArray(messages.parentId, rootIds),
          isNotNull(messages.replyToReplyId),
        ),
      )
      .orderBy(desc(messages.createdAt), desc(messages.id));

    return rows.map(({ intentText, ...row }) => {
      const matching = outboundReplies.filter(
        (item) =>
          item.status !== 'stopped' &&
          (item.replyToReplyId === row.id ||
            (item.parentId === row.rootId &&
              item.createdAt.getTime() >= row.receivedAt.getTime())),
      );
      const latest = matching[0] ?? null;
      return {
        ...row,
        receivedAt: row.receivedAt.toISOString(),
        intent: replyIntent(intentText),
        replyCount: matching.length,
        latestOperatorReply: latest
          ? {
              id: latest.id,
              status: latest.status,
              sendAt: latest.sendAt.toISOString(),
              sentAt: latest.sentAt ? latest.sentAt.toISOString() : null,
              error: latest.error,
            }
          : null,
      };
    });
  }

  async replyPreview(
    product: string,
    id: string,
  ): Promise<OutreachInboxDetail> {
    const db = this.database.db;
    const [reply] = await db
      .select({
        id: replies.id,
        rootId: replies.rootId,
        creatorId: messages.creatorId,
        creatorName: creators.name,
        creatorType: creators.creatorType,
        country: creators.country,
        creatorDeletedAt: creators.deletedAt,
        provider: messages.provider,
        mailbox: messages.mailbox,
        sender: replies.sender,
        recipient: messages.mailbox,
        occurredAt: replies.receivedAt,
        original: replies.original,
        savedExcerpt: replies.body,
        category: replies.category,
        ownerId: replies.ownerId,
        ownerName: auth.user.name,
        rootSubject: messages.subject,
        rootBody: messages.body,
        rootRecipient: messages.recipient,
        rootSentAt: messages.sentAt,
        unsubscribed: sql<boolean>`exists (select 1 from outreach_unsubscribes u where u.recipient = outreach_replies.sender)`,
      })
      .from(replies)
      .innerJoin(messages, eq(messages.id, replies.rootId))
      .innerJoin(
        creators,
        and(eq(creators.id, messages.creatorId), eq(creators.product, product)),
      )
      .leftJoin(auth.user, eq(auth.user.id, replies.ownerId))
      .where(and(eq(replies.id, id), eq(messages.product, product)));
    if (!reply) throw new NotFoundException('回信不存在');

    const [mailboxRow] = await db
      .select({
        provider: mailboxes.provider,
        enabled: mailboxes.enabled,
        paused: mailboxes.paused,
        status: mailboxes.status,
        error: mailboxes.error,
      })
      .from(mailboxes)
      .where(eq(mailboxes.address, reply.mailbox))
      .limit(1);

    const mailboxAvailable =
      !reply.creatorDeletedAt &&
      (reply.provider === 'resend'
        ? config.addresses.includes(reply.mailbox) &&
          (!mailboxRow || mailboxRow.enabled)
        : Boolean(
            mailboxRow && mailboxRow.provider === 'gmail' && mailboxRow.enabled,
          ));
    const mailboxPaused = Boolean(mailboxRow?.paused);
    const mailboxError = reply.creatorDeletedAt
      ? '创作者已从资源库删除，无法继续回复'
      : !mailboxAvailable
        ? '原发件邮箱已停用或不在当前发件池中'
        : mailboxPaused
          ? '原发件邮箱已暂停，请在顶部恢复后再回复'
          : mailboxRow?.status === 'failed'
            ? (mailboxRow.error ?? '原发件邮箱连接异常，请检查状态')
            : null;

    const [threadReplies, threadMessages] = await Promise.all([
      db
        .select({
          attachments: fileList(true),
          attachmentSync: syncState,
          id: replies.id,
          sender: replies.sender,
          body: replies.body,
          resolution: replies.resolution,
          unsubscribed: sql<boolean>`exists (select 1 from outreach_unsubscribes u where u.recipient = outreach_replies.sender)`,
          original: replies.original,
          receivedAt: replies.receivedAt,
          category: replies.category,
          ownerId: replies.ownerId,
          ownerName: auth.user.name,
        })
        .from(replies)
        .leftJoin(auth.user, eq(auth.user.id, replies.ownerId))
        .where(eq(replies.rootId, reply.rootId))
        .orderBy(asc(replies.receivedAt), asc(replies.id)),
      db
        .select({
          id: messages.id,
          attachments: fileList(false),
          replyToReplyId: messages.replyToReplyId,
          mailbox: messages.mailbox,
          recipient: messages.recipient,
          subject: messages.subject,
          body: messages.body,
          status: messages.status,
          error: messages.error,
          sendAt: messages.sendAt,
          sentAt: messages.sentAt,
          createdAt: messages.createdAt,
          actorName: auth.user.name,
        })
        .from(messages)
        .leftJoin(auth.user, eq(auth.user.id, messages.actorId))
        .where(
          and(
            eq(messages.product, product),
            eq(messages.parentId, reply.rootId),
          ),
        )
        .orderBy(asc(messages.createdAt), asc(messages.id)),
    ]);

    const items: OutreachThreadItem[] = [
      ...threadReplies.map((item) => ({
        attachmentSync: item.attachmentSync,
        attachments: item.attachments,
        kind: 'inbound' as const,
        intent: replyIntent(item.original?.text || item.body),
        resolution: item.resolution,
        unsubscribed: item.unsubscribed,
        id: item.id,
        sender: item.sender,
        recipient: reply.mailbox,
        subject: item.original?.subject || reply.rootSubject,
        body: item.body,
        original: item.original,
        at: item.receivedAt.toISOString(),
        category: item.category,
        ownerId: item.ownerId,
        ownerName: item.ownerName,
      })),
      ...threadMessages.map((item) => ({
        attachments: item.attachments,
        kind: item.replyToReplyId
          ? ('outbound_reply' as const)
          : ('outbound_followup' as const),
        id: item.id,
        replyToReplyId: item.replyToReplyId,
        mailbox: item.mailbox,
        recipient: item.recipient,
        subject: item.subject,
        body: item.body,
        status: item.status,
        error: item.error,
        at: (item.sentAt ?? item.createdAt).toISOString(),
        sendAt: item.sendAt.toISOString(),
        sentAt: item.sentAt ? item.sentAt.toISOString() : null,
        actorName: item.actorName,
      })),
    ].sort((a, b) => a.at.localeCompare(b.at));

    return {
      id: reply.id,
      rootId: reply.rootId,
      creatorId: reply.creatorId,
      creatorName: reply.creatorName,
      creatorType: reply.creatorType,
      country: reply.country,
      provider: reply.provider,
      mailbox: reply.mailbox,
      sender: reply.sender,
      recipient: reply.recipient,
      occurredAt: reply.occurredAt.toISOString(),
      original: reply.original,
      attachments: items.find(
        (item) => item.kind === 'inbound' && item.id === reply.id,
      )?.attachments,
      savedExcerpt: reply.savedExcerpt,
      category: reply.category,
      ownerId: reply.ownerId,
      ownerName: reply.ownerName,
      unsubscribed: reply.unsubscribed,
      mailboxAvailable,
      mailboxPaused,
      mailboxError,
      rootSubject: reply.rootSubject,
      defaultReplySubject: formatReplySubject(
        reply.original?.subject || reply.rootSubject,
      ),
      thread: {
        root: {
          id: reply.rootId,
          mailbox: reply.mailbox,
          recipient: reply.rootRecipient,
          subject: reply.rootSubject,
          body: reply.rootBody,
          sentAt: reply.rootSentAt ? reply.rootSentAt.toISOString() : null,
        },
        items,
      },
    };
  }

  async syncAttachments(product: string, id: string, actorId: string) {
    return this.database.db.transaction(async (tx) => {
      const [reply] = await tx
        .select({ sync: replies.attachmentSync })
        .from(replies)
        .innerJoin(messages, eq(messages.id, replies.rootId))
        .where(and(eq(messages.product, product), eq(replies.id, id)))
        .for('update', { of: replies });
      if (!reply) throw new NotFoundException('来信不存在');
      const state = reply.sync;
      if (state && (state.status === 'queued' || state.status === 'running'))
        return { message: state.message };
      if (state && Date.now() - state.at < 10000)
        throw new ConflictException('请稍后再同步');
      const message = '已加入附件同步队列';
      await tx
        .update(replies)
        .set({
          attachmentSync: {
            status: 'queued',
            message,
            actorId,
            at: Date.now(),
            key: randomUUID(),
          },
        })
        .where(eq(replies.id, id));
      return { message };
    });
  }

  async attachment(product: string, id: string) {
    const [file] = await this.database.db
      .select({
        content: mailFiles.content,
        filename: mailFiles.filename,
        imageType: mailFiles.imageType,
      })
      .from(mailFiles)
      .innerJoin(messages, eq(messages.id, mailFiles.messageId))
      .where(and(eq(messages.product, product), eq(mailFiles.id, id)));
    if (!file?.content) throw new NotFoundException('附件不可用');
    return { ...file, content: Buffer.from(file.content, 'base64') };
  }
  async replyToInbox(
    product: string,
    id: string,
    actorId: string,
    input: OutreachReplySendInput,
  ): Promise<OutreachReplySendResult> {
    const db = this.database.db;
    return db.transaction(async (tx) => {
      const [existing] = await tx
        .select({
          id: messages.id,
          status: messages.status,
          subject: messages.subject,
          mailbox: messages.mailbox,
          recipient: messages.recipient,
        })
        .from(messages)
        .where(
          and(
            eq(messages.product, product),
            eq(messages.actorId, actorId),
            eq(messages.key, input.key),
          ),
        )
        .limit(1);
      if (existing) return existing;

      const [target] = await tx
        .select({
          replyId: replies.id,
          rootId: replies.rootId,
          sender: replies.sender,
          original: replies.original,
          ownerId: replies.ownerId,
          creatorId: messages.creatorId,
          provider: messages.provider,
          mailbox: messages.mailbox,
          rootStatus: messages.status,
          rootSubject: messages.subject,
          creatorDeletedAt: creators.deletedAt,
        })
        .from(replies)
        .innerJoin(messages, eq(messages.id, replies.rootId))
        .innerJoin(
          creators,
          and(
            eq(creators.id, messages.creatorId),
            eq(creators.product, product),
          ),
        )
        .where(and(eq(replies.id, id), eq(messages.product, product)))
        .for('update', { of: replies });
      if (!target) throw new NotFoundException('回信不存在');
      if (target.creatorDeletedAt) {
        throw new ConflictException('创作者已从资源库删除，无法继续回复');
      }
      if (target.rootStatus !== 'sent') {
        throw new ConflictException('原邀约邮件尚未发送完成，无法同线程回复');
      }

      const [optOut] = await tx
        .select({ recipient: unsubscribes.recipient })
        .from(unsubscribes)
        .where(eq(unsubscribes.recipient, target.sender))
        .limit(1);
      if (optOut) {
        throw new ConflictException('此联系人已退订，无法再发送回复');
      }

      const [mailboxRow] = await tx
        .select()
        .from(mailboxes)
        .where(eq(mailboxes.address, target.mailbox))
        .limit(1);
      if (target.provider === 'resend') {
        if (!config.addresses.includes(target.mailbox)) {
          throw new ConflictException('原 Resend 发件地址已不在当前发件池中');
        }
        if (mailboxRow?.paused) {
          throw new ConflictException('原发件箱已暂停，请先恢复后再回复');
        }
      } else {
        if (
          !mailboxRow ||
          mailboxRow.provider !== 'gmail' ||
          !mailboxRow.enabled
        ) {
          throw new ConflictException('原 Google 发件箱已停用或不存在');
        }
        if (mailboxRow.paused) {
          throw new ConflictException('原发件箱已暂停，请先恢复后再回复');
        }
      }

      if (!target.ownerId) {
        await tx
          .update(replies)
          .set({ ownerId: actorId })
          .where(and(eq(replies.id, target.replyId), isNull(replies.ownerId)));
      }

      const subject = formatReplySubject(
        input.subject?.trim() || target.original?.subject || target.rootSubject,
      );

      const [created] = await tx
        .insert(messages)
        .values({
          product,
          actorId,
          key: input.key,
          creatorId: target.creatorId,
          parentId: target.rootId,
          replyToReplyId: target.replyId,
          followupStep: 1,
          mailbox: target.mailbox,
          provider: target.provider,
          recipient: target.sender,
          creatorOutreach: true,
          subject,
          body: input.body,
          sendAt: new Date(),
        })
        .onConflictDoNothing({
          target: [messages.product, messages.actorId, messages.key],
        })
        .returning({
          id: messages.id,
          status: messages.status,
          subject: messages.subject,
          mailbox: messages.mailbox,
          recipient: messages.recipient,
        });

      if (created && input.attachments?.length)
        await tx.insert(mailFiles).values(
          input.attachments.map((file) => ({
            ...file,
            messageId: created.id,
            size: Buffer.byteLength(file.content, 'base64'),
            imageType: mailImageType(file.content),
          })),
        );
      const saved =
        created ??
        (
          await tx
            .select({
              id: messages.id,
              status: messages.status,
              subject: messages.subject,
              mailbox: messages.mailbox,
              recipient: messages.recipient,
            })
            .from(messages)
            .where(
              and(
                eq(messages.product, product),
                eq(messages.actorId, actorId),
                eq(messages.key, input.key),
              ),
            )
            .limit(1)
        )[0]!;

      if (created) {
        await tx.insert(growth.auditLog).values({
          actorId,
          objectId: saved.id,
          action: 'outreach.reply.send',
          details: {
            product,
            replyId: target.replyId,
            rootId: target.rootId,
            mailbox: target.mailbox,
            recipient: target.sender,
          },
        });
      }

      return saved;
    });
  }

  async sentMailPreview(product: string, id: string) {
    const [mail] = await this.database.db
      .select({
        sender: messages.mailbox,
        recipient: messages.recipient,
        occurredAt: messages.sentAt,
        subject: messages.subject,
        text: messages.body,
        html: messages.htmlBody,
      })
      .from(messages)
      .where(
        and(
          eq(messages.product, product),
          eq(messages.id, id),
          eq(messages.status, 'sent'),
          eq(messages.creatorOutreach, true),
          isNull(messages.parentId),
        ),
      );
    if (!mail) throw new NotFoundException('已发送的首封邮件不存在');
    const { subject, text, html, ...metadata } = mail;
    return {
      ...metadata,
      original: { subject, text, html, truncated: false },
      savedExcerpt: '',
    };
  }

  async resolveRisk(
    product: string,
    id: string,
    actor: { id: string; name: string },
    input: Pick<RiskResolution, 'result' | 'note'>,
  ) {
    return this.database.db.transaction(async (tx) => {
      const [item] = await tx
        .select({
          resolution: replies.resolution,
          sender: replies.sender,
          body: replies.body,
          original: replies.original,
        })
        .from(replies)
        .innerJoin(messages, eq(messages.id, replies.rootId))
        .where(and(eq(messages.product, product), eq(replies.id, id)))
        .for('update', { of: replies });
      if (!item) throw new NotFoundException('回信不存在');
      if (item.resolution)
        throw new ConflictException('此回信已处理，请刷新查看记录');
      const intent = replyIntent(item.original?.text || item.body);
      if (!intent.complaint && !intent.removal)
        throw new BadRequestException('没有待核查的投诉或移除请求');
      if (input.result === '已退订并移除营销名单') {
        const [blocked] = await tx
          .select({ recipient: unsubscribes.recipient })
          .from(unsubscribes)
          .where(eq(unsubscribes.recipient, item.sender))
          .limit(1)
          .for('share');
        if (!blocked) throw new ConflictException('请先为回信地址登记退订');
      }
      const resolution = {
        ...input,
        actorId: actor.id,
        actorName: actor.name,
        at: new Date().toISOString(),
      };
      await tx.update(replies).set({ resolution }).where(eq(replies.id, id));
      return resolution;
    });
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
          recipient: replies.sender,
          mailbox: messages.mailbox,
        })
        .from(replies)
        .innerJoin(messages, eq(messages.id, replies.rootId))
        .where(and(eq(replies.id, id), eq(messages.product, product)))
        .for('update', { of: replies });
      if (!item) throw new NotFoundException('回信不存在');
      if (item.ownerId && item.ownerId !== actorId)
        throw new ConflictException('回信已由其他成员接手');
      const [saved] = await tx
        .update(replies)
        .set(
          category
            ? item.ownerId
              ? { category }
              : { ownerId: actorId, category }
            : { ownerId: actorId },
        )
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

  async personalTemplate(product: string, actorId: string) {
    const table = outreach.personalTemplates;
    const [saved] = await this.database.db
      .select({
        subject: table.subject,
        body: table.body,
        revision: table.revision,
      })
      .from(table)
      .where(and(eq(table.product, product), eq(table.actorId, actorId)));
    return {
      saved: saved ?? null,
      sources:
        product.toLowerCase() === 'magictattoo'
          ? listMagicTattooTemplates('{{name}}').map(
              ({ id, name, subject, body }) => ({ id, name, subject, body }),
            )
          : [],
    };
  }
  async savePersonalTemplate(
    product: string,
    actorId: string,
    { revision, subject, body }: PersonalTemplate,
  ) {
    const table = outreach.personalTemplates;
    const values = { subject, body, revision: revision + 1 };
    const result =
      revision === 0
        ? await this.database.db
            .insert(table)
            .values({ product, actorId, ...values })
            .onConflictDoNothing()
        : await this.database.db
            .update(table)
            .set(values)
            .where(
              and(
                eq(table.product, product),
                eq(table.actorId, actorId),
                eq(table.revision, revision),
              ),
            );
    if (!result.rowCount)
      throw new ConflictException(
        '模板已在其他页面修改，请复制当前内容后重新加载',
      );
    return values;
  }
  async listTemplates(product: string, creatorId?: string, key?: string) {
    if (product.toLowerCase() !== 'magictattoo')
      throw new NotFoundException('当前产品没有邮件模板');
    let name = '';
    if (creatorId) {
      const [creator] = await this.database.db
        .select({ name: creators.name })
        .from(creators)
        .where(
          and(
            eq(creators.product, product),
            eq(creators.id, creatorId),
            isNull(creators.deletedAt),
          ),
        );
      if (!creator) throw new NotFoundException('创作者记录不存在');
      name = creator.name;
    }
    return {
      randomTemplateId: key
        ? pickMagicTattooTemplateId(key)
        : ('partnership' as MagicTattooTemplateId),
      templates: listMagicTattooTemplates(name),
    };
  }

  async previewTemplate(
    product: string,
    creatorId: string,
    key: string,
    templateId?: MagicTattooTemplateId,
  ) {
    if (product.toLowerCase() !== 'magictattoo')
      throw new NotFoundException('当前产品没有随机邮件模板');
    const [creator] = await this.database.db
      .select({ name: creators.name })
      .from(creators)
      .where(
        and(
          eq(creators.product, product),
          eq(creators.id, creatorId),
          isNull(creators.deletedAt),
        ),
      );
    if (!creator) throw new NotFoundException('创作者记录不存在');
    return renderMagicTattooTemplate(key, creator.name, templateId);
  }

  async enqueue(
    product: string,
    actorId: string,
    input: z.infer<typeof outreachSendInput>,
  ) {
    const db = this.database.db;
    const {
      confirmed,
      scheduleMode,
      mailbox: preferredMailbox,
      templatePool,
      templateId,
      ...mail
    } = input;
    const useMagicTattooTemplate = Boolean(templatePool || templateId);
    if (useMagicTattooTemplate && product.toLowerCase() !== 'magictattoo')
      throw new ConflictException('当前产品没有邮件模板');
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
          !!existing.templateId !== useMagicTattooTemplate ||
          (templateId && existing.templateId !== templateId) ||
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

      // Build eligible sendable mailboxes (Resend + DB-managed Gmail)
      const [dbMailboxes, sentTodayRows] = await Promise.all([
        tx
          .select()
          .from(mailboxes)
          .where(
            config.addresses.length
              ? or(
                  inArray(mailboxes.address, config.addresses),
                  and(
                    eq(mailboxes.provider, 'gmail'),
                    eq(mailboxes.enabled, true),
                  ),
                )
              : and(
                  eq(mailboxes.provider, 'gmail'),
                  eq(mailboxes.enabled, true),
                ),
          ),
        tx
          .select({
            mailbox: messages.mailbox,
            count: sql<number>`count(*)::int`,
          })
          .from(messages)
          .where(
            and(
              eq(messages.creatorOutreach, true),
              or(
                and(
                  eq(messages.status, 'queued'),
                  sql`${messages.sendAt} < date_trunc('day', now(), 'Asia/Shanghai') + interval '24 hours'`,
                ),
                and(
                  inArray(messages.status, ['sent', 'sending', 'uncertain']),
                  sql`coalesce(${messages.sentAt}, ${messages.attemptedAt}) >= date_trunc('day', now(), 'Asia/Shanghai')`,
                ),
              ),
            ),
          )
          .groupBy(messages.mailbox),
      ]);

      const dbRowByAddr = new Map(dbMailboxes.map((r) => [r.address, r]));
      const loadByAddr = new Map(
        sentTodayRows.map((r) => [r.mailbox, r.count]),
      );

      type CandidateMailbox = {
        address: string;
        provider: OutreachProvider;
        limit: number;
      };
      const candidates: CandidateMailbox[] = [];

      if (
        config.addresses.length &&
        (confirmed
          ? config.creatorDailyLimit > 0
          : config.recipients.length > 0)
      ) {
        const perResendLimit = Math.max(
          1,
          Math.ceil(config.creatorDailyLimit / config.addresses.length),
        );
        for (const addr of config.addresses) {
          const row = dbRowByAddr.get(addr);
          if (row && row.status === 'connected' && !row.paused) {
            candidates.push({
              address: addr,
              provider: 'resend',
              limit: perResendLimit,
            });
          }
        }
      }

      for (const row of dbMailboxes) {
        if (
          row.provider === 'gmail' &&
          row.enabled &&
          !row.paused &&
          row.status === 'connected' &&
          row.credentialsEncrypted &&
          (confirmed ? row.dailyLimit > 0 : true)
        ) {
          candidates.push({
            address: row.address,
            provider: 'gmail',
            limit: Math.max(1, row.dailyLimit),
          });
        }
      }

      if (!candidates.length) {
        throw new ServiceUnavailableException(
          confirmed
            ? '当前没有已连通且未暂停的正式发件邮箱，请先在顶部发件池配置并恢复发信'
            : '当前没有已连通且未暂停的发件邮箱可用于测试发信',
        );
      }

      let chosen: CandidateMailbox;
      if (preferredMailbox) {
        const matched = candidates.find((c) => c.address === preferredMailbox);
        if (!matched) {
          throw new ConflictException(
            '所选发件邮箱暂不可用，请检查连接与暂停状态或切换自动分配',
          );
        }
        chosen = matched;
      } else {
        const resendLoad = config.addresses.reduce(
          (sum, address) => sum + (loadByAddr.get(address) ?? 0),
          0,
        );
        const scored = candidates.map((candidate) => ({
          ...candidate,
          ratio:
            candidate.provider === 'resend'
              ? resendLoad / Math.max(1, config.creatorDailyLimit)
              : (loadByAddr.get(candidate.address) ?? 0) / candidate.limit,
        }));
        const minRatio = Math.min(...scored.map((s) => s.ratio));
        const tied = scored.filter((s) => Math.abs(s.ratio - minRatio) < 0.001);
        chosen = tied[randomInt(tied.length)]!;
      }

      if (!confirmed && !config.recipients.includes(input.recipient))
        throw new ConflictException('收件地址未获准用于试发');

      const [creator] = await tx
        .select({
          id: creators.id,
          name: creators.name,
          engagement: creators.engagement,
          verification: creators.contactVerification,
        })
        .from(creators)
        .where(
          and(
            eq(creators.product, product),
            eq(creators.id, input.creatorId),
            isNull(creators.deletedAt),
          ),
        )
        .for('share');
      if (!creator) throw new NotFoundException('创作者记录不存在');
      const template = useMagicTattooTemplate
        ? renderMagicTattooTemplate(input.key, creator.name, templateId)
        : undefined;
      if (
        template &&
        (template.subject !== mail.subject || template.body !== mail.body)
      )
        throw new ConflictException('模板预览已变化，请重新打开发信表单');
      if (confirmed) {
        if (creator.engagement?.contact?.email !== mail.recipient)
          throw new ConflictException('正式邀约需要确认创作者档案中的商务邮箱');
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
          .select({ id: messages.id, status: messages.status })
          .from(messages)
          .where(
            and(
              eq(messages.recipient, mail.recipient),
              eq(messages.creatorOutreach, true),
              isNull(messages.parentId),
              inArray(messages.status, [
                'queued',
                'sending',
                'sent',
                'uncertain',
              ]),
            ),
          )
          .limit(1);
        if (previous) {
          throw new ConflictException(
            previous.status === 'queued'
              ? '该邮箱已有待发排期邮件，可先在创作者详情中点「取消发送」或「立即发送」'
              : '此商务邮箱已发送过正式邀约',
          );
        }
      }
      const sendAt =
        confirmed && scheduleMode === 'eastern_random'
          ? pickRandomEasternSendTime({ from: new Date() })
          : new Date();
      const [row] = await tx
        .insert(messages)
        .values({
          ...mail,
          sendAt,
          templateId: template?.templateId,
          htmlBody: template?.html,
          product,
          actorId,
          mailbox: chosen.address,
          autoMailbox: confirmed && !preferredMailbox,
          provider: chosen.provider,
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

  async enqueueBatch(
    product: string,
    actorId: string,
    input: OutreachBatchSendInput,
  ): Promise<OutreachBatchSendResult> {
    const useTemplate = Boolean(input.templatePool || input.templateId);
    if (useTemplate && product.toLowerCase() !== 'magictattoo') {
      throw new ConflictException('当前产品没有邮件模板');
    }
    if (!useTemplate && (!input.subject || !input.body)) {
      throw new BadRequestException('请选择邮件模板或填写邮件主题与正文');
    }
    const uniqueIds = [...new Set(input.creatorIds)];
    const creatorRows = await this.database.db
      .select({
        id: creators.id,
        name: creators.name,
        email: creators.email,
        engagement: creators.engagement,
      })
      .from(creators)
      .where(
        and(
          eq(creators.product, product),
          inArray(creators.id, uniqueIds),
          isNull(creators.deletedAt),
        ),
      );
    const byId = new Map(creatorRows.map((row) => [row.id, row]));

    let queued = 0;
    const skipped: OutreachBatchSendResult['skipped'] = [];
    for (const creatorId of uniqueIds) {
      const creator = byId.get(creatorId);
      if (!creator) {
        skipped.push({
          creatorId,
          name: creatorId,
          reason: '创作者不存在或已删除',
        });
        continue;
      }
      const recipient = creator.engagement?.contact?.email;
      if (!recipient) {
        skipped.push({
          creatorId,
          name: creator.name || creatorId,
          reason: '未确认商务邮箱',
        });
        continue;
      }
      const key = randomUUID();
      const rendered = useTemplate
        ? renderMagicTattooTemplate(key, creator.name, input.templateId)
        : personalizeOutreach(
            { subject: input.subject!, body: input.body! },
            creator.name,
          );
      if (
        !useTemplate &&
        !personalTemplateInput.safeParse({ ...rendered, revision: 0 }).success
      ) {
        skipped.push({
          creatorId,
          name: creator.name,
          reason: '姓名替换后主题或正文无效，请检查长度及特殊字符',
        });
        continue;
      }
      try {
        await this.enqueue(product, actorId, {
          confirmed: true,
          scheduleMode: input.scheduleMode,
          key,
          creatorId,
          mailbox: input.mailbox,
          recipient,
          subject: rendered.subject,
          body: rendered.body,
          templatePool: input.templatePool,
          templateId: input.templateId,
          followupPlan: input.followupPlan,
        });
        queued++;
      } catch (error) {
        const message =
          error instanceof Error ? error.message : '加入发送队列失败';
        if (error instanceof ServiceUnavailableException) {
          throw error;
        }
        skipped.push({
          creatorId,
          name: creator.name || recipient,
          reason: message,
        });
      }
    }
    return { queued, skipped };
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
    const [activeCreator] = await db
      .select({ id: creators.id })
      .from(creators)
      .where(
        and(
          eq(creators.product, product),
          eq(creators.id, root.creatorId),
          isNull(creators.deletedAt),
        ),
      );
    if (!activeCreator) throw new ConflictException('创作者已从资源库删除');
    const isActiveResend =
      root.provider === 'resend' &&
      Boolean(root.resendId) &&
      config.addresses.includes(root.mailbox);
    const [activeGmailRow] =
      root.provider === 'gmail' && root.messageId
        ? await db
            .select({ address: mailboxes.address })
            .from(mailboxes)
            .where(
              and(
                eq(mailboxes.address, root.mailbox),
                eq(mailboxes.provider, 'gmail'),
                eq(mailboxes.enabled, true),
              ),
            )
            .limit(1)
        : [];
    if (
      root.parentId ||
      root.status !== 'sent' ||
      (!isActiveResend && !activeGmailRow)
    )
      throw new ConflictException('原信须已由当前可用的发件邮箱发送');
    const target = and(
      eq(messages.parentId, id),
      isNull(messages.replyToReplyId),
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
            isNull(messages.replyToReplyId),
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
        provider: root.provider,
        recipient: root.recipient,
        creatorOutreach: root.creatorOutreach,
        subject: root.subject,
        body: input.body,
        sendAt,
      })
      .onConflictDoNothing({
        target: [messages.parentId, messages.followupStep],
        where: sql`${messages.parentId} is not null and ${messages.replyToReplyId} is null`,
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

  async cancel(product: string, id: string, actorId: string) {
    return this.database.db.transaction(async (tx) => {
      const condition = and(eq(messages.product, product), eq(messages.id, id));
      const [mail] = await tx
        .select()
        .from(messages)
        .where(condition)
        .for('update');
      if (!mail) throw new NotFoundException('邮件记录不存在');
      if (mail.status !== 'queued') {
        throw new ConflictException('仅待处理的排期邮件可以取消发送');
      }
      await tx
        .update(messages)
        .set({
          status: 'stopped',
          error: '已手动取消发送',
          retryApproved: false,
        })
        .where(condition);
      await tx.insert(growth.auditLog).values({
        actorId,
        objectId: id,
        action: 'outreach.message.cancel',
        details: { product, recipient: mail.recipient, mailbox: mail.mailbox },
      });
      return { canceled: true };
    });
  }

  async sendNow(product: string, id: string, actorId: string) {
    return this.database.db.transaction(async (tx) => {
      const condition = and(eq(messages.product, product), eq(messages.id, id));
      const [mail] = await tx
        .select()
        .from(messages)
        .where(condition)
        .for('update');
      if (!mail) throw new NotFoundException('邮件记录不存在');
      if (mail.status !== 'queued') {
        throw new ConflictException('仅待处理的排期邮件可以改为立即发送');
      }
      const now = new Date();
      await tx
        .update(messages)
        .set({
          sendAt: now,
          error: null,
        })
        .where(condition);
      await tx.insert(growth.auditLog).values({
        actorId,
        objectId: id,
        action: 'outreach.message.send_now',
        details: { product, recipient: mail.recipient, mailbox: mail.mailbox },
      });
      return { sendAt: now.toISOString() };
    });
  }

  async revokeUnsubscribe(product: string, id: string, actorId: string) {
    return this.database.db.transaction(async (tx) => {
      const [mail] = await tx
        .select({ recipient: messages.recipient })
        .from(messages)
        .where(and(eq(messages.product, product), eq(messages.id, id)));
      if (!mail) throw new NotFoundException('邮件记录不存在');
      const removed = await tx
        .delete(unsubscribes)
        .where(eq(unsubscribes.recipient, mail.recipient))
        .returning({ mailbox: unsubscribes.mailbox });
      if (removed.length)
        await tx.insert(growth.auditLog).values({
          actorId,
          objectId: id,
          action: 'outreach.unsubscribe.revoke',
          details: { product, recipient: mail.recipient },
        });
      return { unsubscribed: false };
    });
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
            isNull(messages.replyToReplyId),
            inArray(messages.status, ['queued', 'failed']),
          ),
        );
      await tx
        .update(messages)
        .set({ retryApproved: false })
        .where(
          and(
            eq(messages.parentId, root.id),
            isNull(messages.replyToReplyId),
            eq(messages.status, 'uncertain'),
          ),
        );
      return { stopped: true };
    });
  }

  async retry(product: string, id: string) {
    const db = this.database.db;
    const enabledGmail = await db
      .select({ address: mailboxes.address })
      .from(mailboxes)
      .where(and(eq(mailboxes.provider, 'gmail'), eq(mailboxes.enabled, true)));
    const gmailAddresses = enabledGmail.map((r) => r.address);
    const providerMatch =
      config.addresses.length && gmailAddresses.length
        ? or(
            and(
              eq(messages.provider, 'resend'),
              inArray(messages.mailbox, config.addresses),
            ),
            and(
              eq(messages.provider, 'gmail'),
              inArray(messages.mailbox, gmailAddresses),
            ),
          )
        : config.addresses.length
          ? and(
              eq(messages.provider, 'resend'),
              inArray(messages.mailbox, config.addresses),
            )
          : gmailAddresses.length
            ? and(
                eq(messages.provider, 'gmail'),
                inArray(messages.mailbox, gmailAddresses),
              )
            : undefined;
    const [row] = providerMatch
      ? await db
          .update(messages)
          .set({ retryApproved: true })
          .where(
            and(
              eq(messages.product, product),
              eq(messages.id, id),
              providerMatch,
              eq(messages.status, 'failed'),
              sql`exists (select 1 from ${creators} where ${creators.id} = ${messages.creatorId}
                and ${creators.product} = ${messages.product} and ${creators.deletedAt} is null)`,
            ),
          )
          .returning({ id: messages.id })
      : [];
    if (!row)
      throw new ConflictException('仅可重试当前发件池中已确认失败的邮件');
    return row;
  }
}
