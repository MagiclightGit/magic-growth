import {
  ConflictException,
  ServiceUnavailableException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, gte, inArray, isNull, or, sql } from 'drizzle-orm';
import {
  canonicalizeUrl,
  trendBatchWindow,
  trendKeywordKey,
  trendOpportunityScore,
  trendPeriods,
  trendPeriodLabels,
  type FeedSourceInput,
  type TrendRecommendation,
  type TrendsSourceInput,
  type TrendsSourceUpdate,
} from '@guangmo/contracts';
import { collection, growth, requestCollectionRun } from '@guangmo/database';
import { DatabaseService } from '../../platform/database.module.js';
import { ProductAccess } from '../products/product-access.service.js';

const { feedSources, collectionRuns } = collection;

function trendsFields({
  keyword,
  market,
  vertical,
}: Omit<TrendsSourceInput, 'product'>) {
  const url =
    'https://trends.google.com/trends/explore?' +
    new URLSearchParams({
      q: keyword.toLowerCase(),
      geo: market === 'UK' ? 'GB' : 'US',
      date: 'today 3-m',
    });
  return { name: keyword, url, market, vertical };
}

@Injectable()
export class SourcesService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(ProductAccess) private readonly access: ProductAccess,
  ) {}

  async list(kind: 'feed' | 'trends' = 'feed', product?: string) {
    const sources = await this.database.db
      .select()
      .from(feedSources)
      .where(
        and(
          this.access.condition(feedSources.product),
          isNull(feedSources.archivedAt),
          product ? eq(feedSources.product, product) : undefined,
          kind === 'feed'
            ? isNull(feedSources.trendsKeyword)
            : sql`${feedSources.trendsKeyword} is not null`,
        ),
      )
      .orderBy(feedSources.name, feedSources.id)
      .limit(100);
    if (!sources.length) return [];
    const runs = await this.database.db
      .selectDistinctOn([collectionRuns.sourceId])
      .from(collectionRuns)
      .where(
        inArray(
          collectionRuns.sourceId,
          sources.map((source) => source.id),
        ),
      )
      .orderBy(
        collectionRuns.sourceId,
        desc(collectionRuns.createdAt),
        desc(collectionRuns.id),
      );
    const latestBySource = new Map(runs.map((run) => [run.sourceId, run]));
    return sources.map((source) => ({
      ...source,
      latest: latestBySource.get(source.id) ?? null,
    }));
  }

  private async source(id: string, write = false) {
    const [source] = await this.database.db
      .select()
      .from(feedSources)
      .where(eq(feedSources.id, id));
    if (!source) throw new NotFoundException('来源不存在');
    await this.access.require(source.product, write);
    if (write && source.archivedAt)
      throw new NotFoundException('来源已删除或替换');
    return source;
  }

  async history(id: string) {
    const source = await this.source(id);
    return this.database.db
      .select()
      .from(collectionRuns)
      .where(eq(collectionRuns.sourceId, source.id))
      .orderBy(desc(collectionRuns.createdAt), desc(collectionRuns.id))
      .limit(20);
  }

  async create(
    input: FeedSourceInput,
    actorId: string,
    trendsKeyword?: string,
  ) {
    await this.access.require(input.product, true);
    return this.database.db.transaction(async (tx) => {
      const [source] = await tx
        .insert(feedSources)
        .values({
          ...input,
          trendsKeyword,
          canonicalUrl: canonicalizeUrl(input.url),
          createdBy: actorId,
        })
        .onConflictDoNothing()
        .returning();
      if (!source) throw new ConflictException('该产品下已登记此来源');
      await tx.insert(growth.auditLog).values({
        actorId: actorId,
        objectId: source.id,
        action: 'source.created',
      });
      return source;
    });
  }

  async trends(product: string) {
    await this.access.require(product);
    const { day: closedDay, start, end } = trendBatchWindow();
    const today = new Date(end.getTime() + 28_800_000)
      .toISOString()
      .slice(0, 10);
    const rows = await this.database.db
      .select({ run: collectionRuns, source: feedSources })
      .from(collectionRuns)
      .innerJoin(feedSources, eq(feedSources.id, collectionRuns.sourceId))
      .where(
        and(
          eq(feedSources.product, product),
          sql`${feedSources.trendsKeyword} is not null`,
          or(
            gte(collectionRuns.createdAt, start),
            inArray(collectionRuns.status, ['queued', 'running']),
          ),
        ),
      );
    const current = rows.filter(({ run }) => run.createdAt >= end);
    const closed = rows.filter(
      ({ run }) => run.createdAt >= start && run.createdAt < end,
    );
    const progress = {
      queued: 0,
      collecting: 0,
      analyzing: 0,
      failed: 0,
    };
    for (const { run } of rows) {
      if (run.status === 'queued') progress.queued++;
      else if (run.status === 'running') {
        if (run.trends?.analysis?.status === 'running') progress.analyzing++;
        else progress.collecting++;
      } else if (run.status === 'failed' && run.createdAt >= end)
        progress.failed++;
    }
    const analyzed = current.some(
      ({ run }) =>
        run.status === 'succeeded' &&
        run.trends?.analysis?.status === 'succeeded',
    );
    const published =
      !analyzed &&
      closed.some(({ run }) => run.trends?.publication?.day === closedDay);
    const selected = analyzed ? current : published ? closed : [];
    const candidateTable = growth.intelligenceCandidates;
    const ids = published
      ? selected.flatMap(
          ({ run }) =>
            run.trends?.publication?.entries.map(
              ({ candidateId }) => candidateId,
            ) ?? [],
        )
      : [];
    const candidates = ids.length
      ? await this.database.db
          .select({ id: candidateTable.id, status: candidateTable.status })
          .from(candidateTable)
          .where(
            and(
              inArray(candidateTable.id, ids),
              sql`${candidateTable.payload}->>'product' = ${product}`,
            ),
          )
      : [];
    const statuses = new Map(candidates.map(({ id, status }) => [id, status]));
    const recommendations: TrendRecommendation[] = [];
    for (const { run, source } of selected) {
      const snapshot = run.trends;
      if (
        run.status !== 'succeeded' ||
        snapshot?.analysis?.status !== 'succeeded'
      )
        continue;
      const { result } = snapshot.analysis;
      for (const opportunity of result.opportunities) {
        const entry = snapshot.publication?.entries.find(
          ({ query }) => query === opportunity.query,
        );
        const candidateStatus = entry
          ? statuses.get(entry.candidateId)
          : undefined;
        if (published && (!entry || !candidateStatus)) continue;
        for (const period of trendPeriods) {
          const series = snapshot.periods?.[period];
          if (series?.status !== 'succeeded') continue;
          const signal = series.data.rising.find(
            ({ query }) =>
              trendKeywordKey(query) === trendKeywordKey(opportunity.query),
          );
          if (!signal) continue;
          recommendations.push({
            opportunity,
            evidence: result.evidence,
            candidateId: entry?.candidateId ?? null,
            status: candidateStatus ?? null,
            rank: entry?.rank ?? 0,
            market: source.market,
            seed: source.trendsKeyword ?? '',
            trendUrl: series.url,
            signal: `${trendPeriodLabels[period]} · ${signal.label}`,
          });
          break;
        }
      }
    }
    recommendations.sort(
      published
        ? (left, right) => left.rank - right.rank
        : (left, right) =>
            trendOpportunityScore(right.opportunity) -
              trendOpportunityScore(left.opportunity) ||
            left.market.localeCompare(right.market) ||
            left.opportunity.query.localeCompare(right.opportunity.query) ||
            left.seed.localeCompare(right.seed),
    );
    const deduped = new Map<string, TrendRecommendation>();
    for (const result of recommendations) {
      const key = `${result.market}:${trendKeywordKey(result.opportunity.query)}`;
      if (!deduped.has(key)) deduped.set(key, result);
    }
    return {
      configured: Boolean(process.env.APIFY_TOKEN?.trim()),
      sources: await this.list('trends', product),
      batch: {
        day: published ? closedDay : today,
        analyzed,
        published,
        finalizing: closed.some(
          ({ run }) =>
            run.trends?.analysis?.status === 'succeeded' &&
            !run.trends.publication,
        ),
        progress,
        recommendations: [...deduped.values()]
          .slice(0, 5)
          .map((result, index) => ({ ...result, rank: index + 1 })),
      },
    };
  }

  createTrends(input: TrendsSourceInput, actorId: string) {
    return this.create(
      {
        ...trendsFields(input),
        product: input.product,
        category: 'industry',
        intervalHours: 24,
        permissionNote: '通过 Apify Google Trends Scraper 获取公开趋势。',
      },
      actorId,
      input.keyword,
    );
  }

  async changeTrends(
    id: string,
    revision: number,
    actorId: string,
    edit?: TrendsSourceUpdate,
  ) {
    const original = await this.source(id);
    await this.access.require(original.product, true);
    return this.database.db.transaction(async (tx) => {
      const [source] = await tx
        .select()
        .from(feedSources)
        .where(eq(feedSources.id, id))
        .for('update');
      if (!source?.trendsKeyword) throw new NotFoundException('关键词不存在');
      if (source.revision !== revision || source.archivedAt)
        throw new ConflictException('关键词已更新，请刷新后重试');
      const [active] = await tx
        .select({ id: collectionRuns.id })
        .from(collectionRuns)
        .where(
          and(
            eq(collectionRuns.sourceId, id),
            inArray(collectionRuns.status, ['queued', 'running']),
          ),
        );
      if (active)
        throw new ConflictException('采集或分析正在运行，请完成后重试');
      if (
        edit &&
        edit.keyword === source.trendsKeyword &&
        edit.market === source.market &&
        edit.vertical === source.vertical
      )
        return source;
      await tx
        .update(feedSources)
        .set({ archivedAt: new Date(), enabled: false, revision: revision + 1 })
        .where(eq(feedSources.id, id));
      let replacement;
      if (edit) {
        const fields = trendsFields(edit);
        [replacement] = await tx
          .insert(feedSources)
          .values({
            ...fields,
            canonicalUrl: canonicalizeUrl(fields.url),
            product: source.product,
            trendsKeyword: edit.keyword,
            createdBy: actorId,
            category: source.category,
            intervalHours: source.intervalHours,
            permissionNote: source.permissionNote,
            enabled: source.enabled,
            nextRunAt: source.nextRunAt,
          })
          .onConflictDoNothing()
          .returning();
        if (!replacement)
          throw new ConflictException('该产品下已登记这个关键词和市场');
      }
      await tx.insert(growth.auditLog).values({
        actorId,
        objectId: id,
        action: edit ? 'source.edited' : 'source.deleted',
      });
      return replacement ?? { id };
    });
  }

  async toggle(
    id: string,
    { enabled, revision }: { enabled: boolean; revision: number },
    actorId: string,
  ) {
    const source = await this.source(id, true);
    if (enabled && source.trendsKeyword && !process.env.APIFY_TOKEN?.trim())
      throw new ServiceUnavailableException('Apify 尚未配置');
    return this.database.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(feedSources)
        .set({
          enabled,
          revision: revision + 1,
          ...(enabled ? { nextRunAt: new Date() } : {}),
          createdBy: actorId,
        })
        .where(
          and(
            eq(feedSources.id, source.id),
            eq(feedSources.revision, revision),
          ),
        )
        .returning();
      if (!updated) throw new ConflictException('来源已更新，请刷新后重试');
      await tx.insert(growth.auditLog).values({
        actorId: actorId,
        objectId: source.id,
        action: enabled ? 'source.enabled' : 'source.paused',
      });
      return updated;
    });
  }

  async collect(id: string, actorId: string) {
    const source = await this.source(id, true);
    if (source.trendsKeyword && !process.env.APIFY_TOKEN?.trim())
      throw new ServiceUnavailableException('Apify 尚未配置');
    const run = await requestCollectionRun(
      this.database.db,
      source.id,
      actorId,
    );
    if (!run) throw new ConflictException('当前成员无法执行采集');
    return run;
  }
}
