import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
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
const {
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
  async accounts(product: string) {
    await this.access.require(product);
    const [team] = await this.database.db
      .select()
      .from(teams)
      .where(eq(teams.product, product));
    const configured = Boolean(env.BUNDLE_SOCIAL_API_KEY);
    return {
      configured,
      accounts:
        team && configured ? await remote((c) => c.accounts(team.teamId)) : [],
    };
  }
  async connect(product: string, actorId: string, platform: SocialPlatform) {
    await this.access.require(product, true);
    const teamId = await this.database.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`social:${product}`}))`,
      );
      const [team] = await tx
        .select()
        .from(teams)
        .where(eq(teams.product, product));
      if (team) return team.teamId;
      const { id } = await remote((c) => c.createTeam(product));
      await tx.insert(teams).values({ product, teamId: id });
      return id;
    });
    const redirect = new URL('/studio/publishing', env.WEB_ORIGIN);
    redirect.searchParams.set('product', product);
    const portal = await remote((c) =>
      c.portal(teamId, platform, redirect.href),
    );
    await this.database.db.insert(growth.auditLog).values({
      actorId,
      objectId: product,
      action: 'studio.social.portal',
      details: { product, platform },
    });
    return portal;
  }
  async disconnect(
    product: string,
    target: Pick<SocialAccount, 'account' | 'platform'>,
    actorId: string,
  ) {
    await this.access.require(product, true);
    const [team] = await this.database.db
      .select()
      .from(teams)
      .where(eq(teams.product, product));
    if (
      !team ||
      !(await this.accounts(product)).accounts.some(
        (a) => a.account === target.account && a.platform === target.platform,
      )
    )
      throw new ConflictException('账号已变更，请刷新');
    const [busy] = await this.database.db
      .select({ id: jobs.id })
      .from(jobs)
      .where(
        and(
          eq(jobs.product, product),
          eq(jobs.platform, target.platform),
          inArray(jobs.status, ['queued', 'uploading', 'pending', 'unknown']),
        ),
      );
    if (busy) throw new ConflictException('请先取消排期或等待发布完成');
    await remote((c) => c.disconnect(team.teamId, target.platform));
    await this.database.db.insert(growth.auditLog).values({
      actorId,
      objectId: product,
      action: 'studio.social.disconnect',
      details: { product, platform: target.platform },
    });
    return { ok: true };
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
    const { accounts } = await this.accounts(product);
    const rows = targets.map((target) => {
      const matches = accounts.filter((a) => a.platform === target.platform);
      const account = matches[0];
      if (
        matches.length !== 1 ||
        !account ||
        account.account !== target.account
      )
        throw new ConflictException('请刷新当前产品的社媒账号');
      return {
        ...account,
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
    return this.database.db.transaction(async (tx) => {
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
