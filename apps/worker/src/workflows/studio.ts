import { and, desc, eq, gte, inArray, ne, sql } from 'drizzle-orm';
import { catalog, growth, studio, type Database } from '@guangmo/database';
import {
  buildProductResearchContext,
  computeBurstScore,
  computeCompositeScore,
  type StudioAngle,
  type StudioCategory,
  type StudioRuleWeights,
} from '@guangmo/contracts';
import {
  generateStudioScript,
  isVideoProviderConfigured,
  queryVideoRender,
  runStudioQualityChecks,
  submitVideoRender,
  VideoProviderTimeoutError,
  type VideoProviderConfig,
} from '@guangmo/agent';
import type { ModelConfig } from './research.js';

export function getZonedParts(date: Date, timeZone: string) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(date).map((p) => [p.type, p.value]),
  );
  return {
    dateKey: `${parts.year}-${parts.month}-${parts.day}`,
    hour: Number(parts.hour ?? 0),
    minute: Number(parts.minute ?? 0),
  };
}

async function selectApprovedTemplateVersion(
  db: Database,
  product: string,
  category: StudioCategory,
  preferredTemplateId?: string | null,
) {
  const templates = await db
    .select()
    .from(studio.studioTemplates)
    .where(
      and(
        eq(studio.studioTemplates.product, product),
        inArray(studio.studioTemplates.status, ['preferred', 'testing']),
        eq(studio.studioTemplates.autoAdopt, true),
      ),
    );
  const versionIds = templates
    .map((t) => t.currentVersionId)
    .filter((id): id is string => Boolean(id));
  if (!versionIds.length) return null;
  const versions = await db
    .select()
    .from(studio.studioTemplateVersions)
    .where(inArray(studio.studioTemplateVersions.id, versionIds));
  const versionMap = new Map(versions.map((v) => [v.id, v]));

  const matching = templates
    .map((t) => ({
      template: t,
      version: t.currentVersionId ? versionMap.get(t.currentVersionId) : null,
    }))
    .filter(
      (
        item,
      ): item is {
        template: typeof studio.studioTemplates.$inferSelect;
        version: typeof studio.studioTemplateVersions.$inferSelect;
      } =>
        Boolean(item.version) &&
        (item.template.id === preferredTemplateId ||
          item.version!.categories.includes(category)),
    );

  matching.sort((a, b) => {
    if (preferredTemplateId) {
      if (a.template.id === preferredTemplateId) return -1;
      if (b.template.id === preferredTemplateId) return 1;
    }
    if (a.template.status !== b.template.status) {
      return a.template.status === 'preferred' ? -1 : 1;
    }
    return b.template.updatedAt.getTime() - a.template.updatedAt.getTime();
  });
  return matching[0] ?? null;
}

async function remainingDailyBudget(
  db: Database,
  product: string,
  dailyBudgetCents: number,
): Promise<{ allowed: boolean; spentCents: number }> {
  if (dailyBudgetCents <= 0) return { allowed: true, spentCents: 0 };
  const since = new Date(Date.now() - 24 * 3600 * 1000);
  const [row] = await db
    .select({
      spent: sql<number>`coalesce(sum(case when ${studio.studioBudgetLedger.entryType} in ('reserved', 'settled') then ${studio.studioBudgetLedger.amountCents} else 0 end), 0)::int`,
    })
    .from(studio.studioBudgetLedger)
    .where(
      and(
        eq(studio.studioBudgetLedger.product, product),
        gte(studio.studioBudgetLedger.createdAt, since),
      ),
    );
  const spentCents = row?.spent ?? 0;
  return { allowed: spentCents < dailyBudgetCents, spentCents };
}

async function rankProductEvents(
  db: Database,
  product: string,
  categories: StudioCategory[],
  weights: StudioRuleWeights,
  burstMinDelta: number,
  burstBaselineFloor: number,
) {
  const events = await db
    .select()
    .from(studio.studioEvents)
    .where(
      and(
        eq(studio.studioEvents.product, product),
        eq(studio.studioEvents.verified, true),
        inArray(studio.studioEvents.category, categories),
      ),
    )
    .orderBy(desc(studio.studioEvents.capturedAt))
    .limit(100);

  if (!events.length) return [];
  const observations = await db
    .select()
    .from(studio.studioObservations)
    .where(
      inArray(
        studio.studioObservations.eventId,
        events.map((e) => e.id),
      ),
    )
    .orderBy(desc(studio.studioObservations.capturedAt));

  const obsByEvent = new Map<
    string,
    (typeof studio.studioObservations.$inferSelect)[]
  >();
  for (const obs of observations) {
    const list = obsByEvent.get(obs.eventId) ?? [];
    list.push(obs);
    obsByEvent.set(obs.eventId, list);
  }

  // Group latest values per metric to normalize within region/window
  const metricMax: Record<keyof StudioRuleWeights, number> = {
    search: 0,
    media: 0,
    social: 0,
    spread: 0,
  };
  const latestPerEvent = new Map<
    string,
    Partial<Record<keyof StudioRuleWeights, number | null>>
  >();

  for (const event of events) {
    const list = obsByEvent.get(event.id) ?? [];
    const metrics: Partial<Record<keyof StudioRuleWeights, number | null>> = {};
    for (const metric of ['search', 'media', 'social', 'spread'] as const) {
      const latest = list.find((o) => o.metric === metric && o.value !== null);
      if (latest && latest.value !== null) {
        metrics[metric] = latest.value;
        metricMax[metric] = Math.max(metricMax[metric], latest.value);
      } else {
        metrics[metric] = null;
      }
    }
    latestPerEvent.set(event.id, metrics);
  }

  return events
    .filter((event) => event.sources.some((s) => /^https?:\/\//i.test(s.url)))
    .map((event) => {
      const raw = latestPerEvent.get(event.id) ?? {};
      const normalized: Partial<
        Record<keyof StudioRuleWeights, number | null>
      > = {};
      for (const metric of ['search', 'media', 'social', 'spread'] as const) {
        const val = raw[metric];
        normalized[metric] =
          val !== null && val !== undefined && metricMax[metric] > 0
            ? (val / metricMax[metric]) * 100
            : null;
      }
      const composite = computeCompositeScore(normalized, weights);
      const list = obsByEvent.get(event.id) ?? [];
      const socialObs = list.filter(
        (o) => o.metric === 'social' && o.value !== null,
      );
      const currentObs = socialObs[0];
      const prevObs = socialObs[1];
      const hoursElapsed =
        currentObs && prevObs
          ? Math.max(
              0.25,
              (currentObs.capturedAt.getTime() - prevObs.capturedAt.getTime()) /
                3600000,
            )
          : 0;
      const distinctSources = new Set(list.map((o) => o.source)).size;
      const burst = computeBurstScore({
        previousValue: prevObs?.value ?? null,
        currentValue: currentObs?.value ?? null,
        hoursElapsed,
        newSourcesCount: Math.max(0, distinctSources - 1),
        minDelta: burstMinDelta,
        baselineFloor: burstBaselineFloor,
      });
      return {
        event,
        compositeScore: composite.score,
        burstScore: burst.eligible ? burst.score : null,
      };
    });
}

export async function reconcileStudioSchedules(db: Database, now = new Date()) {
  const activeProducts = await db
    .select({ id: catalog.products.id })
    .from(catalog.products)
    .where(eq(catalog.products.archived, false));

  for (const { id: product } of activeProducts) {
    const [rule] = await db
      .select()
      .from(studio.studioRuleVersions)
      .where(eq(studio.studioRuleVersions.product, product))
      .orderBy(desc(studio.studioRuleVersions.version))
      .limit(1);
    if (!rule || !rule.categories.length) continue;

    const zoned = getZonedParts(now, rule.timezone);
    const budget = await remainingDailyBudget(
      db,
      product,
      rule.dailyBudgetCents,
    );

    // 1. Daily Top-N schedule window (DST-safe in rule.timezone)
    if (
      zoned.hour * 60 + zoned.minute >=
      rule.dailyHour * 60 + rule.dailyMinute
    ) {
      const dailyKey = `${zoned.dateKey}@${String(rule.dailyHour).padStart(2, '0')}:${String(rule.dailyMinute).padStart(2, '0')}`;
      const [existingWindow] = await db
        .select({ id: studio.studioScheduleWindows.id })
        .from(studio.studioScheduleWindows)
        .where(
          and(
            eq(studio.studioScheduleWindows.product, product),
            eq(studio.studioScheduleWindows.kind, 'daily_top5'),
            eq(studio.studioScheduleWindows.windowKey, dailyKey),
          ),
        );
      if (!existingWindow) {
        if (!budget.allowed) {
          await db
            .insert(studio.studioScheduleWindows)
            .values({
              product,
              kind: 'daily_top5',
              windowKey: dailyKey,
              ruleVersionId: rule.id,
              status: 'skipped',
              jobsCreated: 0,
              skipReason: '当日预算已达上限，停止新增付费任务',
            })
            .onConflictDoNothing();
        } else {
          const ranked = (
            await rankProductEvents(
              db,
              product,
              rule.categories,
              rule.weights,
              rule.burstMinDelta,
              rule.burstBaselineFloor,
            )
          )
            .filter((item) => item.compositeScore !== null)
            .sort((a, b) => (b.compositeScore ?? -1) - (a.compositeScore ?? -1))
            .slice(0, rule.dailyTopN);

          let created = 0;
          for (const item of ranked) {
            const matched = await selectApprovedTemplateVersion(
              db,
              product,
              item.event.category as StudioCategory,
            );
            for (const angle of ['flash', 'explainer'] as StudioAngle[]) {
              const idempotencyKey = `daily:${product}:${dailyKey}:${item.event.id}:v${item.event.factVersion}:${angle}`;
              const [inserted] = await db
                .insert(studio.studioProductionJobs)
                .values({
                  product,
                  idempotencyKey,
                  origin: 'daily_top5',
                  windowKey: dailyKey,
                  eventId: item.event.id,
                  factVersion: item.event.factVersion,
                  factSnapshot: {
                    title: item.event.title,
                    summary: item.event.summary,
                    sources: item.event.sources,
                  },
                  ruleVersionId: rule.id,
                  templateVersionId: matched?.version.id ?? null,
                  angle,
                  selectionReason: `综合 Top${rule.dailyTopN}（得分 ${item.compositeScore}，规则 v${rule.version}）`,
                  productionState: 'pending_verification',
                })
                .onConflictDoNothing()
                .returning();
              if (inserted) created += 1;
            }
          }
          await db
            .insert(studio.studioScheduleWindows)
            .values({
              product,
              kind: 'daily_top5',
              windowKey: dailyKey,
              ruleVersionId: rule.id,
              status: created > 0 ? 'completed' : 'skipped',
              jobsCreated: created,
              skipReason:
                created > 0
                  ? null
                  : '窗口内无符合核验与观测门槛的事件，已跳过且不凑数',
            })
            .onConflictDoNothing();
        }
      }
    }

    // 2. Burst 3-hour window (max 8 windows / 24h, cross-plan event dedupe)
    if (rule.burstEnabled && budget.allowed) {
      const slot = Math.floor(
        zoned.hour / Math.max(1, rule.burstIntervalHours),
      );
      const burstKey = `${zoned.dateKey}#slot-${slot}`;
      const [existingBurst] = await db
        .select({ id: studio.studioScheduleWindows.id })
        .from(studio.studioScheduleWindows)
        .where(
          and(
            eq(studio.studioScheduleWindows.product, product),
            eq(studio.studioScheduleWindows.kind, 'burst'),
            eq(studio.studioScheduleWindows.windowKey, burstKey),
          ),
        );
      if (!existingBurst) {
        const recentJobs = await db
          .select({ eventId: studio.studioProductionJobs.eventId })
          .from(studio.studioProductionJobs)
          .where(
            and(
              eq(studio.studioProductionJobs.product, product),
              gte(
                studio.studioProductionJobs.createdAt,
                new Date(now.getTime() - 24 * 3600 * 1000),
              ),
            ),
          );
        const alreadyProducedEvents = new Set(
          recentJobs.map((j) => j.eventId).filter(Boolean),
        );

        const rankedBurst = (
          await rankProductEvents(
            db,
            product,
            rule.categories,
            rule.weights,
            rule.burstMinDelta,
            rule.burstBaselineFloor,
          )
        )
          .filter(
            (item) =>
              item.burstScore !== null &&
              !alreadyProducedEvents.has(item.event.id),
          )
          .sort((a, b) => (b.burstScore ?? -1) - (a.burstScore ?? -1))
          .slice(0, rule.burstMaxPerWindow);

        let created = 0;
        for (const item of rankedBurst) {
          const matched = await selectApprovedTemplateVersion(
            db,
            product,
            item.event.category as StudioCategory,
          );
          const idempotencyKey = `burst:${product}:${burstKey}:${item.event.id}:v${item.event.factVersion}:flash`;
          const [inserted] = await db
            .insert(studio.studioProductionJobs)
            .values({
              product,
              idempotencyKey,
              origin: 'burst',
              windowKey: burstKey,
              eventId: item.event.id,
              factVersion: item.event.factVersion,
              factSnapshot: {
                title: item.event.title,
                summary: item.event.summary,
                sources: item.event.sources,
              },
              ruleVersionId: rule.id,
              templateVersionId: matched?.version.id ?? null,
              angle: 'flash',
              selectionReason: `飙升热点窗口 ${burstKey}（飙升分 ${item.burstScore}，规则 v${rule.version}）`,
              productionState: 'pending_verification',
            })
            .onConflictDoNothing()
            .returning();
          if (inserted) created += 1;
        }
        await db
          .insert(studio.studioScheduleWindows)
          .values({
            product,
            kind: 'burst',
            windowKey: burstKey,
            ruleVersionId: rule.id,
            status: created > 0 ? 'completed' : 'skipped',
            jobsCreated: created,
            skipReason:
              created > 0
                ? null
                : '本 3 小时窗口无合格且未重复的飙升热点，已跳过',
          })
          .onConflictDoNothing();
      }
    }
  }
}

export async function executeStudioJob(
  db: Database,
  jobId: string,
  model: ModelConfig,
  providerConfig: VideoProviderConfig,
) {
  const [job] = await db
    .select()
    .from(studio.studioProductionJobs)
    .where(eq(studio.studioProductionJobs.id, jobId));
  if (!job) return;
  if (
    ['ready', 'failed', 'deprecated', 'fact_stale'].includes(
      job.productionState,
    )
  )
    return;

  // Stage 1: Verify facts & sources
  const event = job.eventId
    ? (
        await db
          .select()
          .from(studio.studioEvents)
          .where(eq(studio.studioEvents.id, job.eventId))
      )[0]
    : null;
  const snapshot =
    job.factSnapshot ??
    (event
      ? {
          title: event.title,
          summary: event.summary,
          sources: event.sources,
        }
      : null);
  const verified = Boolean(
    event?.verified &&
    snapshot &&
    snapshot.sources.some((s) => /^https?:\/\//i.test(s.url)),
  );

  if (job.productionState === 'pending_verification') {
    if (!verified) {
      await db
        .update(studio.studioProductionJobs)
        .set({
          productionState: 'failed',
          error:
            '缺少已核验事件或有效来源 URL，按合规门禁拒绝自动出片，请先补齐并核验事实。',
          updatedAt: new Date(),
        })
        .where(eq(studio.studioProductionJobs.id, job.id));
      return;
    }
    await db
      .update(studio.studioProductionJobs)
      .set({
        productionState: 'pending_script',
        factSnapshot: snapshot,
        error: null,
        updatedAt: new Date(),
      })
      .where(eq(studio.studioProductionJobs.id, job.id));
  }

  // Stage 2: Generate script & segments if missing
  let script = job.script;
  let segments = job.segments;
  let durationSec = job.durationSec;
  let title = snapshot?.title ?? '未命名视频';

  const templateVersion = job.templateVersionId
    ? (
        await db
          .select()
          .from(studio.studioTemplateVersions)
          .where(eq(studio.studioTemplateVersions.id, job.templateVersionId))
      )[0]
    : null;

  if (!script || !segments.length) {
    if (!model.apiKey || !model.model) {
      await db
        .update(studio.studioProductionJobs)
        .set({
          productionState: 'failed',
          error:
            '模型服务尚未配置，无法自动生成脚本，请先配置 OPENAI_API_KEY / RESEARCH_MODEL。',
          updatedAt: new Date(),
        })
        .where(eq(studio.studioProductionJobs.id, job.id));
      return;
    }
    const [product] = await db
      .select()
      .from(catalog.products)
      .where(eq(catalog.products.id, job.product));
    const baseRevision = job.baseRevisionId
      ? (
          await db
            .select()
            .from(studio.studioVideoRevisions)
            .where(eq(studio.studioVideoRevisions.id, job.baseRevisionId))
        )[0]
      : null;

    const generated = await generateStudioScript({
      eventTitle: snapshot!.title,
      factSummary: snapshot!.summary,
      sources: snapshot!.sources,
      angle: job.angle as StudioAngle,
      templateHook: templateVersion?.hook ?? '直接陈述核心事实与关键变化',
      templateSequence:
        templateVersion?.sequence ??
        '开头钩子 → 已证实事实 → 原因与影响 → 结尾总结',
      targetDurationSec: templateVersion?.durationSec ?? 45,
      productContext: buildProductResearchContext(product),
      editRequest: job.editRequest,
      editScene: job.editScene,
      previousScript: baseRevision?.script,
      apiKey: model.apiKey,
      baseURL: model.baseURL,
      model: model.model,
    });
    title = generated.title;
    script = generated.script;
    segments = generated.segments;
    durationSec = generated.durationSec;
    await db
      .update(studio.studioProductionJobs)
      .set({
        script,
        segments,
        durationSec,
        productionState: 'pending_submit',
        error: null,
        updatedAt: new Date(),
      })
      .where(eq(studio.studioProductionJobs.id, job.id));
  }

  // Stage 3: Submit or poll external video render provider
  if (!isVideoProviderConfigured(providerConfig)) {
    // Keep truthfully paused at pending_submit without faking a rendered video.
    await db
      .update(studio.studioProductionJobs)
      .set({
        productionState: 'pending_submit',
        error:
          '脚本已生成，等待配置外部视频生成服务（VIDEO_PROVIDER_BASE_URL / VIDEO_PROVIDER_API_KEY）后提交渲染。',
        updatedAt: new Date(),
      })
      .where(eq(studio.studioProductionJobs.id, job.id));
    return;
  }

  let providerTaskId = job.providerTaskId;
  let mediaUrl = job.mediaUrl;
  let coverUrl = job.coverUrl;
  let actualCostCents = job.actualCostCents;
  let billingRef: string | null = null;

  if (!providerTaskId) {
    // Budget check before paid submission
    const [rule] = job.ruleVersionId
      ? await db
          .select()
          .from(studio.studioRuleVersions)
          .where(eq(studio.studioRuleVersions.id, job.ruleVersionId))
      : [];
    const budget = await remainingDailyBudget(
      db,
      job.product,
      rule?.dailyBudgetCents ?? 0,
    );
    if (!budget.allowed) {
      await db
        .update(studio.studioProductionJobs)
        .set({
          productionState: 'failed',
          error: '当日预算余额不足，已阻止新增付费渲染任务并通知负责人。',
          updatedAt: new Date(),
        })
        .where(eq(studio.studioProductionJobs.id, job.id));
      return;
    }

    try {
      const submitted = await submitVideoRender(providerConfig, {
        idempotencyKey: job.idempotencyKey,
        title,
        angle: job.angle as StudioAngle,
        script,
        segments,
        canvasBinding: templateVersion?.canvasBinding ?? 'default-vertical',
        variables: templateVersion?.variables ?? [],
        durationSec: durationSec ?? 45,
        editRequest: job.editRequest,
        editScene: job.editScene,
      });
      providerTaskId = submitted.providerTaskId;
      mediaUrl = submitted.mediaUrl ?? mediaUrl;
      coverUrl = submitted.coverUrl ?? coverUrl;
      durationSec = submitted.durationSec ?? durationSec;
      actualCostCents = submitted.actualCostCents ?? actualCostCents;
      billingRef = submitted.billingRef ?? null;

      if (submitted.estimatedCostCents > 0) {
        await db
          .insert(studio.studioBudgetLedger)
          .values({
            product: job.product,
            jobId: job.id,
            entryType: 'reserved',
            amountCents: submitted.estimatedCostCents,
            note: `预占外部视频渲染费用（task: ${providerTaskId}）`,
          })
          .onConflictDoNothing();
      }
      await db
        .update(studio.studioProductionJobs)
        .set({
          providerTaskId,
          estimatedCostCents: submitted.estimatedCostCents,
          reservedCostCents: submitted.estimatedCostCents,
          productionState:
            submitted.status === 'succeeded'
              ? 'qc'
              : submitted.status === 'failed'
                ? 'failed'
                : 'rendering',
          mediaUrl,
          coverUrl,
          durationSec,
          actualCostCents,
          error: submitted.error ?? null,
          attempts: job.attempts + 1,
          updatedAt: new Date(),
        })
        .where(eq(studio.studioProductionJobs.id, job.id));

      if (submitted.status === 'failed' || submitted.status !== 'succeeded') {
        return;
      }
    } catch (error) {
      if (error instanceof VideoProviderTimeoutError) {
        await db
          .update(studio.studioProductionJobs)
          .set({
            productionState: 'result_pending',
            error: error.message,
            attempts: job.attempts + 1,
            updatedAt: new Date(),
          })
          .where(eq(studio.studioProductionJobs.id, job.id));
        return;
      }
      throw error;
    }
  } else if (
    ['rendering', 'result_pending', 'pending_submit'].includes(
      job.productionState,
    )
  ) {
    const queried = await queryVideoRender(providerConfig, providerTaskId);
    if (queried.status === 'queued' || queried.status === 'rendering') {
      await db
        .update(studio.studioProductionJobs)
        .set({ productionState: 'rendering', updatedAt: new Date() })
        .where(eq(studio.studioProductionJobs.id, job.id));
      return;
    }
    if (queried.status === 'failed') {
      await db
        .update(studio.studioProductionJobs)
        .set({
          productionState: 'failed',
          error: queried.error ?? '外部视频生成服务返回失败',
          actualCostCents: queried.actualCostCents ?? 0,
          updatedAt: new Date(),
        })
        .where(eq(studio.studioProductionJobs.id, job.id));
      if (queried.actualCostCents !== null) {
        await db
          .insert(studio.studioBudgetLedger)
          .values({
            product: job.product,
            jobId: job.id,
            entryType: 'settled',
            amountCents: queried.actualCostCents,
            providerBillingRef: queried.billingRef,
            note: '外部视频渲染失败终态结算',
          })
          .onConflictDoNothing();
      }
      return;
    }
    mediaUrl = queried.mediaUrl;
    coverUrl = queried.coverUrl;
    durationSec = queried.durationSec ?? durationSec;
    actualCostCents = queried.actualCostCents;
    billingRef = queried.billingRef;
  }

  // Stage 4: Automatic QC & Ingest into Video Library
  const siblingJob = job.eventId
    ? (
        await db
          .select({ script: studio.studioProductionJobs.script })
          .from(studio.studioProductionJobs)
          .where(
            and(
              eq(studio.studioProductionJobs.eventId, job.eventId),
              eq(studio.studioProductionJobs.windowKey, job.windowKey),
              ne(studio.studioProductionJobs.id, job.id),
            ),
          )
          .limit(1)
      )[0]
    : null;

  const qcReport = runStudioQualityChecks({
    verifiedFact: verified,
    sources: snapshot?.sources ?? [],
    angle: job.angle as StudioAngle,
    script,
    segments,
    durationSec,
    mediaUrl,
    siblingScript: siblingJob?.script,
  });

  if (actualCostCents !== null) {
    await db
      .insert(studio.studioBudgetLedger)
      .values({
        product: job.product,
        jobId: job.id,
        entryType: 'settled',
        amountCents: actualCostCents,
        providerBillingRef: billingRef,
        note: `外部视频渲染完成结算（task: ${providerTaskId ?? 'manual'}）`,
      })
      .onConflictDoNothing();
  }

  await db.transaction(async (tx) => {
    const finalState = qcReport.passed ? 'ready' : 'qc';
    await tx
      .update(studio.studioProductionJobs)
      .set({
        mediaUrl,
        coverUrl,
        durationSec,
        qcReport,
        actualCostCents,
        productionState: finalState,
        error: qcReport.passed
          ? null
          : qcReport.checks
              .filter((c) => !c.passed)
              .map((c) => `${c.label}：${c.detail}`)
              .join('；'),
        updatedAt: new Date(),
      })
      .where(eq(studio.studioProductionJobs.id, job.id));

    if (job.targetVideoId) {
      // Save as new revision on existing video
      const existingRevs = await tx
        .select({ version: studio.studioVideoRevisions.version })
        .from(studio.studioVideoRevisions)
        .where(eq(studio.studioVideoRevisions.videoId, job.targetVideoId));
      const nextVer =
        existingRevs.reduce((max, r) => Math.max(max, r.version), 0) + 1;
      const [rev] = await tx
        .insert(studio.studioVideoRevisions)
        .values({
          videoId: job.targetVideoId,
          parentId: job.baseRevisionId,
          jobId: job.id,
          version: nextVer,
          mediaUrl,
          coverUrl,
          durationSec,
          script,
          segments,
          editRequest: job.editRequest,
          editScene: job.editScene,
          providerTaskId,
          renderStatus: finalState,
          createdBy: job.createdBy,
        })
        .returning();
      await tx
        .update(studio.studioVideos)
        .set({
          currentRevisionId: rev!.id,
          productionState: finalState,
          qcReport,
          updatedAt: new Date(),
        })
        .where(eq(studio.studioVideos.id, job.targetVideoId));
    } else {
      // Create new video & revision v1
      const [existingVideo] = await tx
        .select({ id: studio.studioVideos.id })
        .from(studio.studioVideos)
        .where(eq(studio.studioVideos.jobId, job.id));
      if (!existingVideo) {
        const [video] = await tx
          .insert(studio.studioVideos)
          .values({
            product: job.product,
            jobId: job.id,
            eventId: job.eventId,
            factVersion: job.factVersion,
            ruleVersionId: job.ruleVersionId,
            templateId: templateVersion?.templateId ?? null,
            templateVersionId: job.templateVersionId,
            origin: job.origin,
            angle: job.angle,
            title,
            editorialStatus: 'unprocessed',
            productionState: finalState,
            selectionReason: job.selectionReason,
            sources: snapshot?.sources ?? [],
            qcReport,
          })
          .returning();
        const [rev] = await tx
          .insert(studio.studioVideoRevisions)
          .values({
            videoId: video!.id,
            jobId: job.id,
            version: 1,
            mediaUrl,
            coverUrl,
            durationSec,
            script,
            segments,
            providerTaskId,
            renderStatus: finalState,
            createdBy: job.createdBy,
          })
          .returning();
        await tx
          .update(studio.studioVideos)
          .set({ currentRevisionId: rev!.id })
          .where(eq(studio.studioVideos.id, video!.id));
      }
    }

    await tx.insert(growth.auditLog).values({
      actorId: job.createdBy,
      objectId: job.id,
      action: 'studio.job.completed',
      details: {
        productionState: finalState,
        providerTaskId,
        qcPassed: qcReport.passed,
      },
    });
  });
}

export async function reconcileStudioJobs(
  db: Database,
  model: ModelConfig,
  providerConfig: VideoProviderConfig,
) {
  await reconcileStudioSchedules(db);
  const activeStates = isVideoProviderConfigured(providerConfig)
    ? [
        'pending_verification',
        'pending_script',
        'pending_submit',
        'rendering',
        'result_pending',
      ]
    : ['pending_verification', 'pending_script'];

  const jobs = await db
    .select({ id: studio.studioProductionJobs.id })
    .from(studio.studioProductionJobs)
    .where(inArray(studio.studioProductionJobs.productionState, activeStates))
    .orderBy(studio.studioProductionJobs.createdAt)
    .limit(10);

  for (const job of jobs) {
    await executeStudioJob(db, job.id, model, providerConfig).catch(
      async (error: unknown) => {
        const message =
          error instanceof Error
            ? error.message.slice(0, 1000)
            : '生产任务异常';
        await db
          .update(studio.studioProductionJobs)
          .set({
            productionState: 'failed',
            error: message,
            updatedAt: new Date(),
          })
          .where(eq(studio.studioProductionJobs.id, job.id));
      },
    );
  }
}
