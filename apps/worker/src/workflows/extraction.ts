import { randomUUID } from 'node:crypto';
import { UnrecoverableError } from 'bullmq';
import { and, eq, ne } from 'drizzle-orm';
import {
  auth,
  catalog,
  growth,
  canAccessProduct,
  requestScore,
  type Database,
} from '@guangmo/database';
import {
  buildProductResearchContext,
  canonicalizeUrl,
  COLLECTION_WORKFLOW_VERSION,
  extractionErrorCategoryLabels,
  type ResearchEventData,
} from '@guangmo/contracts';
import {
  classifyExtractionError,
  dedupeCandidates,
  extractCandidates,
  extractCandidatesWithTime,
  hasReadableEvidence,
} from '@guangmo/agent';

const extractionHandlers: Record<string, typeof extractCandidates> = {
  'research-to-intelligence/v1': extractCandidates,
  [COLLECTION_WORKFLOW_VERSION]: extractCandidatesWithTime,
};

export interface ExtractionJob {
  extractionId: string;
  generation: number;
}
export function extractionJobId(id: string, generation: number) {
  return `extract-${id}-${generation}`;
}
export async function executeExtraction(
  db: Database,
  job: ExtractionJob,
  attempt: number,
  model: {
    apiKey?: string;
    baseURL?: string;
    model?: string;
  },
) {
  const [stage] = await db
    .select()
    .from(growth.researchExtractions)
    .where(eq(growth.researchExtractions.id, job.extractionId));
  if (
    !stage ||
    stage.generation !== job.generation ||
    stage.status === 'succeeded'
  )
    return;
  const requestId = randomUUID();
  const attemptTime = new Date();
  const handler = extractionHandlers[stage.workflowVersion];
  if (!handler) throw new UnrecoverableError('不支持此工作流版本');
  const [owner] = await db
    .select()
    .from(auth.user)
    .where(eq(auth.user.id, stage.createdBy));
  if (!owner || owner.disabled || !['admin', 'operator'].includes(owner.role))
    throw new UnrecoverableError('发起成员已无执行权限');
  const [run] = await db
    .select()
    .from(growth.researchRuns)
    .where(eq(growth.researchRuns.id, stage.runId));
  if (!run || run.status !== 'succeeded' || !run.result)
    throw new UnrecoverableError('研究报告尚未完成');
  if (!(await canAccessProduct(db, owner.id, run.product, true)))
    throw new UnrecoverableError('产品已归档或产品权限已撤销');
  await db
    .update(growth.researchExtractions)
    .set({
      status: 'running',
      attempts: attempt,
      error: null,
      errorCategory: null,
      lastAttemptAt: attemptTime,
      requestId,
    })
    .where(eq(growth.researchExtractions.id, stage.id));
  const events = await db
    .select()
    .from(growth.runEvents)
    .where(eq(growth.runEvents.runId, run.id));
  const sources = events.flatMap(
    ({ data }: { data: ResearchEventData | null }) =>
      data?.kind === 'source' && data.url
        ? [{ url: data.url, title: data.title }]
        : [],
  );
  const unavailableUrls = events.flatMap(
    ({ data }: { data: ResearchEventData | null }) =>
      data?.kind === 'source_unavailable' && data.url ? [data.url] : [],
  );
  if (!hasReadableEvidence(run.result, sources, unavailableUrls)) {
    await db.transaction(async (tx) => {
      await tx
        .update(growth.researchExtractions)
        .set({
          status: 'succeeded',
          outcome: 'empty_no_body',
          error: null,
          errorCategory: null,
          completedAt: new Date(),
        })
        .where(eq(growth.researchExtractions.id, stage.id));
      await tx.insert(growth.runEvents).values({
        runId: run.id,
        message:
          '无可提炼情报：本次未取得有效网页正文，无需自动重试，请补充来源或手工补录',
      });
      await tx.insert(growth.auditLog).values({
        actorId: stage.createdBy,
        objectId: stage.id,
        action: 'extraction.completed',
        details: {
          runId: run.id,
          requestId,
          count: 0,
          outcome: 'empty_no_body',
          workflowVersion: stage.workflowVersion,
        },
      });
    });
    return;
  }
  const [product] = run.product
    ? await db
        .select()
        .from(catalog.products)
        .where(eq(catalog.products.id, run.product))
    : [];
  await db.insert(growth.runEvents).values({
    runId: run.id,
    message: `开始整理情报（第 ${attempt} 次 · 请求 ${requestId.slice(0, 8)}）`,
  });
  let candidates;
  try {
    candidates = await handler({
      report: run.result,
      goal: `${buildProductResearchContext(product)}。所有候选均属于产品 ${run.product}。研究目标：${run.goal}`,
      sources,
      unavailableUrls,
      apiKey: model.apiKey,
      baseURL: model.baseURL,
      model: model.model,
    });
  } catch (error) {
    const classified = classifyExtractionError(error);
    if (!classified.retryable) throw new UnrecoverableError(classified.reason);
    throw error;
  }
  if (!(await canAccessProduct(db, owner.id, run.product, true)))
    throw new UnrecoverableError('产品权限已撤销或产品已归档');
  await db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(growth.researchExtractions)
      .where(eq(growth.researchExtractions.id, stage.id))
      .for('update');
    if (
      !current ||
      current.generation !== job.generation ||
      current.status === 'succeeded'
    )
      return;
    const existingCandidates = await tx
      .select({
        payload: growth.intelligenceCandidates.payload,
        position: growth.intelligenceCandidates.position,
      })
      .from(growth.intelligenceCandidates)
      .where(eq(growth.intelligenceCandidates.runId, run.id));
    const existingKeys = new Set(
      existingCandidates.map((row) => {
        const url = row.payload.sources[0]?.url
          ? canonicalizeUrl(row.payload.sources[0].url)
          : '';
        const titleKey = row.payload.title
          .trim()
          .toLowerCase()
          .replace(/\s+/g, ' ');
        return `${url}::${titleKey}`;
      }),
    );
    const deduped = dedupeCandidates(candidates, existingKeys);
    const nextPosition =
      existingCandidates.reduce((max, row) => Math.max(max, row.position), -1) +
      1;
    if (deduped.length) {
      const inserted = await tx
        .insert(growth.intelligenceCandidates)
        .values(
          deduped.map((payload, offset) => ({
            extractionId: stage.id,
            runId: run.id,
            position: nextPosition + offset,
            payload: { ...payload, product: run.product! },
          })),
        )
        .onConflictDoNothing()
        .returning();
      for (const candidate of inserted)
        await requestScore(
          tx as unknown as Database,
          'candidate',
          candidate.id,
          stage.createdBy,
        );
    }
    const totalCount = existingCandidates.length + deduped.length;
    const outcome = totalCount > 0 ? 'candidates' : 'empty_no_facts';
    await tx
      .update(growth.researchExtractions)
      .set({
        status: 'succeeded',
        outcome,
        error: null,
        errorCategory: null,
        completedAt: new Date(),
      })
      .where(eq(growth.researchExtractions.id, stage.id));
    await tx.insert(growth.runEvents).values({
      runId: run.id,
      message:
        totalCount > 0
          ? `情报整理完成，共 ${totalCount} 条候选`
          : '情报整理完成：报告无可提炼的新事实（0 条候选）',
    });
    await tx.insert(growth.auditLog).values({
      actorId: stage.createdBy,
      objectId: stage.id,
      action: 'extraction.completed',
      details: {
        runId: run.id,
        requestId,
        count: totalCount,
        outcome,
        workflowVersion: stage.workflowVersion,
      },
    });
  });
}
export async function failExtraction(
  db: Database,
  job: ExtractionJob,
  attempts: number,
  final: boolean,
  error: Error,
) {
  const classified = classifyExtractionError(error);
  const isFinal = final || !classified.retryable;
  const now = new Date();
  const [stage] = await db
    .update(growth.researchExtractions)
    .set({
      status: isFinal ? 'failed' : 'queued',
      attempts,
      errorCategory: classified.category,
      error: classified.reason.slice(0, 1000),
      lastAttemptAt: now,
      completedAt: isFinal ? now : null,
    })
    .where(
      and(
        eq(growth.researchExtractions.id, job.extractionId),
        eq(growth.researchExtractions.generation, job.generation),
        ne(growth.researchExtractions.status, 'succeeded'),
      ),
    )
    .returning();
  if (stage) {
    const categoryLabel = extractionErrorCategoryLabels[classified.category];
    await db.insert(growth.runEvents).values({
      runId: stage.runId,
      message: isFinal
        ? `情报整理失败（${categoryLabel}，已尝试 ${attempts} 次）：${classified.reason}`
        : `情报整理中断（${categoryLabel}），准备第 ${attempts + 1} 次尝试：${classified.reason}`,
    });
  }
}
