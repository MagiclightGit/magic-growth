import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, sql, inArray } from 'drizzle-orm';
import { growth, studio } from '@guangmo/database';
import {
  remixIssue,
  remixReferenceIssue,
  type TikTokInput,
  type VideoRemixInput,
} from '@guangmo/contracts';
import { getRemixConfig } from '@guangmo/agent';
import { inspectRemixMedia } from './remix-media.js';
import type {
  StudioCategory,
  SelectCloneRevisionInput,
  StudioCloneCreateInput,
  StudioCloneGenerateInput,
  StudioCloneRun,
  StudioCloneUpdateScriptInput,
  StudioSegment,
} from '@guangmo/contracts';
import {
  createMagicLightClone,
  generateMagicLightClone,
  getMagicLightCloneTask,
  identifyMagicLightProduct,
  runCloneQualityChecks,
  updateMagicLightCloneScript,
  uploadMagicLightCloneMedia,
  type MagicLightRemoteCloneDetail,
} from '@guangmo/agent';
import { DatabaseService } from '../../platform/database.module.js';
import { ProductAccess } from '../products/product-access.service.js';
import { MagicLightService } from './magiclight.service.js';
import { StudioTemplatesService } from './studio-templates.service.js';

function decodeURIComponentSafe(path: string) {
  try {
    return decodeURIComponent(path);
  } catch {
    throw new BadRequestException('原片链接无效');
  }
}
const ALLOWED_VIDEO_EXTS = new Set(['mp4', 'mov', 'webm', 'm4v']);
const ALLOWED_IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp']);

function transportRun(
  row: typeof studio.studioCloneRuns.$inferSelect,
): StudioCloneRun {
  return {
    id: row.id,
    product: row.product,
    remoteTaskId: row.remoteTaskId,
    title: row.title,
    sourceVideoUrl: row.sourceVideoUrl,
    remixReferences: row.remixReferences,
    trimStartSec: row.trimStartSec,
    trimEndSec: row.trimEndSec,
    durationSec: row.durationSec,
    language: row.language,
    productName: row.productName,
    sellingPoints: row.sellingPoints ?? [],
    requirements: row.requirements,
    productImages: row.productImages ?? [],
    runStatus: row.runStatus,
    stage: row.stage,
    analysisResult: row.analysisResult ?? null,
    errorMessage: row.errorMessage,
    generationStatus: row.generationStatus,
    generationTaskId: row.generationTaskId,
    generationModel: row.generationModel,
    generationRatio: row.generationRatio,
    generationResolution: row.generationResolution,
    generationDurationSec: row.generationDurationSec,
    outputVideoUrl: row.outputVideoUrl,
    generationErrorMessage: row.generationErrorMessage,
    qcReport: row.qcReport ?? null,
    videoId: row.videoId,
    promotedTemplateId: row.promotedTemplateId,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function buildSegmentsFromClone(result: StudioCloneRun['analysisResult']): {
  script: string;
  segments: StudioSegment[];
} {
  if (!result || !result.shots.length) {
    return { script: '', segments: [] };
  }
  const keys: StudioSegment['key'][] = [
    'opening',
    'fact',
    'explainer',
    'ending',
  ];
  const segments: StudioSegment[] = result.shots.map((shot, idx) => ({
    key:
      idx === 0
        ? 'opening'
        : idx === result.shots.length - 1
          ? 'ending'
          : keys[Math.min(idx, 2)]!,
    label: `镜头 ${shot.index}${shot.shotType ? ` · ${shot.shotType}` : ''}`,
    startSec: shot.startSec,
    endSec: shot.endSec,
    narration: shot.voiceover?.text || shot.description,
    caption:
      shot.onScreenText
        ?.map((item) => item.adapted)
        .filter(Boolean)
        .join(' / ') || shot.description.slice(0, 120),
    visualCue: shot.prompt,
  }));
  const script = result.shots
    .map(
      (shot) =>
        `[${shot.startSec}s-${shot.endSec}s] ${shot.voiceover?.text || shot.description}\nPrompt: ${shot.prompt}`,
    )
    .join('\n\n');
  return { script, segments };
}

@Injectable()
export class StudioCloneService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(ProductAccess) private readonly access: ProductAccess,
    @Inject(MagicLightService) private readonly magicLight: MagicLightService,
    @Inject(StudioTemplatesService)
    private readonly templates: StudioTemplatesService,
  ) {}

  async uploadPublishingMedia(
    product: string,
    ext: string,
    buffer: Buffer,
    remix = false,
  ) {
    await this.access.require(product, true);
    const formats: Record<string, [string, boolean]> = {
      mp4: ['video/mp4', buffer.toString('latin1', 4, 8) === 'ftyp'],
      m4v: ['video/mp4', buffer.toString('latin1', 4, 8) === 'ftyp'],
      mov: [
        'video/quicktime',
        ['ftyp', 'moov', 'mdat', 'wide'].includes(
          buffer.toString('latin1', 4, 8),
        ),
      ],
      webm: ['video/webm', buffer.toString('hex', 0, 4) === '1a45dfa3'],
      jpg: ['image/jpeg', buffer.toString('hex', 0, 3) === 'ffd8ff'],
      jpeg: ['image/jpeg', buffer.toString('hex', 0, 3) === 'ffd8ff'],
      png: ['image/png', buffer.toString('hex', 0, 8) === '89504e470d0a1a0a'],
      webp: [
        'image/webp',
        buffer.toString('latin1', 0, 4) === 'RIFF' &&
          buffer.toString('latin1', 8, 12) === 'WEBP',
      ],
    };
    const format = formats[ext];
    if (!format?.[1])
      throw new BadRequestException('文件内容与格式不符，请检查视频或封面');
    return this.uploadMedia({
      ext,
      buffer,
      contentType: format[0],
      remixProduct: remix ? product : undefined,
    });
  }

  async uploadMedia(params: {
    remixProduct?: string;
    ext: string;
    contentType: string;
    buffer: Buffer;
  }) {
    const ext = params.ext.toLowerCase().replace(/[^a-z0-9]/g, '');
    const isVideo = ALLOWED_VIDEO_EXTS.has(ext);
    const isImage = ALLOWED_IMAGE_EXTS.has(ext);
    if (!isVideo && !isImage) {
      throw new BadRequestException(
        '仅支持上传 mp4 / mov / webm 视频或 png / jpg / webp 图片',
      );
    }
    if (!params.buffer || params.buffer.length === 0) {
      throw new BadRequestException('上传文件为空');
    }
    if (isImage && params.buffer.length > 10 * 1024 * 1024) {
      throw new BadRequestException('商品图片不能超过 10 MB');
    }
    if (isVideo && params.buffer.length > 60 * 1024 * 1024) {
      throw new BadRequestException('上传视频不能超过 60 MB');
    }

    return this.magicLight.withSession((session) =>
      uploadMagicLightCloneMedia({
        remixProduct: params.remixProduct,
        baseUrl: session.baseUrl,
        accessToken: session.accessToken,
        region: session.region,
        cdnHost: session.cdnHost,
        extension: ext,
        contentType: params.contentType,
        buffer: params.buffer,
      }),
    );
  }

  async identifyProduct(imageUrl: string) {
    return this.magicLight.withSession((session) =>
      identifyMagicLightProduct(session.baseUrl, session.accessToken, imageUrl),
    );
  }

  async listTikTok(product: string, id?: string) {
    await this.access.require(product, true);
    const t = studio.tiktokImports;
    return this.database.db
      .select({
        id: t.id,
        product: t.product,
        link: t.link,
        start: t.start,
        seconds: t.seconds,
        status: t.status,
        clip: t.clip,
        error: t.error,
      })
      .from(t)
      .where(and(eq(t.product, product), id ? eq(t.id, id) : undefined))
      .orderBy(desc(t.updatedAt))
      .limit(10);
  }
  async importTikTok(input: TikTokInput, actor: string) {
    await this.access.require(input.product, true);
    const t = studio.tiktokImports;
    return this.database.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`tiktok:${input.product}`},0))`,
      );
      const [old] = await tx
        .select()
        .from(t)
        .where(
          and(
            eq(t.product, input.product),
            eq(t.link, input.link),
            eq(t.start, input.start),
            eq(t.seconds, input.seconds),
          ),
        );
      if (old && old.status !== 'failed') return { id: old.id };
      const active = await tx
        .select({ id: t.id })
        .from(t)
        .where(
          and(
            eq(t.product, input.product),
            inArray(t.status, ['queued', 'running']),
          ),
        )
        .limit(4);
      if (active.length >= 4)
        throw new ConflictException('当前产品有 4 个视频正在导入，请稍后再试');
      const [row] = await tx
        .insert(t)
        .values({ ...input, createdBy: actor })
        .onConflictDoUpdate({
          target: [t.product, t.link, t.start, t.seconds],
          set: {
            status: 'queued',
            error: null,
            createdBy: actor,
            updatedAt: new Date(),
          },
        })
        .returning({ id: t.id });
      return row!;
    });
  }
  async uploadRemixReference(
    product: string,
    modelId: string,
    ext: string,
    buffer: Buffer,
  ) {
    await this.access.require(product, true);
    const { meta, contentType } = await inspectRemixMedia(buffer, ext);
    const { url } = await this.magicLight.withSession(async (session) => {
      const config = await getRemixConfig(session.baseUrl, session.accessToken);
      const model = config.models.find((item) => item.modelId === modelId);
      if (!model) throw new BadRequestException('当前模型不可用，请刷新后重试');
      const problem = remixReferenceIssue(
        model,
        [{ ...meta, url: `${session.cdnHost}/reference.${ext}` }],
        0,
      );
      if (problem) throw new BadRequestException(problem);
      return uploadMagicLightCloneMedia({
        baseUrl: session.baseUrl,
        accessToken: session.accessToken,
        cdnHost: session.cdnHost,
        region: session.region,
        remixProduct: product,
        buffer,
        extension: ext,
        contentType,
      });
    });
    const metadata = { ...meta, url };
    await this.database.db
      .insert(studio.studioRemixUploads)
      .values({ url, product, metadata });
    return metadata;
  }

  async remixConfig(product: string) {
    await this.access.require(product, true);
    return this.magicLight.withSession((s) =>
      getRemixConfig(s.baseUrl, s.accessToken),
    );
  }
  async createRemix(input: VideoRemixInput, actor: string) {
    await this.access.require(input.product, true);
    // Only trust metadata probed at upload, never the browser's duration or type.
    if (input.references.length) {
      const uploads = studio.studioRemixUploads;
      const rows = await this.database.db
        .select()
        .from(uploads)
        .where(
          and(
            eq(uploads.product, input.product),
            inArray(
              uploads.url,
              input.references.map((r) => r.url),
            ),
          ),
        );
      const byUrl = new Map(rows.map((r) => [r.url, r.metadata]));
      input = {
        ...input,
        references: input.references.map((r) => {
          const stored = byUrl.get(r.url);
          if (!stored || stored.type !== r.type)
            throw new BadRequestException('参考素材无效，请在当前产品重新上传');
          return stored;
        }),
      };
    }
    const config = await this.magicLight.withSession(async (s) => {
      const prefix =
        s.cdnHost.replace(/\/+$/, '') + `/video-clone/remix/${input.product}/`;
      if (
        !input.sourceVideoUrl.startsWith(prefix) ||
        !/^[-a-f0-9]{36}\.[a-z0-9]+$/i.test(
          input.sourceVideoUrl.slice(prefix.length),
        )
      )
        throw new BadRequestException('请重新上传源视频');
      return getRemixConfig(s.baseUrl, s.accessToken);
    });
    const issue = remixIssue(config, input);
    if (issue) throw new BadRequestException(issue);
    const runs = studio.studioCloneRuns;
    const [row] = await this.database.db
      .insert(runs)
      .values({
        id: input.requestId,
        product: input.product,
        createdBy: actor,
        remoteTaskId: `v2v:${input.schemaVersion}:${input.requestId}`,
        title: input.title,
        sourceVideoUrl: input.sourceVideoUrl,
        remixReferences: input.references,
        trimEndSec: input.durationSec,
        durationSec: input.durationSec,
        requirements: input.prompt,
        runStatus: 'ready',
        stage: 'waiting',
        generationStatus: 'queued',
        generationModel: input.model,
        generationRatio: input.ratio,
        generationResolution: input.resolution,
        generationDurationSec: input.seconds,
      })
      .onConflictDoNothing()
      .returning();
    if (!row)
      throw new ConflictException('该请求已提交，请刷新任务列表，勿重复扣费');
    return transportRun(row);
  }

  async list(product?: string): Promise<StudioCloneRun[]> {
    if (product) await this.access.require(product);
    const rows = await this.database.db
      .select()
      .from(studio.studioCloneRuns)
      .where(
        and(
          this.access.condition(studio.studioCloneRuns.product),
          product ? eq(studio.studioCloneRuns.product, product) : undefined,
        ),
      )
      .orderBy(desc(studio.studioCloneRuns.createdAt))
      .limit(50);
    return rows.map(transportRun);
  }

  async detail(id: string, sync = false): Promise<StudioCloneRun> {
    const [row] = await this.database.db
      .select()
      .from(studio.studioCloneRuns)
      .where(eq(studio.studioCloneRuns.id, id))
      .limit(1);
    if (!row) throw new NotFoundException('爆款复刻任务不存在');
    await this.access.require(row.product);
    if (
      sync &&
      !row.remoteTaskId.startsWith('v2v:') &&
      (row.runStatus === 'parsing' || row.generationStatus === 'queued')
    ) {
      const updated = await this.syncFromRemote(row);
      return transportRun(updated);
    }
    return transportRun(row);
  }

  async create(
    input: StudioCloneCreateInput,
    actorId: string,
  ): Promise<StudioCloneRun> {
    await this.access.require(input.product, true);
    const { product, ...payload } = input;
    const path = decodeURIComponentSafe(
      new URL(payload.sourceVideoUrl).pathname,
    );
    if (
      path.includes('/video-clone/remix/') &&
      !path.startsWith(`/video-clone/remix/${product}/`)
    )
      throw new BadRequestException('请选择当前产品的原片');

    const remote = await this.magicLight.withSession((session) =>
      createMagicLightClone(session.baseUrl, session.accessToken, payload),
    );

    const [created] = await this.database.db
      .insert(studio.studioCloneRuns)
      .values({
        product,
        remoteTaskId: remote.taskId,
        title:
          remote.result?.overview.title ||
          payload.productName ||
          '爆款视频复刻任务',
        sourceVideoUrl: remote.sourceVideoUrl || payload.sourceVideoUrl,
        trimStartSec: remote.trimStartSec,
        trimEndSec: remote.trimEndSec,
        durationSec: remote.durationSec ?? payload.durationSec ?? null,
        language: remote.language || payload.language,
        productName: remote.productName || payload.productName,
        sellingPoints: remote.sellingPoints.length
          ? remote.sellingPoints
          : payload.sellingPoints,
        requirements: remote.requirements || payload.requirements,
        productImages: remote.productImages.length
          ? remote.productImages
          : payload.productImages,
        runStatus: remote.runStatus,
        stage: remote.stage,
        analysisResult: remote.result,
        errorMessage: remote.errorMessage,
        generationStatus: remote.generationStatus,
        generationTaskId: remote.generationTaskId,
        generationModel: remote.generationModel,
        generationRatio: remote.generationRatio || '9:16',
        generationResolution: remote.generationDefinition || '720',
        generationDurationSec: remote.generationDurationSec,
        outputVideoUrl: remote.outputVideoUrl,
        generationErrorMessage: remote.generationErrorMessage,
        createdBy: actorId,
      })
      .returning();

    await this.database.db.insert(growth.auditLog).values({
      actorId,
      objectId: created!.id,
      action: 'studio.clone.created',
      details: {
        product,
        remoteTaskId: remote.taskId,
        productName: payload.productName,
      },
    });
    return transportRun(created!);
  }

  async updateScript(
    id: string,
    input: StudioCloneUpdateScriptInput,
    actorId: string,
  ): Promise<StudioCloneRun> {
    const [row] = await this.database.db
      .select()
      .from(studio.studioCloneRuns)
      .where(eq(studio.studioCloneRuns.id, id))
      .limit(1);
    if (!row) throw new NotFoundException('爆款复刻任务不存在');
    await this.access.require(row.product, true);
    if (row.remoteTaskId.startsWith('v2v:'))
      throw new ConflictException('视频改编不支持修改拆解脚本');
    if (row.runStatus !== 'ready') {
      throw new ConflictException('拆解尚未完成，暂无法修改脚本');
    }

    const remote = await this.magicLight.withSession((session) =>
      updateMagicLightCloneScript(
        session.baseUrl,
        session.accessToken,
        row.remoteTaskId,
        input,
      ),
    );
    const updated = await this.applyRemoteDetail(row, remote, true);
    await this.database.db.insert(growth.auditLog).values({
      actorId,
      objectId: row.id,
      action: 'studio.clone.script_updated',
      details: {
        product: row.product,
        remoteTaskId: row.remoteTaskId,
        title: input.result.overview.title,
      },
    });
    return transportRun(updated);
  }

  async generate(
    id: string,
    input: StudioCloneGenerateInput,
    actorId: string,
  ): Promise<StudioCloneRun> {
    const [row] = await this.database.db
      .select()
      .from(studio.studioCloneRuns)
      .where(eq(studio.studioCloneRuns.id, id))
      .limit(1);
    if (!row) throw new NotFoundException('爆款复刻任务不存在');
    await this.access.require(row.product, true);
    if (row.remoteTaskId.startsWith('v2v:'))
      throw new ConflictException('视频改编请使用新建任务');
    if (row.runStatus !== 'ready') {
      throw new ConflictException('请等待 AI 拆解完成后再发起生成');
    }

    const remote = await this.magicLight.withSession((session) =>
      generateMagicLightClone(
        session.baseUrl,
        session.accessToken,
        row.remoteTaskId,
        input,
      ),
    );
    const updated = await this.applyRemoteDetail(row, remote);
    await this.database.db.insert(growth.auditLog).values({
      actorId,
      objectId: row.id,
      action: 'studio.clone.generate_requested',
      details: {
        product: row.product,
        remoteTaskId: row.remoteTaskId,
        model: input.model,
        ratio: input.ratio,
        durationSec: input.durationSec,
      },
    });
    return transportRun(updated);
  }

  async selectRevision(
    id: string,
    input: SelectCloneRevisionInput,
    actorId: string,
  ) {
    const {
      studioCloneRuns: runs,
      studioVideos: videos,
      studioVideoRevisions: versions,
      socialJobs: jobs,
    } = studio;
    return this.database.db.transaction(async (tx) => {
      const [run] = await tx
        .select()
        .from(runs)
        .where(eq(runs.id, id))
        .for('update');
      if (!run) throw new NotFoundException('复刻任务不存在');
      await this.access.require(run.product, true);
      if (
        !run.videoId ||
        run.generationStatus === 'queued' ||
        run.runStatus === 'parsing'
      )
        throw new ConflictException('请等待复刻任务完成后再选用');
      const [video] = await tx
        .select()
        .from(videos)
        .where(and(eq(videos.id, run.videoId), eq(videos.product, run.product)))
        .for('update');
      if (
        !video ||
        video.currentRevisionId !== input.currentRevisionId ||
        video.revision !== input.revision
      )
        throw new ConflictException('视频已更新，请刷新历史成片后重新选择');
      if (
        video.factStale ||
        video.productionState !== 'ready' ||
        video.editorialStatus === 'rejected'
      )
        throw new ConflictException('当前视频不可选用，请检查视频库状态');
      const [target] = await tx
        .select()
        .from(versions)
        .where(
          and(
            eq(versions.videoId, video.id),
            eq(versions.id, input.revisionId),
            eq(versions.renderStatus, 'ready'),
          ),
        );
      if (!target?.mediaUrl?.startsWith('https://'))
        throw new BadRequestException('该版本不属于此视频或未生成有效成片');
      if (target.id === video.currentRevisionId) return transportRun(run);
      const [pending] = await tx
        .select({ id: jobs.id })
        .from(jobs)
        .where(
          and(
            eq(jobs.videoId, video.id),
            inArray(jobs.status, ['queued', 'uploading', 'pending', 'unknown']),
          ),
        )
        .limit(1);
      if (pending)
        throw new ConflictException('尚有未完成的发布任务，请先到发布中心处理');
      const qcReport = runCloneQualityChecks({
        outputVideoUrl: target.mediaUrl,
        durationSec: target.durationSec,
        analysisResult: null,
        archivedSegments: target.segments,
      });
      if (!qcReport.passed)
        throw new ConflictException(
          '该版本的时长或分镜提示词未通过 QA，暂不能选用',
        );
      const updatedAt = new Date();
      await tx
        .update(videos)
        .set({
          currentRevisionId: target.id,
          revision: video.revision + 1,
          qcReport,
          updatedAt,
        })
        .where(eq(videos.id, video.id));
      const [saved] = await tx
        .update(runs)
        .set({
          outputVideoUrl: target.mediaUrl,
          generationDurationSec: target.durationSec,
          qcReport,
          updatedAt,
        })
        .where(eq(runs.id, id))
        .returning();
      await tx.insert(growth.auditLog).values({
        actorId,
        objectId: id,
        action: 'studio.clone.revision_selected',
        details: {
          product: run.product,
          videoId: video.id,
          previousRevisionId: video.currentRevisionId,
          revisionId: target.id,
        },
      });
      return transportRun(saved!);
    });
  }

  async promoteToTemplate(id: string, actorId: string) {
    const [row] = await this.database.db
      .select()
      .from(studio.studioCloneRuns)
      .where(eq(studio.studioCloneRuns.id, id))
      .limit(1);
    if (!row) throw new NotFoundException('爆款复刻任务不存在');
    await this.access.require(row.product, true);
    if (row.remoteTaskId.startsWith('v2v:'))
      throw new ConflictException('视频改编仅可复用提示词');
    if (!row.analysisResult) {
      throw new ConflictException('拆解结果尚未就绪，无法沉淀为模板');
    }

    const { overview, assets, shots } = row.analysisResult;
    const sequence = shots
      .map(
        (shot) =>
          `镜头${shot.index}（${shot.startSec}-${shot.endSec}s${shot.shotType ? `·${shot.shotType}` : ''}）：${shot.description}`,
      )
      .join(' → ')
      .slice(0, 2000);
    const hook = (
      shots[0]?.voiceover?.text ||
      shots[0]?.description ||
      overview.adaptationPlan
    ).slice(0, 500);
    const variables = assets.map((asset) => asset.label).slice(0, 12);

    const created = await this.templates.create(
      {
        product: row.product,
        name: `${overview.title.slice(0, 80)}（爆款复刻模板）`,
        hook,
        sequence,
        categories: ['creator_economy' as StudioCategory],
        variables: variables.length ? variables : ['商品图', '核心卖点'],
        durationSec: Math.max(
          5,
          Math.min(
            180,
            Math.round(row.generationDurationSec ?? overview.durationSec),
          ),
        ),
        source: `爆款复刻沉淀（MagicLight Task ${row.remoteTaskId}）`,
        canvasBinding: `magiclight:video-clone:${row.remoteTaskId}`,
        canvasVerified: Boolean(row.outputVideoUrl),
      },
      actorId,
    );

    await this.database.db
      .update(studio.studioCloneRuns)
      .set({ promotedTemplateId: created.id, updatedAt: new Date() })
      .where(eq(studio.studioCloneRuns.id, row.id));

    await this.database.db.insert(growth.auditLog).values({
      actorId,
      objectId: row.id,
      action: 'studio.clone.promoted_template',
      details: { product: row.product, templateId: created.id },
    });
    return created;
  }

  private async syncFromRemote(
    row: typeof studio.studioCloneRuns.$inferSelect,
  ) {
    const remote = await this.magicLight.withSession((session) =>
      getMagicLightCloneTask(
        session.baseUrl,
        session.accessToken,
        row.remoteTaskId,
      ),
    );
    return this.applyRemoteDetail(row, remote);
  }

  private async applyRemoteDetail(
    row: typeof studio.studioCloneRuns.$inferSelect,
    remote: MagicLightRemoteCloneDetail,
    scriptOnly = false,
  ) {
    // A script save can echo the provider's latest render, not the chosen version.
    const keepSelection =
      scriptOnly && !!row.videoId && row.generationStatus === 'ready';
    const analysisResult = remote.result ?? row.analysisResult;
    const title =
      analysisResult?.overview.title ||
      row.title ||
      row.productName ||
      '爆款复刻视频';
    let qcReport = row.qcReport;
    let videoId = row.videoId;

    const readyToLand =
      remote.generationStatus === 'ready' && Boolean(remote.outputVideoUrl);
    if (!keepSelection && readyToLand && remote.outputVideoUrl) {
      qcReport = runCloneQualityChecks({
        outputVideoUrl: remote.outputVideoUrl,
        durationSec:
          remote.generationDurationSec ??
          analysisResult?.overview.durationSec ??
          null,
        analysisResult,
      });
      videoId = await this.deliverToVideoLibrary({
        row,
        title,
        analysisResult,
        outputVideoUrl: remote.outputVideoUrl,
        durationSec:
          remote.generationDurationSec ??
          (analysisResult
            ? Math.round(analysisResult.overview.durationSec)
            : null),
        generationTaskId: remote.generationTaskId,
        qcReport,
      });
    }

    const [updated] = await this.database.db
      .update(studio.studioCloneRuns)
      .set({
        title,
        runStatus: remote.runStatus,
        stage: remote.stage,
        analysisResult,
        productImages: remote.productImages.length
          ? remote.productImages
          : row.productImages,
        errorMessage: remote.errorMessage,
        generationStatus: keepSelection ? undefined : remote.generationStatus,
        generationTaskId: remote.generationTaskId,
        generationModel: remote.generationModel || row.generationModel,
        generationRatio: remote.generationRatio || row.generationRatio,
        generationResolution:
          remote.generationDefinition || row.generationResolution,
        generationDurationSec: keepSelection
          ? undefined
          : (remote.generationDurationSec ?? row.generationDurationSec),
        outputVideoUrl: keepSelection ? undefined : remote.outputVideoUrl,
        generationErrorMessage: remote.generationErrorMessage,
        qcReport: keepSelection ? undefined : qcReport,
        videoId,
        updatedAt: new Date(),
      })
      .where(eq(studio.studioCloneRuns.id, row.id))
      .returning();

    return updated!;
  }

  private async deliverToVideoLibrary(params: {
    row: typeof studio.studioCloneRuns.$inferSelect;
    title: string;
    analysisResult: StudioCloneRun['analysisResult'];
    outputVideoUrl: string;
    durationSec: number | null;
    generationTaskId: string | null;
    qcReport: NonNullable<StudioCloneRun['qcReport']>;
  }): Promise<string> {
    const db = this.database.db;
    const providerTaskKey =
      params.generationTaskId || `clone:${params.row.remoteTaskId}`;
    const { script, segments } = buildSegmentsFromClone(params.analysisResult);

    return db.transaction(async (tx) => {
      if (params.row.videoId) {
        const [existingRev] = await tx
          .select({ id: studio.studioVideoRevisions.id })
          .from(studio.studioVideoRevisions)
          .where(
            and(
              eq(studio.studioVideoRevisions.videoId, params.row.videoId),
              eq(studio.studioVideoRevisions.providerTaskId, providerTaskKey),
            ),
          )
          .limit(1);
        if (existingRev) return params.row.videoId;

        const [latestRev] = await tx
          .select({
            id: studio.studioVideoRevisions.id,
            version: studio.studioVideoRevisions.version,
          })
          .from(studio.studioVideoRevisions)
          .where(eq(studio.studioVideoRevisions.videoId, params.row.videoId))
          .orderBy(desc(studio.studioVideoRevisions.version))
          .limit(1);

        const nextVersion = (latestRev?.version ?? 0) + 1;
        const [newRev] = await tx
          .insert(studio.studioVideoRevisions)
          .values({
            videoId: params.row.videoId,
            parentId: latestRev?.id ?? null,
            version: nextVersion,
            mediaUrl: params.outputVideoUrl,
            durationSec: params.durationSec,
            script,
            segments,
            providerTaskId: providerTaskKey,
            renderStatus: 'ready',
            createdBy: params.row.createdBy,
          })
          .returning();

        await tx
          .update(studio.studioVideos)
          .set({
            title: params.title,
            productionState: 'ready',
            qcReport: params.qcReport,
            currentRevisionId: newRev!.id,
            updatedAt: new Date(),
          })
          .where(eq(studio.studioVideos.id, params.row.videoId));

        return params.row.videoId;
      }

      const [video] = await tx
        .insert(studio.studioVideos)
        .values({
          product: params.row.product,
          origin: 'clone',
          angle: 'flash',
          title: params.title,
          editorialStatus: 'unprocessed',
          productionState: 'ready',
          selectionReason: `MagicLight 爆款视频复刻（${params.row.generationModel || 'Seedance'} · ${params.row.generationRatio || '9:16'}）`,
          sources: [
            {
              title: '爆款原视频参考',
              url: params.row.sourceVideoUrl,
              publisher: 'MagicLight',
              publishedAt: null,
              excerpt: '',
            },
          ],
          qcReport: params.qcReport,
        })
        .returning();

      const [rev] = await tx
        .insert(studio.studioVideoRevisions)
        .values({
          videoId: video!.id,
          version: 1,
          mediaUrl: params.outputVideoUrl,
          durationSec: params.durationSec,
          script,
          segments,
          providerTaskId: providerTaskKey,
          renderStatus: 'ready',
          createdBy: params.row.createdBy,
        })
        .returning();

      await tx
        .update(studio.studioVideos)
        .set({ currentRevisionId: rev!.id })
        .where(eq(studio.studioVideos.id, video!.id));

      return video!.id;
    });
  }
}
