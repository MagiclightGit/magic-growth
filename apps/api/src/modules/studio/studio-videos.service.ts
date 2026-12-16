import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { growth, studio } from '@guangmo/database';
import {
  canonicalizeUrl,
  type ManualVideoInput,
  computeFollowsPerThousand,
  type StudioAngle,
  type StudioEditorialStatus,
  type StudioOrigin,
  type StudioProductionJob,
  type StudioProductionState,
  type StudioPublication,
  type StudioPublicationInput,
  type StudioSummary,
  type StudioVideo,
  type StudioVideoRevision,
  type StudioVideoRevisionInput,
  type StudioVideoStatusInput,
} from '@guangmo/contracts';
import {
  isMediaStorageConfigured,
  isVideoProviderConfigured,
  resolveDownloadUrl,
  verifyVideoWebhookSignature,
  type VideoProviderConfig,
} from '@guangmo/agent';
import { DatabaseService } from '../../platform/database.module.js';
import { env } from '../../config/env.js';
import { ProductAccess } from '../products/product-access.service.js';

function providerConfigFromEnv(): VideoProviderConfig {
  return {
    baseUrl: env.VIDEO_PROVIDER_BASE_URL || undefined,
    apiKey: env.VIDEO_PROVIDER_API_KEY || undefined,
    webhookSecret: env.VIDEO_PROVIDER_WEBHOOK_SECRET || undefined,
    mediaStorageBaseUrl: env.MEDIA_STORAGE_BASE_URL || undefined,
    mediaStorageApiKey: env.MEDIA_STORAGE_API_KEY || undefined,
  };
}

function transportRevision(
  row: typeof studio.studioVideoRevisions.$inferSelect,
): StudioVideoRevision {
  return {
    id: row.id,
    videoId: row.videoId,
    parentId: row.parentId,
    jobId: row.jobId,
    version: row.version,
    mediaUrl: row.mediaUrl,
    coverUrl: row.coverUrl,
    durationSec: row.durationSec,
    script: row.script,
    segments: row.segments,
    editRequest: row.editRequest,
    editScene: row.editScene,
    providerTaskId: row.providerTaskId,
    renderStatus: row.renderStatus as StudioProductionState,
    error: row.error,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
  };
}

function transportPublication(
  row: typeof studio.studioPublications.$inferSelect,
): StudioPublication {
  return {
    id: row.id,
    videoId: row.videoId,
    videoRevisionId: row.videoRevisionId,
    templateVersionId: row.templateVersionId,
    platform: row.platform,
    account: row.account,
    url: row.url,
    publishedAt: row.publishedAt.toISOString(),
    windowHours: row.windowHours,
    views: row.views,
    follows: row.follows,
    followsPerThousand: computeFollowsPerThousand(row.views, row.follows),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

@Injectable()
export class StudioVideosService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(ProductAccess) private readonly access: ProductAccess,
  ) {}

  async summary(product?: string): Promise<StudioSummary> {
    if (product) await this.access.require(product);
    const providerConfig = providerConfigFromEnv();
    const since = new Date(Date.now() - 24 * 3600 * 1000);

    const [videoCounts, jobCounts, budgetCounts, latestRule, magicLightConn] =
      await Promise.all([
        this.database.db
          .select({
            unprocessed: sql<number>`count(*) filter (where ${studio.studioVideos.editorialStatus} = 'unprocessed')::int`,
            shortlisted: sql<number>`count(*) filter (where ${studio.studioVideos.editorialStatus} = 'shortlisted')::int`,
            used: sql<number>`count(*) filter (where ${studio.studioVideos.editorialStatus} = 'used')::int`,
          })
          .from(studio.studioVideos)
          .where(
            and(
              this.access.condition(studio.studioVideos.product),
              product ? eq(studio.studioVideos.product, product) : undefined,
            ),
          ),
        this.database.db
          .select({
            inFlight: sql<number>`count(*) filter (where ${studio.studioProductionJobs.productionState} in ('pending_verification', 'pending_script', 'pending_assets', 'pending_submit', 'rendering', 'result_pending', 'qc'))::int`,
            failed: sql<number>`count(*) filter (where ${studio.studioProductionJobs.productionState} = 'failed')::int`,
          })
          .from(studio.studioProductionJobs)
          .where(
            and(
              this.access.condition(studio.studioProductionJobs.product),
              product
                ? eq(studio.studioProductionJobs.product, product)
                : undefined,
            ),
          ),
        this.database.db
          .select({
            reserved: sql<number>`coalesce(sum(case when ${studio.studioBudgetLedger.entryType} = 'reserved' then ${studio.studioBudgetLedger.amountCents} else 0 end), 0)::int`,
            settled: sql<number>`coalesce(sum(case when ${studio.studioBudgetLedger.entryType} = 'settled' then ${studio.studioBudgetLedger.amountCents} else 0 end), 0)::int`,
          })
          .from(studio.studioBudgetLedger)
          .where(
            and(
              this.access.condition(studio.studioBudgetLedger.product),
              product
                ? eq(studio.studioBudgetLedger.product, product)
                : undefined,
              gte(studio.studioBudgetLedger.createdAt, since),
            ),
          ),
        this.database.db
          .select()
          .from(studio.studioRuleVersions)
          .where(
            and(
              this.access.condition(studio.studioRuleVersions.product),
              product
                ? eq(studio.studioRuleVersions.product, product)
                : undefined,
            ),
          )
          .orderBy(desc(studio.studioRuleVersions.version))
          .limit(1),
        this.database.db
          .select({ status: studio.studioMagiclightConnections.status })
          .from(studio.studioMagiclightConnections)
          .where(eq(studio.studioMagiclightConnections.id, 'default'))
          .limit(1),
      ]);

    const rule = latestRule[0];
    const magicLightConnected = magicLightConn[0]?.status === 'connected';
    const nextScheduleLabel = rule
      ? `每日 ${String(rule.dailyHour).padStart(2, '0')}:${String(rule.dailyMinute).padStart(2, '0')} (${rule.timezone}) · Top${rule.dailyTopN}${rule.burstEnabled ? ` · 每 ${rule.burstIntervalHours}h 飙升追加` : ''}`
      : '尚未保存热度规则（默认美东 09:00 Top5，请先预览并确认规则）';

    return {
      product: product ?? null,
      providerConfigured:
        isVideoProviderConfigured(providerConfig) || magicLightConnected,
      storageConfigured:
        isMediaStorageConfigured(providerConfig) || magicLightConnected,
      inFlightJobs: jobCounts[0]?.inFlight ?? 0,
      failedJobs: jobCounts[0]?.failed ?? 0,
      unprocessedVideos: videoCounts[0]?.unprocessed ?? 0,
      shortlistedVideos: videoCounts[0]?.shortlisted ?? 0,
      usedVideos: videoCounts[0]?.used ?? 0,
      dailyBudgetCents: rule?.dailyBudgetCents ?? 0,
      reservedTodayCents: budgetCounts[0]?.reserved ?? 0,
      settledTodayCents: budgetCounts[0]?.settled ?? 0,
      currentRuleVersion: rule?.version ?? null,
      nextScheduleLabel,
    };
  }

  private async hydrateVideos(
    rows: (typeof studio.studioVideos.$inferSelect)[],
  ): Promise<StudioVideo[]> {
    if (!rows.length) return [];
    const videoIds = rows.map((r) => r.id);
    const eventIds = [
      ...new Set(rows.map((r) => r.eventId).filter((v): v is string => !!v)),
    ];
    const ruleIds = [
      ...new Set(
        rows.map((r) => r.ruleVersionId).filter((v): v is string => !!v),
      ),
    ];
    const templateIds = [
      ...new Set(rows.map((r) => r.templateId).filter((v): v is string => !!v)),
    ];
    const templateVerIds = [
      ...new Set(
        rows.map((r) => r.templateVersionId).filter((v): v is string => !!v),
      ),
    ];

    const [revs, pubs, events, rules, templates, templateVers] =
      await Promise.all([
        this.database.db
          .select()
          .from(studio.studioVideoRevisions)
          .where(inArray(studio.studioVideoRevisions.videoId, videoIds))
          .orderBy(desc(studio.studioVideoRevisions.version)),
        this.database.db
          .select()
          .from(studio.studioPublications)
          .where(inArray(studio.studioPublications.videoId, videoIds))
          .orderBy(desc(studio.studioPublications.publishedAt)),
        eventIds.length
          ? this.database.db
              .select({
                id: studio.studioEvents.id,
                title: studio.studioEvents.title,
              })
              .from(studio.studioEvents)
              .where(inArray(studio.studioEvents.id, eventIds))
          : Promise.resolve([]),
        ruleIds.length
          ? this.database.db
              .select({
                id: studio.studioRuleVersions.id,
                version: studio.studioRuleVersions.version,
              })
              .from(studio.studioRuleVersions)
              .where(inArray(studio.studioRuleVersions.id, ruleIds))
          : Promise.resolve([]),
        templateIds.length
          ? this.database.db
              .select({
                id: studio.studioTemplates.id,
                name: studio.studioTemplates.name,
              })
              .from(studio.studioTemplates)
              .where(inArray(studio.studioTemplates.id, templateIds))
          : Promise.resolve([]),
        templateVerIds.length
          ? this.database.db
              .select({
                id: studio.studioTemplateVersions.id,
                version: studio.studioTemplateVersions.version,
              })
              .from(studio.studioTemplateVersions)
              .where(inArray(studio.studioTemplateVersions.id, templateVerIds))
          : Promise.resolve([]),
      ]);

    const eventMap = new Map(events.map((e) => [e.id, e.title]));
    const ruleMap = new Map(rules.map((r) => [r.id, r.version]));
    const templateMap = new Map(templates.map((t) => [t.id, t.name]));
    const tplVerMap = new Map(templateVers.map((v) => [v.id, v.version]));

    return rows.map((row) => {
      const videoRevs = revs
        .filter((r) => r.videoId === row.id)
        .map(transportRevision);
      const currentRevision =
        videoRevs.find((r) => r.id === row.currentRevisionId) ??
        videoRevs[0] ??
        null;
      return {
        id: row.id,
        product: row.product,
        jobId: row.jobId,
        eventId: row.eventId,
        eventTitle: row.eventId ? (eventMap.get(row.eventId) ?? null) : null,
        factVersion: row.factVersion,
        ruleVersionId: row.ruleVersionId,
        ruleVersionNumber: row.ruleVersionId
          ? (ruleMap.get(row.ruleVersionId) ?? null)
          : null,
        templateId: row.templateId,
        templateName: row.templateId
          ? (templateMap.get(row.templateId) ?? null)
          : null,
        templateVersionId: row.templateVersionId,
        templateVersionNumber: row.templateVersionId
          ? (tplVerMap.get(row.templateVersionId) ?? null)
          : null,
        origin: row.origin as StudioOrigin,
        angle: row.angle as StudioAngle,
        title: row.title,
        editorialStatus: row.editorialStatus as StudioEditorialStatus,
        productionState: row.productionState as StudioProductionState,
        factStale: row.factStale,
        selectionReason: row.selectionReason,
        sources: row.sources,
        qcReport: row.qcReport,
        currentRevisionId: row.currentRevisionId,
        currentRevision,
        revisions: videoRevs,
        publications: pubs
          .filter((p) => p.videoId === row.id)
          .map(transportPublication),
        revision: row.revision,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      };
    });
  }

  async importVideo(input: ManualVideoInput, actor: string) {
    await this.access.require(input.product, true);
    const id = await this.database.db.transaction(async (tx) => {
      const [video] = await tx
        .insert(studio.studioVideos)
        .values({
          product: input.product,
          title: input.title,
          origin: 'manual',
          angle: 'flash',
          productionState: 'ready',
          editorialStatus: 'unprocessed',
          selectionReason: '运营手动导入成片',
        })
        .returning({ id: studio.studioVideos.id });
      const [revision] = await tx
        .insert(studio.studioVideoRevisions)
        .values({
          videoId: video!.id,
          version: 1,
          mediaUrl: input.mediaUrl,
          coverUrl: input.coverUrl,
          durationSec: input.durationSec,
          createdBy: actor,
          renderStatus: 'ready',
        })
        .returning({ id: studio.studioVideoRevisions.id });
      await tx
        .update(studio.studioVideos)
        .set({ currentRevisionId: revision!.id })
        .where(eq(studio.studioVideos.id, video!.id));
      return video!.id;
    });
    return this.detail(id);
  }

  async list(filters: {
    product?: string;
    editorialStatus?: string;
    origin?: string;
  }) {
    if (filters.product) await this.access.require(filters.product);
    const rows = await this.database.db
      .select()
      .from(studio.studioVideos)
      .where(
        and(
          this.access.condition(studio.studioVideos.product),
          filters.product
            ? eq(studio.studioVideos.product, filters.product)
            : undefined,
          filters.editorialStatus && filters.editorialStatus !== 'all'
            ? eq(studio.studioVideos.editorialStatus, filters.editorialStatus)
            : undefined,
          filters.origin === 'ai'
            ? inArray(studio.studioVideos.origin, [
                'daily_top5',
                'burst',
                'idea',
                'revision',
              ])
            : filters.origin && filters.origin !== 'all'
              ? eq(studio.studioVideos.origin, filters.origin)
              : undefined,
        ),
      )
      .orderBy(desc(studio.studioVideos.createdAt))
      .limit(100);
    return this.hydrateVideos(rows);
  }

  async detail(id: string) {
    const [row] = await this.database.db
      .select()
      .from(studio.studioVideos)
      .where(eq(studio.studioVideos.id, id));
    if (!row) throw new NotFoundException('视频记录不存在');
    await this.access.require(row.product);
    const [hydrated] = await this.hydrateVideos([row]);
    return hydrated!;
  }

  async updateStatus(
    id: string,
    input: StudioVideoStatusInput,
    actorId: string,
  ) {
    const [existing] = await this.database.db
      .select()
      .from(studio.studioVideos)
      .where(eq(studio.studioVideos.id, id));
    if (!existing) throw new NotFoundException('视频记录不存在');
    await this.access.require(existing.product, true);
    if (existing.factStale && input.editorialStatus === 'shortlisted') {
      throw new ConflictException(
        '该成片关联的核心事实已变更并冻结，请先复核或基于最新事实重新生成版本后再选用',
      );
    }

    const [updated] = await this.database.db
      .update(studio.studioVideos)
      .set({
        editorialStatus: input.editorialStatus,
        revision: input.revision + 1,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(studio.studioVideos.id, id),
          eq(studio.studioVideos.revision, input.revision),
        ),
      )
      .returning();
    if (!updated) throw new ConflictException('视频状态已被修改，请刷新后重试');

    await this.database.db.insert(growth.auditLog).values({
      actorId,
      objectId: id,
      action: 'studio.video.status_updated',
      details: {
        before: existing.editorialStatus,
        after: input.editorialStatus,
      },
    });
    return this.detail(id);
  }

  async createRevision(
    id: string,
    input: StudioVideoRevisionInput,
    actorId: string,
  ) {
    const [video] = await this.database.db
      .select()
      .from(studio.studioVideos)
      .where(eq(studio.studioVideos.id, id));
    if (!video) throw new NotFoundException('视频记录不存在');
    await this.access.require(video.product, true);

    const baseRevisionId = input.baseRevisionId ?? video.currentRevisionId;
    const baseRevision = baseRevisionId
      ? (
          await this.database.db
            .select()
            .from(studio.studioVideoRevisions)
            .where(eq(studio.studioVideoRevisions.id, baseRevisionId))
        )[0]
      : null;

    if (input.mediaUrl) {
      // Attaching a manually rendered / edited media asset creates a new immutable revision preserving parent & snapshots.
      await this.database.db.transaction(async (tx) => {
        const existingRevs = await tx
          .select({ version: studio.studioVideoRevisions.version })
          .from(studio.studioVideoRevisions)
          .where(eq(studio.studioVideoRevisions.videoId, id));
        const nextVersion =
          existingRevs.reduce((max, r) => Math.max(max, r.version), 0) + 1;
        const [rev] = await tx
          .insert(studio.studioVideoRevisions)
          .values({
            videoId: id,
            parentId: baseRevision?.id ?? null,
            version: nextVersion,
            mediaUrl: input.mediaUrl,
            coverUrl: baseRevision?.coverUrl ?? null,
            durationSec: baseRevision?.durationSec ?? 45,
            script: baseRevision?.script ?? '',
            segments: baseRevision?.segments ?? [],
            editRequest: input.editRequest,
            editScene: input.scene,
            renderStatus: 'ready',
            createdBy: actorId,
          })
          .returning();
        await tx
          .update(studio.studioVideos)
          .set({
            currentRevisionId: rev!.id,
            productionState: 'ready',
            factStale: false,
            updatedAt: new Date(),
          })
          .where(eq(studio.studioVideos.id, id));
        await tx.insert(growth.auditLog).values({
          actorId,
          objectId: rev!.id,
          action: 'studio.video.revision_created',
          details: { videoId: id, version: nextVersion, mode: 'media_attach' },
        });
      });
      return { mode: 'revision', video: await this.detail(id), job: null };
    }

    // Natural-language edit queues an async production job keeping original version intact.
    const idempotencyKey = `rev:${id}:${baseRevision?.id ?? 'root'}:${Date.now()}`;
    const [job] = await this.database.db
      .insert(studio.studioProductionJobs)
      .values({
        product: video.product,
        idempotencyKey,
        origin: 'revision',
        windowKey: `rev-${new Date().toISOString().slice(0, 16)}`,
        eventId: video.eventId,
        factVersion: video.factVersion,
        factSnapshot: {
          title: video.title,
          summary: baseRevision?.script || video.selectionReason,
          sources: video.sources,
        },
        ruleVersionId: video.ruleVersionId,
        templateVersionId: video.templateVersionId,
        angle: video.angle,
        selectionReason: `自然语言修改（范围：${input.scene}）：${input.editRequest}`,
        editRequest: input.editRequest,
        editScene: input.scene,
        targetVideoId: video.id,
        baseRevisionId: baseRevision?.id ?? null,
        productionState: 'pending_script',
        createdBy: actorId,
      })
      .returning();

    await this.database.db.insert(growth.auditLog).values({
      actorId,
      objectId: job!.id,
      action: 'studio.video.revision_requested',
      details: {
        videoId: id,
        baseRevisionId: baseRevision?.id ?? null,
        scene: input.scene,
      },
    });
    return { mode: 'job', video: await this.detail(id), job };
  }

  async upsertPublication(
    id: string,
    input: StudioPublicationInput,
    actorId: string,
  ) {
    const [video] = await this.database.db
      .select()
      .from(studio.studioVideos)
      .where(eq(studio.studioVideos.id, id));
    if (!video) throw new NotFoundException('视频记录不存在');
    await this.access.require(video.product, true);

    const [rev] = await this.database.db
      .select()
      .from(studio.studioVideoRevisions)
      .where(
        and(
          eq(studio.studioVideoRevisions.id, input.videoRevisionId),
          eq(studio.studioVideoRevisions.videoId, id),
        ),
      );
    if (!rev) throw new BadRequestException('请选择属于本视频的有效成片版本');

    const canonical = canonicalizeUrl(input.url);
    const now = new Date();
    const pub = await this.database.db.transaction(async (tx) => {
      // Idempotent upsert: repeated saves update metrics in place, never double-counting samples.
      const [row] = await tx
        .insert(studio.studioPublications)
        .values({
          videoId: id,
          videoRevisionId: rev.id,
          templateVersionId: video.templateVersionId,
          platform: input.platform,
          account: input.account,
          url: input.url,
          canonicalUrl: canonical,
          publishedAt: new Date(input.publishedAt),
          windowHours: input.windowHours,
          views: input.views,
          follows: input.follows,
          createdBy: actorId,
        })
        .onConflictDoUpdate({
          target: [
            studio.studioPublications.videoRevisionId,
            studio.studioPublications.platform,
            studio.studioPublications.account,
            studio.studioPublications.canonicalUrl,
          ],
          set: {
            url: input.url,
            publishedAt: new Date(input.publishedAt),
            windowHours: input.windowHours,
            views: input.views,
            follows: input.follows,
            updatedAt: now,
          },
        })
        .returning();

      await tx
        .update(studio.studioVideos)
        .set({ editorialStatus: 'used', updatedAt: now })
        .where(eq(studio.studioVideos.id, id));

      await tx.insert(growth.auditLog).values({
        actorId,
        objectId: row!.id,
        action: 'studio.publication.saved',
        details: {
          videoId: id,
          videoRevisionId: rev.id,
          templateVersionId: video.templateVersionId,
          platform: input.platform,
          views: input.views,
          follows: input.follows,
        },
      });
      return row!;
    });

    return transportPublication(pub);
  }

  async downloadUrl(id: string, revisionId?: string) {
    const video = await this.detail(id);
    const targetRev = revisionId
      ? video.revisions.find((r) => r.id === revisionId)
      : video.currentRevision;
    if (!targetRev?.mediaUrl) {
      throw new ConflictException(
        '该版本尚未生成可下载的真实成片，请先完成外部视频渲染或挂接成片链接',
      );
    }
    return resolveDownloadUrl(providerConfigFromEnv(), targetRev.mediaUrl);
  }

  async listJobs(product?: string): Promise<StudioProductionJob[]> {
    if (product) await this.access.require(product);
    const rows = await this.database.db
      .select()
      .from(studio.studioProductionJobs)
      .where(
        and(
          this.access.condition(studio.studioProductionJobs.product),
          product
            ? eq(studio.studioProductionJobs.product, product)
            : undefined,
        ),
      )
      .orderBy(desc(studio.studioProductionJobs.createdAt))
      .limit(100);
    if (!rows.length) return [];
    const jobIds = rows.map((r) => r.id);
    const videos = await this.database.db
      .select({ id: studio.studioVideos.id, jobId: studio.studioVideos.jobId })
      .from(studio.studioVideos)
      .where(inArray(studio.studioVideos.jobId, jobIds));
    const videoByJob = new Map(
      videos.filter((v) => v.jobId).map((v) => [v.jobId!, v.id]),
    );
    return rows.map((row) => ({
      id: row.id,
      product: row.product,
      idempotencyKey: row.idempotencyKey,
      origin: row.origin as StudioOrigin,
      windowKey: row.windowKey,
      eventId: row.eventId,
      eventTitle: row.factSnapshot?.title ?? null,
      factVersion: row.factVersion,
      ruleVersionId: row.ruleVersionId,
      templateVersionId: row.templateVersionId,
      angle: row.angle as StudioAngle,
      providerTaskId: row.providerTaskId,
      productionState: row.productionState as StudioProductionState,
      qcReport: row.qcReport,
      estimatedCostCents: row.estimatedCostCents,
      reservedCostCents: row.reservedCostCents,
      actualCostCents: row.actualCostCents,
      error: row.error,
      attempts: row.attempts,
      videoId: videoByJob.get(row.id) ?? row.targetVideoId ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  }

  async jobDetail(id: string) {
    const [row] = await this.database.db
      .select()
      .from(studio.studioProductionJobs)
      .where(eq(studio.studioProductionJobs.id, id));
    if (!row) throw new NotFoundException('生产任务不存在');
    await this.access.require(row.product);
    return row;
  }

  async retryJob(id: string, actorId: string) {
    const [job] = await this.database.db
      .select()
      .from(studio.studioProductionJobs)
      .where(eq(studio.studioProductionJobs.id, id));
    if (!job) throw new NotFoundException('生产任务不存在');
    await this.access.require(job.product, true);

    if (job.productionState === 'ready') {
      throw new ConflictException('该任务已成功入库，无需重复执行');
    }

    // If a providerTaskId already exists, query its result instead of re-submitting to prevent double billing.
    const nextState = job.providerTaskId
      ? 'result_pending'
      : job.script
        ? 'pending_submit'
        : 'pending_verification';

    const [updated] = await this.database.db
      .update(studio.studioProductionJobs)
      .set({
        productionState: nextState,
        error: null,
        updatedAt: new Date(),
      })
      .where(eq(studio.studioProductionJobs.id, id))
      .returning();

    await this.database.db.insert(growth.auditLog).values({
      actorId,
      objectId: id,
      action: 'studio.job.retried',
      details: {
        fromState: job.productionState,
        nextState,
        preservedProviderTaskId: job.providerTaskId,
      },
    });
    return updated!;
  }

  async handleWebhook(
    rawBody: string,
    signature: string | undefined,
    payload: Record<string, unknown>,
  ) {
    const secret = env.VIDEO_PROVIDER_WEBHOOK_SECRET;
    if (!secret) {
      throw new ForbiddenException('未配置视频服务回调签名密钥');
    }
    if (!verifyVideoWebhookSignature(rawBody, signature, secret)) {
      throw new ForbiddenException('回调签名验证失败');
    }
    const providerTaskId = String(
      payload.providerTaskId ?? payload.taskId ?? '',
    );
    if (!providerTaskId) throw new BadRequestException('缺少 providerTaskId');

    const [job] = await this.database.db
      .select()
      .from(studio.studioProductionJobs)
      .where(eq(studio.studioProductionJobs.providerTaskId, providerTaskId));
    if (!job) return { ok: true, ignored: true };

    // Idempotent handling: ignore duplicate / out-of-order callbacks after terminal state.
    if (['ready', 'deprecated'].includes(job.productionState)) {
      return { ok: true, duplicate: true };
    }

    const status = String(payload.status ?? '');
    if (status === 'succeeded' || status === 'failed') {
      const actualCost =
        typeof payload.actualCostCents === 'number'
          ? Math.max(0, Math.round(payload.actualCostCents))
          : null;
      await this.database.db
        .update(studio.studioProductionJobs)
        .set({
          productionState: status === 'succeeded' ? 'result_pending' : 'failed',
          mediaUrl:
            typeof payload.mediaUrl === 'string'
              ? payload.mediaUrl
              : job.mediaUrl,
          coverUrl:
            typeof payload.coverUrl === 'string'
              ? payload.coverUrl
              : job.coverUrl,
          durationSec:
            typeof payload.durationSec === 'number'
              ? Math.round(payload.durationSec)
              : job.durationSec,
          actualCostCents: actualCost ?? job.actualCostCents,
          error:
            status === 'failed'
              ? String(payload.error ?? '外部视频服务回调失败')
              : null,
          updatedAt: new Date(),
        })
        .where(eq(studio.studioProductionJobs.id, job.id));

      if (actualCost !== null) {
        await this.database.db
          .insert(studio.studioBudgetLedger)
          .values({
            product: job.product,
            jobId: job.id,
            entryType: 'settled',
            amountCents: actualCost,
            providerBillingRef:
              typeof payload.billingRef === 'string'
                ? payload.billingRef
                : null,
            note: '外部视频服务回调结算',
          })
          .onConflictDoNothing();
      }
    }
    return { ok: true };
  }
}
