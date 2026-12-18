import { and, eq, sql } from 'drizzle-orm';
import { auth, catalog, studio, type Database } from '@guangmo/database';
import {
  createRemix,
  queryRemix,
  MagicLightApiError,
  MagicLightAuthError,
} from '@guangmo/agent';
import { videoRemixInput } from '@guangmo/contracts';
const {
  studioCloneRuns: runs,
  studioVideos: videos,
  studioVideoRevisions: versions,
} = studio;
type Run = typeof runs.$inferSelect;
export async function reconcileRemix(
  db: Database,
  row: Run,
  session: { baseUrl: string; accessToken: string },
) {
  const { baseUrl, accessToken } = session;
  const current = and(eq(runs.id, row.id), eq(runs.generationStatus, 'queued'));
  const fail = async (message: string, stage = 'failed') =>
    db
      .update(runs)
      .set({
        stage,
        generationStatus: 'failed',
        generationErrorMessage: message,
        updatedAt: new Date(),
      })
      .where(current);
  const age = Date.now() - row.updatedAt.getTime();
  const uncertain =
    '提交结果暂无法确认，请先在 MagicLight 工具箱核实，避免重复扣费';
  if (!row.generationTaskId) {
    if (row.stage !== 'waiting') {
      if (age > 180000) await fail(uncertain, 'unknown');
      return;
    }
    const authorized = await canOperateStudio(
      db,
      row.product,
      row.createdBy ?? '',
    );
    if (!authorized) return fail('产品授权已失效，未提交生成');
    const input = videoRemixInput.safeParse({
      requestId: row.id,
      product: row.product,
      schemaVersion: Number(row.remoteTaskId.split(':')[1]),
      title: row.title,
      sourceVideoUrl: row.sourceVideoUrl,
      references: row.remixReferences,
      durationSec: row.durationSec,
      prompt: row.requirements,
      model: row.generationModel,
      ratio: row.generationRatio,
      resolution: row.generationResolution,
      seconds: row.generationDurationSec,
    });
    if (!input.success) return fail('任务参数已失效，请重新创建');
    // Claim before the chargeable POST. A lost response must never trigger a second charge.
    const claim = await db
      .update(runs)
      .set({ stage: 'submitting', updatedAt: new Date() })
      .where(and(current, eq(runs.stage, 'waiting')));
    if (!claim.rowCount) return;
    try {
      const id = await createRemix(baseUrl, accessToken, input.data);
      await db
        .update(runs)
        .set({
          generationTaskId: id,
          stage: 'generating',
          updatedAt: new Date(),
        })
        .where(current);
    } catch (error) {
      if (error instanceof MagicLightAuthError)
        return fail('授权已过期，请管理员刷新 MagicLight 连接');
      if (
        error instanceof MagicLightApiError &&
        error.code &&
        Number(error.code) !== 200 &&
        Number(error.code) < 500
      )
        return fail(error.message.slice(0, 250));
      return fail(uncertain, 'unknown');
    }
    return;
  }
  let result;
  try {
    result = await queryRemix(
      baseUrl,
      accessToken,
      row.generationTaskId,
      row.sourceVideoUrl,
    );
  } catch (error) {
    if (age > 3600000)
      return fail('持续无法读取生成结果，请在工具箱核实', 'unknown');
    throw error;
  }
  if (!result) {
    if (age > 86400000)
      return fail('生成超过 24 小时，请在工具箱核实', 'unknown');
    return;
  }
  const mediaUrl = result.url;
  if (!mediaUrl) return fail(result.error);
  // Complete the run and its first revision atomically even with multiple pollers.
  await db.transaction(async (tx) => {
    const done = await tx
      .update(runs)
      .set({
        stage: 'completed',
        generationStatus: 'ready',
        outputVideoUrl: mediaUrl,
        updatedAt: new Date(),
      })
      .where(current);
    if (!done.rowCount) return;
    const [video] = await tx
      .insert(videos)
      .values({
        product: row.product,
        title: row.title,
        origin: 'clone',
        angle: 'flash',
        selectionReason: `MagicLight 视频改编 · ${row.generationModel}`,
        sources: [
          {
            title: '改编原片',
            url: row.sourceVideoUrl,
            publisher: 'MagicLight',
            publishedAt: null,
            excerpt: '',
          },
        ],
      })
      .returning({ id: videos.id });
    const [rev] = await tx
      .insert(versions)
      .values({
        videoId: video!.id,
        version: 1,
        mediaUrl,
        durationSec: row.generationDurationSec,
        script: row.requirements,
        providerTaskId: `v2v:${row.generationTaskId}`,
        createdBy: row.createdBy,
      })
      .returning({ id: versions.id });
    await tx
      .update(videos)
      .set({ currentRevisionId: rev!.id })
      .where(eq(videos.id, video!.id));
    await tx
      .update(runs)
      .set({ videoId: video!.id })
      .where(eq(runs.id, row.id));
  });
}

export async function canOperateStudio(
  db: Database,
  product: string,
  actor: string,
) {
  const { products: p, productMembers: m } = catalog;
  const u = auth.user;
  const [authorized] = await db
    .select({ id: u.id })
    .from(u)
    .innerJoin(p, eq(p.id, product))
    .leftJoin(m, and(eq(m.productId, p.id), eq(m.userId, u.id)))
    .where(
      and(
        eq(u.id, actor),
        eq(u.disabled, false),
        eq(p.archived, false),
        sql`(${u.role}='admin' or (${u.role}='operator' and ${m.userId} is not null))`,
      ),
    );
  return !!authorized;
}
