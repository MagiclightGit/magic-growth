import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { and, desc, eq, gt, inArray, sql } from 'drizzle-orm';
import { availableTeam } from './social-team.js';
import { growth, studio } from '@guangmo/database';
import { BundleSocial, BundleError } from '@guangmo/agent';
import { socialPublish } from '@guangmo/contracts';
import type {
  SocialPublish,
  SocialPlatform,
  SocialAccount,
} from '@guangmo/contracts';
import { DatabaseService } from '../../platform/database.module.js';
import { ProductAccess } from '../products/product-access.service.js';
import { env } from '../../config/env.js';
type Transaction = Parameters<
  Parameters<DatabaseService['db']['transaction']>[0]
>[0];
const {
  socialPool: pool,
  socialSlots: slots,
  socialTeams: teams,
  socialJobs: jobs,
  studioVideos: v,
  studioVideoRevisions: r,
} = studio;
async function remote<T>(fn: (client: BundleSocial) => Promise<T>) {
  if (!env.BUNDLE_SOCIAL_API_KEY)
    throw new BadRequestException('未配置 Bundle Social');
  try {
    return await fn(new BundleSocial(env.BUNDLE_SOCIAL_API_KEY));
  } catch (error) {
    throw new BadGatewayException(
      error instanceof BundleError
        ? error.message
        : '无法确认 Bundle Social 响应，请刷新后重试',
    );
  }
}
@Injectable()
export class SocialPublishingService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(ProductAccess) private readonly access: ProductAccess,
  ) {}
  private async locked<T>(
    product: string,
    run: (tx: Transaction) => Promise<T>,
  ) {
    return this.database.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${'social:' + product}))`,
      );
      return run(tx);
    });
  }
  private async sync(tx: Transaction, product: string) {
    const rows = await tx
      .select()
      .from(slots)
      .where(eq(slots.product, product))
      .orderBy(slots.createdAt, slots.id);
    const configured = Boolean(env.BUNDLE_SOCIAL_API_KEY);
    const ids = [
      ...new Set(rows.flatMap((row) => (row.teamId ? [row.teamId] : []))),
    ];
    const byTeam = new Map(
      await Promise.all(
        (configured ? ids : []).map(
          async (id) =>
            [id, await remote((client) => client.accounts(id))] as const,
        ),
      ),
    );
    const entries = rows.map((row) => {
      const matches = row.teamId
        ? byTeam
            .get(row.teamId)
            ?.filter((item) => item.platform === row.platform)
        : [];
      if (matches && matches.length > 1)
        throw new ConflictException(
          '同一团队存在重复平台，请检查 Bundle Social',
        );
      return { row, account: matches?.[0] };
    });
    if (configured) {
      const keys = entries
        .flatMap(({ account }) => (account?.identity ? [account.identity] : []))
        .sort();
      for (const key of keys)
        await tx.execute(sql`select pg_advisory_xact_lock(1,hashtext(${key}))`);
      for (const { row, account } of entries) {
        if (row.identity && row.identity !== account?.identity) {
          await tx
            .update(slots)
            .set({ identity: null })
            .where(eq(slots.id, row.id));
          row.identity = null;
        }
      }
      for (const { row, account } of entries) {
        if (!account) continue;
        const previous = row.identity;
        if (account.identity && !row.identity) {
          const [owner] = await tx
            .select({ id: slots.id })
            .from(slots)
            .where(eq(slots.identity, account.identity));
          if (!owner) row.identity = account.identity;
        }
        if (row.expires || row.identity !== previous)
          await tx
            .update(slots)
            .set({ identity: row.identity, expires: null })
            .where(eq(slots.id, row.id));
      }
      await tx
        .update(pool)
        .set({ imported: true })
        .where(and(eq(pool.product, product), eq(pool.imported, false)));
    }
    return entries.map(({ row, account }) => ({
      id: row.id,
      platform: row.platform,
      teamId: row.teamId,
      assigned: !!row.teamId,
      pending: !account && !!row.expires && row.expires.getTime() > Date.now(),
      blocked:
        !!account && (!row.identity || row.identity !== account.identity),
      linked: account
        ? {
            account: account.account,
            name: account.name,
            platform: account.platform,
          }
        : null,
    }));
  }
  async accounts(product: string) {
    await this.access.require(product);
    const rows = await this.locked(product, (tx) => this.sync(tx, product));
    return {
      configured: Boolean(env.BUNDLE_SOCIAL_API_KEY),
      slots: rows.map(
        ({ id, platform, assigned, pending, blocked, linked }) => ({
          id,
          platform,
          assigned,
          pending,
          blocked,
          linked,
        }),
      ),
    };
  }
  async edit(
    product: string,
    actorId: string,
    change:
      | { kind: 'add' }
      | {
          kind: 'select';
          id: string;
          platform: SocialPlatform;
          previous: SocialPlatform | null;
        }
      | { kind: 'remove'; id: string; previous: SocialPlatform | null },
  ) {
    await this.access.require(product, true);
    return this.locked(product, async (tx) => {
      if (change.kind === 'add') await tx.insert(slots).values({ product });
      else {
        const row = (await this.sync(tx, product)).find(
          (item) => item.id === change.id,
        );
        if (
          !row ||
          row.platform !== change.previous ||
          row.linked ||
          (row.assigned && !env.BUNDLE_SOCIAL_API_KEY)
        )
          throw new ConflictException('账号状态已变更，请刷新或先解绑');
        if (row.pending && row.teamId && row.platform)
          await tx.insert(growth.auditLog).values({
            actorId,
            action: 'studio.social.portal.retired',
            objectId: row.teamId,
            details: { product, platform: row.platform },
          });
        if (change.kind === 'remove')
          await tx.delete(slots).where(eq(slots.id, row.id));
        else
          await tx
            .update(slots)
            .set({ platform: change.platform, teamId: null, expires: null })
            .where(eq(slots.id, row.id));
      }
      await tx.insert(growth.auditLog).values({
        actorId,
        objectId: product,
        action: 'studio.social.slot',
        details: { product, change },
      });
      return { ok: true };
    });
  }
  async connect(
    product: string,
    actorId: string,
    platform: SocialPlatform,
    id: string,
  ) {
    await this.access.require(product, true);
    const legacy = await this.database.db
      .select()
      .from(pool)
      .where(eq(pool.imported, false));
    for (const team of legacy)
      await this.locked(team.product, (tx) => this.sync(tx, team.product));
    return this.locked(product, async (tx) => {
      const rows = await this.sync(tx, product);
      const row = rows.find((item) => item.id === id);
      if (!row || row.platform !== platform || row.linked)
        throw new ConflictException('账号状态已变更，请刷新');
      const available = await tx
        .select()
        .from(pool)
        .where(eq(pool.product, product));
      const audit = growth.auditLog;
      const retired = row.teamId
        ? []
        : await tx
            .select({ teamId: audit.objectId })
            .from(audit)
            .where(
              and(
                eq(audit.action, 'studio.social.portal.retired'),
                gt(audit.createdAt, sql`now() - interval '10 minutes'`),
                sql`${audit.details}->>'product' = ${product}`,
                sql`${audit.details}->>'platform' = ${platform}`,
              ),
            );
      let teamId =
        row.teamId ??
        (await availableTeam(available, rows, retired, platform, (candidate) =>
          remote((client) => client.accounts(candidate)),
        ));
      if (!teamId) {
        const created = await remote((client) =>
          client.createTeam(`${product} · ${available.length + 1}`),
        );
        teamId = created.id;
        if (!available.length)
          await tx.insert(teams).values({ product, teamId });
        await tx.insert(pool).values({ product, teamId });
      }
      const redirect = new URL('/studio/publishing', env.WEB_ORIGIN);
      redirect.searchParams.set('product', product);
      const portal = await remote((client) =>
        client.portal(teamId, platform, redirect.href),
      );
      await tx
        .update(slots)
        .set({ teamId, expires: new Date(Date.now() + 600000) })
        .where(eq(slots.id, id));
      await tx.insert(growth.auditLog).values({
        actorId,
        objectId: product,
        action: 'studio.social.portal',
        details: { product, platform, id },
      });
      return portal;
    });
  }
  async disconnect(
    product: string,
    target: Pick<SocialAccount, 'account' | 'platform'>,
    actorId: string,
  ) {
    await this.access.require(product, true);
    return this.locked(product, async (tx) => {
      const row = (await this.sync(tx, product)).find(
        (item) =>
          item.linked?.account === target.account &&
          item.platform === target.platform,
      );
      const teamId = row?.teamId;
      if (!row || !teamId) throw new ConflictException('账号已变更，请刷新');
      const [busy] = await tx
        .select({ id: jobs.id })
        .from(jobs)
        .where(
          and(
            eq(jobs.product, product),
            eq(jobs.account, target.account),
            eq(jobs.platform, target.platform),
            inArray(jobs.status, ['queued', 'uploading', 'pending', 'unknown']),
          ),
        );
      if (busy) throw new ConflictException('请先取消排期或等待发布完成');
      await remote((client) => client.disconnect(teamId, target.platform));
      await tx
        .update(slots)
        .set({ identity: null, expires: null })
        .where(eq(slots.id, row.id));
      await tx.insert(growth.auditLog).values({
        actorId,
        objectId: product,
        action: 'studio.social.disconnect',
        details: { product, platform: target.platform, id: row.id },
      });
      return { ok: true };
    });
  }
  async create(id: string, input: SocialPublish, actor: string) {
    const {
      product,
      videoId,
      revisionId,
      scheduledAt: date,
      captions,
      targets,
      ...content
    } = input;
    await this.access.require(product, true);
    const scheduledAt = date ? new Date(date) : new Date();
    if (date && scheduledAt.getTime() <= Date.now())
      throw new BadRequestException('定时时间必须在未来');
    if (videoId !== id) throw new BadRequestException('视频参数不一致');
    return this.locked(product, async (tx) => {
      const accounts = await this.sync(tx, product);
      const rows = targets.map((target) => {
        const slot = accounts.find(
          (item) =>
            item.platform === target.platform &&
            item.linked?.account === target.account,
        );
        if (!slot?.linked || slot.blocked || !slot.teamId)
          throw new ConflictException('请刷新当前产品的社媒账号');
        return {
          ...slot.linked,
          teamId: slot.teamId,
          product,
          videoId,
          revisionId,
          scheduledAt,
          nextAt: scheduledAt,
          content: {
            ...content,
            title: target.platform === 'YOUTUBE' ? content.title : '',
            caption: captions?.[target.platform] || content.caption,
          },
          actor,
        };
      });
      const [video] = await tx
        .select({ media: r.mediaUrl, qc: v.qcReport })
        .from(v)
        .innerJoin(r, and(eq(v.currentRevisionId, r.id), eq(r.videoId, v.id)))
        .where(
          and(
            eq(v.id, id),
            eq(v.product, product),
            eq(r.id, revisionId),
            eq(v.productionState, 'ready'),
            eq(r.renderStatus, 'ready'),
            eq(v.factStale, false),
            sql`${v.editorialStatus} <> 'rejected'`,
          ),
        )
        .for('update');
      if (!video?.media?.startsWith('https://') || video.qc?.passed === false)
        throw new ConflictException(
          '仅可发布当前有效、未被拒绝且有 HTTPS 成片的版本',
        );
      const result = await tx
        .insert(jobs)
        .values(rows)
        .onConflictDoNothing()
        .returning({ id: jobs.id });
      if (result.length !== rows.length)
        throw new ConflictException(
          '该版本已有发布任务，请查看记录，勿重复发布',
        );
      return result;
    });
  }
  async retry(product: string, id: string, actor: string) {
    await this.access.require(product, true);
    const [job] = await this.database.db
      .select()
      .from(jobs)
      .where(
        and(
          eq(jobs.product, product),
          eq(jobs.id, id),
          eq(jobs.status, 'failed'),
        ),
      );
    if (!job) throw new ConflictException('仅可重试当前产品已失败的任务');
    const input = socialPublish.safeParse({
      ...job.content,
      product,
      videoId: job.videoId,
      revisionId: job.revisionId,
      targets: [{ platform: job.platform, account: job.account }],
      scheduledAt: null,
    });
    if (!input.success)
      throw new ConflictException('原发布参数已失效，请重新选片');
    return this.create(job.videoId, input.data, actor);
  }
  async cancel(product: string, id: string, actorId: string) {
    await this.access.require(product, true);
    return this.database.db.transaction(async (tx) => {
      const [job] = await tx
        .update(jobs)
        .set({ status: 'cancelled' })
        .where(
          and(
            eq(jobs.product, product),
            eq(jobs.id, id),
            eq(jobs.status, 'queued'),
          ),
        )
        .returning({ id: jobs.id });
      if (!job) throw new ConflictException('任务不存在或已开始执行');
      await tx.insert(growth.auditLog).values({
        actorId,
        objectId: id,
        action: 'studio.social.cancel',
        details: { product },
      });
      return job;
    });
  }
  async list(product: string, view?: 'queue' | 'history' | 'failed') {
    await this.access.require(product);
    const query = this.database.db
      .select({
        id: jobs.id,
        videoId: jobs.videoId,
        name: jobs.name,
        version: r.version,
        mediaUrl: r.mediaUrl,
        coverUrl: sql<
          string | null
        >`coalesce(${jobs.content}->>'coverUrl', ${r.coverUrl})`,
        caption: sql<string>`coalesce(${jobs.content}->>'caption', '')`,
        title: sql<string>`coalesce(nullif(${jobs.content}->>'title', ''),left(${jobs.content}->>'caption', 60))`,
        platform: jobs.platform,
        status: jobs.status,
        error: jobs.error,
        url: jobs.url,
        scheduledAt: jobs.scheduledAt,
      })
      .from(jobs)
      .innerJoin(v, and(eq(v.id, jobs.videoId), eq(v.product, jobs.product)))
      .innerJoin(r, and(eq(r.id, jobs.revisionId), eq(r.videoId, v.id)))
      .where(
        and(
          eq(jobs.product, product),
          view === 'queue'
            ? inArray(jobs.status, [
                'queued',
                'uploading',
                'pending',
                'unknown',
              ])
            : view === 'failed'
              ? eq(jobs.status, 'failed')
              : view === 'history'
                ? inArray(jobs.status, ['posted', 'cancelled', 'failed'])
                : undefined,
        ),
      )
      .orderBy(view === 'queue' ? jobs.scheduledAt : desc(jobs.createdAt));
    return view === 'queue' ? query : query.limit(100);
  }
}
