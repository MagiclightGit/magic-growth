import {
  ConflictException,
  ServiceUnavailableException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import {
  canonicalizeUrl,
  trendBatchWindow,
  trendKeywordKey,
  trendPeriods,
  trendPeriodLabels,
  type FeedSourceInput,
  type TrendRecommendation,
  type TrendsSourceInput,
} from '@guangmo/contracts';
import { collection, growth, requestCollectionRun } from '@guangmo/database';
import { DatabaseService } from '../../platform/database.module.js';
import { ProductAccess } from '../products/product-access.service.js';

const { feedSources, collectionRuns } = collection;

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
    const { day, start, end } = trendBatchWindow();
    const rows = await this.database.db
      .select({ run: collectionRuns, source: feedSources })
      .from(collectionRuns)
      .innerJoin(feedSources, eq(feedSources.id, collectionRuns.sourceId))
      .where(
        and(
          eq(feedSources.product, product),
          sql`${feedSources.trendsKeyword} is not null`,
          gte(collectionRuns.createdAt, start),
          lt(collectionRuns.createdAt, end),
        ),
      );
    const published = rows.flatMap(
      ({ run }) => run.trends?.publication?.entries ?? [],
    );
    const candidateTable = growth.intelligenceCandidates;
    const candidates = published.length
      ? await this.database.db
          .select({
            id: candidateTable.id,
            status: candidateTable.status,
          })
          .from(candidateTable)
          .where(
            and(
              inArray(
                candidateTable.id,
                published.map(({ candidateId }) => candidateId),
              ),
              sql`${candidateTable.payload}->>'product' = ${product}`,
            ),
          )
      : [];
    const statuses = new Map(candidates.map(({ id, status }) => [id, status]));
    const recommendations: TrendRecommendation[] = [];
    for (const { run, source } of rows) {
      const snapshot = run.trends;
      if (
        snapshot?.analysis?.status !== 'succeeded' ||
        snapshot.publication?.day !== day
      )
        continue;
      const { result } = snapshot.analysis;
      for (const entry of snapshot.publication.entries) {
        const status = statuses.get(entry.candidateId);
        const opportunity = result.opportunities.find(
          ({ query }) => query === entry.query,
        );
        if (!status || !opportunity) continue;
        for (const period of trendPeriods) {
          const series = snapshot.periods?.[period];
          if (series?.status !== 'succeeded') continue;
          const signal = series.data.rising.find(
            ({ query }) =>
              trendKeywordKey(query) === trendKeywordKey(entry.query),
          );
          if (!signal) continue;
          recommendations.push({
            opportunity,
            evidence: result.evidence,
            ...entry,
            status,
            market: source.market,
            seed: source.trendsKeyword ?? '',
            trendUrl: series.url,
            signal: `${trendPeriodLabels[period]} · ${signal.label}`,
          });
          break;
        }
      }
    }
    return {
      configured: Boolean(process.env.APIFY_TOKEN?.trim()),
      sources: await this.list('trends', product),
      batch: {
        day,
        running: rows.some(
          ({ run }) =>
            ['queued', 'running'].includes(run.status) ||
            (run.trends?.analysis?.status === 'succeeded' &&
              !run.trends.publication),
        ),
        failed: rows.filter(({ run }) => run.status === 'failed').length,
        published: rows.some(({ run }) => run.trends?.publication?.day === day),
        recommendations: recommendations.sort(
          (left, right) => left.rank - right.rank,
        ),
      },
    };
  }

  createTrends(input: TrendsSourceInput, actorId: string) {
    const { keyword, ...scope } = input;
    const geo = input.market === 'UK' ? 'GB' : 'US';
    const url =
      'https://trends.google.com/trends/explore?' +
      new URLSearchParams({
        q: keyword.toLowerCase(),
        geo,
        date: 'today 3-m',
      });
    return this.create(
      {
        ...scope,
        name: keyword,
        url,
        category: 'industry',
        intervalHours: 24,
        permissionNote: '通过 Apify Google Trends Scraper 获取公开趋势。',
      },
      actorId,
      keyword,
    );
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
