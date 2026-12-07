import { and, eq, gte, isNotNull, lt, sql } from 'drizzle-orm';
import { analyzeTrendOpportunities } from '@guangmo/agent';
import {
  buildProductResearchContext,
  candidateInput,
  trendBatchWindow,
  trendKeywordKey,
  trendOpportunityScore,
  trendPeriods,
  trendPeriodLabels,
  type TrendsSnapshot,
} from '@guangmo/contracts';
import {
  auth,
  canAccessProduct,
  catalog,
  collection,
  growth,
  type Database,
} from '@guangmo/database';
import type { ModelConfig } from './research.js';
import { setTimeout as delay } from 'node:timers/promises';

const { collectionRuns, feedSources } = collection;
const dailyLimit = 5;

export function trendSignals(snapshot: TrendsSnapshot) {
  return trendPeriods.flatMap((period) => {
    const series = snapshot.periods?.[period];
    return series?.status === 'succeeded'
      ? series.data.rising.map((item) => ({
          ...item,
          period: trendPeriodLabels[period],
          url: series.url,
        }))
      : [];
  });
}

export async function analyzeCollectionTrends(
  snapshot: TrendsSnapshot,
  keyword: string,
  market: string,
  product: typeof catalog.products.$inferSelect | undefined,
  model: ModelConfig,
): Promise<NonNullable<TrendsSnapshot['analysis']>> {
  const signals = trendSignals(snapshot).filter(
    ({ query }) => query.length >= 2 && query.length <= 200,
  );
  if (!signals.length)
    return {
      status: 'succeeded',
      model: model.model ?? '',
      result: {
        version: 1,
        opportunities: [],
        evidence: [],
        coverageNote: '本次可用周期未返回可进入研究的上升查询。',
      },
    };
  const { apiKey, model: modelName, baseURL } = model;
  if (!apiKey || !modelName)
    return { status: 'failed', reason: '机会分析模型尚未配置' };
  const analyze = async () =>
    analyzeTrendOpportunities({
      keyword,
      market,
      productContext: buildProductResearchContext(product),
      signals: trendPeriods.flatMap((period) =>
        signals
          .filter((signal) => signal.period === trendPeriodLabels[period])
          .slice(0, 15),
      ),
      apiKey,
      baseURL,
      model: modelName,
    });
  for (let attempt = 0; ; attempt++) {
    try {
      return {
        status: 'succeeded',
        model: modelName,
        result: await analyze(),
      };
    } catch (error) {
      const providerError = error as {
        statusCode?: number;
        isRetryable?: boolean;
      };
      const transient =
        providerError?.statusCode === 429 ||
        providerError?.isRetryable === true;
      if (transient && attempt < 2) {
        await delay(5_000 * 2 ** attempt);
        continue;
      }
      return {
        status: 'failed',
        reason: transient
          ? '研究模型服务暂时不可用，自动重试后仍失败，已保留趋势数据'
          : '研究服务或结构化校验失败，已保留趋势数据',
      };
    }
  }
}

export async function publishTrendBatches(db: Database, now = new Date()) {
  const { end: today } = trendBatchWindow(now);
  const localDay = sql<string>`to_char(${collectionRuns.createdAt} at time zone 'Asia/Shanghai', 'YYYY-MM-DD')`;
  const batches = await db
    .selectDistinct({ product: feedSources.product, day: localDay })
    .from(collectionRuns)
    .innerJoin(feedSources, eq(feedSources.id, collectionRuns.sourceId))
    .where(
      and(
        lt(collectionRuns.createdAt, today),
        isNotNull(feedSources.trendsKeyword),
        sql`${collectionRuns.trends}->'analysis'->>'status' = 'succeeded'`,
        sql`${collectionRuns.trends}->'publication' is null`,
      ),
    )
    .orderBy(localDay, feedSources.product);
  for (const { product, day } of batches) {
    const start = new Date(day + 'T00:00:00+08:00');
    const end = new Date(start.getTime() + 86_400_000);
    await db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${'trend-batch:' + product + ':' + day}, 0))`,
      );
      const runs = await tx
        .select({ run: collectionRuns, source: feedSources })
        .from(collectionRuns)
        .innerJoin(feedSources, eq(feedSources.id, collectionRuns.sourceId))
        .where(
          and(
            isNotNull(feedSources.trendsKeyword),
            gte(collectionRuns.createdAt, start),
            lt(collectionRuns.createdAt, end),
            eq(feedSources.product, product),
          ),
        );
      if (
        runs.some(
          ({ run }) =>
            run.status === 'queued' ||
            run.status === 'running' ||
            run.trends?.publication,
        )
      )
        return;
      const eligible = [];
      for (const { run, source } of runs) {
        const snapshot = run.trends;
        if (
          run.status !== 'succeeded' ||
          snapshot?.analysis?.status !== 'succeeded'
        )
          continue;
        const [actor] = await tx
          .select({ role: auth.user.role })
          .from(auth.user)
          .where(eq(auth.user.id, run.actorId));
        if (
          actor?.role !== 'admin' ||
          !(await canAccessProduct(tx, run.actorId, product, true))
        )
          continue;
        eligible.push({
          run,
          source,
          snapshot,
          analysis: snapshot.analysis.result,
        });
      }
      const ranked = eligible
        .flatMap((item) =>
          item.analysis.opportunities.map((opportunity) => ({
            ...item,
            opportunity,
          })),
        )
        .sort(
          (left, right) =>
            trendOpportunityScore(right.opportunity) -
              trendOpportunityScore(left.opportunity) ||
            left.source.market.localeCompare(right.source.market) ||
            left.opportunity.query.localeCompare(right.opportunity.query) ||
            left.run.id.localeCompare(right.run.id),
        );
      const publications = new Map<
        string,
        NonNullable<TrendsSnapshot['publication']>['entries']
      >();
      let count = 0;
      for (const { opportunity, run, source, snapshot, analysis } of ranked) {
        if (count >= dailyLimit) break;
        const key = trendKeywordKey(opportunity.query);
        const signal = trendSignals(snapshot).find(
          ({ query }) => trendKeywordKey(query) === key,
        );
        if (!signal) continue;
        const findings = [
          ['搜索意图', opportunity.intent],
          ['竞品缺口', opportunity.gap],
          ['付费假设（待验证）', opportunity.payment],
        ] as const;
        const sources = new Map<
          string,
          { url: string; title: string; evidence: string }
        >();
        for (const [label, finding] of findings) {
          for (const id of finding.evidenceIds) {
            const evidence = analysis.evidence[id - 1];
            if (!evidence) continue;
            const existing = sources.get(evidence.url);
            const basis = `${label}｜${finding.conclusion}`;
            sources.set(evidence.url, {
              ...evidence,
              evidence: existing
                ? `${existing.evidence}\n${basis}`.slice(0, 1000)
                : basis,
            });
          }
        }
        const [candidate] = await tx
          .insert(growth.intelligenceCandidates)
          .values({
            collectionRunId: run.id,
            feedItemKey: `trend-opportunity:${source.market}:${key}`,
            payload: candidateInput.parse({
              title: opportunity.query,
              summary: [
                `目标人群｜${opportunity.audience}`,
                ...findings.map(
                  ([label, finding]) => `${label}｜${finding.conclusion}`,
                ),
                `待验证｜${opportunity.payment.uncertainty}`,
              ].join('\n'),
              product,
              market: source.market,
              vertical: source.vertical,
              category: source.category,
              claimType: 'analysis',
              publishedAt: null,
              language: null,
              tags: ['搜索趋势', '机会分析'],
              suggestedAction: `${opportunity.test.action}\n成功指标｜${opportunity.test.successMetric}`,
              sources: [
                {
                  url: signal.url,
                  title: 'Google Trends 相关上升查询',
                  evidence: `${signal.period}｜${source.market}｜种子词「${source.trendsKeyword}」的相关上升词「${signal.query}」，来源标记 ${signal.label}。`,
                },
                ...sources.values(),
              ],
            }),
          })
          .onConflictDoNothing()
          .returning({ id: growth.intelligenceCandidates.id });
        if (!candidate) continue;
        const entries = publications.get(run.id) ?? [];
        entries.push({
          query: opportunity.query,
          candidateId: candidate.id,
          rank: ++count,
        });
        publications.set(run.id, entries);
      }
      for (const { run } of runs) {
        const snapshot = run.trends;
        if (
          run.status !== 'succeeded' ||
          snapshot?.analysis?.status !== 'succeeded'
        )
          continue;
        const entries = publications.get(run.id) ?? [];
        await tx
          .update(collectionRuns)
          .set({
            trends: { ...snapshot, publication: { day, entries } },
            added: entries.length,
          })
          .where(eq(collectionRuns.id, run.id));
      }
    });
  }
}
