import { useId, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import {
  ArrowUpRight,
  Check,
  Copy,
  ExternalLink,
  LoaderCircle,
  Settings2,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type {
  FeedSource,
  TrendBatch,
  TrendPeriod,
  TrendRecommendation,
  TrendSeries,
  TrendsSnapshot,
} from '@guangmo/contracts';
import {
  candidateStatus,
  candidateStatusLabels,
  isLegacyTrendsRun,
  trendOpportunityScore,
  trendPeriods,
  trendPeriodLabels,
  verticalLabels,
} from '@guangmo/contracts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { EmptyState, ErrorState, Loading } from '@/components/page-state';
import { api, dateTime, post } from '@/lib/api';
import { memberQuery } from '@/lib/queries';

const runStatusMeta = {
  queued: ['排队中', 'info'],
  running: ['采集中', 'info'],
  failed: ['采集失败', 'danger'],
  succeeded: ['采集完成', 'success'],
} as const;

const intentMeta = {
  information: { label: '找信息', variant: 'neutral' as const },
  tool: { label: '找工具', variant: 'info' as const },
  comparison: { label: '比较方案', variant: 'info' as const },
  purchase: { label: '准备购买', variant: 'success' as const },
};

function scoreBadgeVariant(score: number): 'success' | 'info' | 'neutral' {
  if (score >= 12) return 'success';
  if (score >= 8) return 'info';
  return 'neutral';
}

function dimensionBadgeVariant(value: number): 'success' | 'info' | 'neutral' {
  if (value >= 4) return 'success';
  if (value >= 3) return 'info';
  return 'neutral';
}

function useCopyText() {
  const [copied, setCopied] = useState<string | null>(null);
  function copy(text: string) {
    if (!navigator.clipboard) return;
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(text);
      window.setTimeout(() => {
        setCopied((current) => (current === text ? null : current));
      }, 1800);
    });
  }
  return { copied, copy };
}

function TrendChart({ series, label }: { series: TrendSeries; label: string }) {
  const [selected, setSelected] = useState<number>();
  const { copied, copy } = useCopyText();
  const point = series.points[selected ?? series.points.length - 1];
  return (
    <div className="grid gap-4 border-t pt-3 lg:grid-cols-[1.15fr_1fr]">
      <div className="min-w-0 space-y-2">
        {point ? (
          <figure className="min-w-0">
            <figcaption className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">
                {label}搜索兴趣（0–100）
              </span>
              <span className="tabular-nums">
                {dateTime(point.timestamp)} ·{' '}
                <strong className="text-foreground">
                  {point.value ?? '未知'}
                </strong>
              </span>
            </figcaption>
            <div
              aria-hidden="true"
              className="mt-2 flex h-24 items-end gap-px rounded-md border bg-muted/20 px-1 pt-2"
            >
              {series.points.map((p, i) => {
                const isActive = (selected ?? series.points.length - 1) === i;
                return (
                  <div
                    key={p.timestamp + i}
                    onPointerEnter={() => setSelected(i)}
                    className={
                      p.value === null
                        ? 'flex-1 border-t border-dashed border-muted-foreground/40'
                        : isActive
                          ? 'flex-1 rounded-t-[2px] bg-primary'
                          : 'flex-1 rounded-t-[2px] bg-primary/45 hover:bg-primary/80'
                    }
                    style={{
                      height:
                        p.value === null ? undefined : `max(2px, ${p.value}%)`,
                    }}
                  />
                );
              })}
            </div>
            <details className="mt-2 text-xs">
              <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
                展开全部时间点数值（{series.points.length}）
              </summary>
              <ul className="mt-1 grid max-h-36 grid-cols-2 gap-1 overflow-y-auto rounded-md border bg-muted/20 p-2 tabular-nums">
                {series.points.map((p, i) => (
                  <li key={p.timestamp + i}>
                    {dateTime(p.timestamp)} · {p.value ?? '未知'}
                  </li>
                ))}
              </ul>
            </details>
          </figure>
        ) : (
          <p className="text-xs text-muted-foreground">
            本次没有历史曲线数据。
          </p>
        )}
      </div>

      <div className="min-w-0 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-semibold text-foreground">
            相关上升词（{series.rising.length}）
          </h4>
        </div>
        {series.rising.length ? (
          <ul className="max-h-48 divide-y overflow-y-auto rounded-md border bg-card">
            {series.rising.map((item, i) => (
              <li
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs"
                key={item.query + i}
              >
                <span className="min-w-0 [overflow-wrap:anywhere] text-foreground">
                  {item.query}
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Badge variant="info" className="tabular-nums">
                    {item.label}
                  </Badge>
                  <button
                    type="button"
                    aria-label={`复制 ${item.query}`}
                    onClick={() => copy(item.query)}
                    className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    {copied === item.query ? (
                      <Check className="size-3 text-status-success-fg" />
                    ) : (
                      <Copy className="size-3" />
                    )}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">本次没有返回上升词。</p>
        )}
      </div>
    </div>
  );
}

function TrendResult({ snapshot }: { snapshot: TrendsSnapshot }) {
  const [period, setPeriod] = useState<TrendPeriod>('90d');
  const series = snapshot.periods?.[period];
  return (
    <details className="text-xs">
      <summary className="cursor-pointer font-medium text-primary hover:underline">
        查看趋势曲线与相关上升词
      </summary>
      {snapshot.periods && (
        <div className="my-2.5 flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="趋势周期"
            className="inline-flex rounded-md border bg-muted/30 p-0.5"
          >
            {trendPeriods.map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setPeriod(value)}
                className={`rounded px-2 py-1 text-xs font-medium ${
                  period === value
                    ? 'bg-card text-primary shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {trendPeriodLabels[value]}
              </button>
            ))}
          </div>
          {series && (
            <a
              className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
              href={series.url}
              target="_blank"
              rel="noreferrer"
            >
              Google Trends 原页
              <ExternalLink className="size-3" />
            </a>
          )}
          <span className="text-xs text-muted-foreground">
            指数按各周期归一化，Breakout 可能来自低基数。
          </span>
        </div>
      )}
      {series?.status === 'failed' ? (
        <p className="text-xs text-status-danger-fg">{series.reason}</p>
      ) : (
        <TrendChart
          key={period}
          series={series?.data ?? snapshot}
          label={trendPeriodLabels[period]}
        />
      )}
    </details>
  );
}

function OpportunityDetailPanel({
  result,
  product,
  titleId,
  onClose,
}: {
  result: TrendRecommendation;
  product: string;
  titleId?: string;
  onClose?: () => void;
}) {
  const {
    opportunity,
    rank,
    market,
    status,
    candidateId,
    trendUrl,
    seed,
    signal,
    evidence,
  } = result;
  const { copied, copy } = useCopyText();
  const score = trendOpportunityScore(opportunity);
  const candidateState = candidateStatus.safeParse(status).data;
  const intent = intentMeta[opportunity.intent.type];

  const dimensions = [
    {
      key: 'demand',
      label: '搜索需求',
      value: opportunity.priority.demand,
      finding: opportunity.intent,
    },
    {
      key: 'gap',
      label: '竞品缺口',
      value: opportunity.priority.gap,
      finding: opportunity.gap,
    },
    {
      key: 'payment',
      label: '付费可能',
      value: opportunity.priority.payment,
      finding: opportunity.payment,
    },
  ] as const;

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-3">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant={scoreBadgeVariant(score)} className="tabular-nums">
              #{rank} · {score} / 15 分
            </Badge>
            <Badge variant="neutral">{market === 'UK' ? '英国' : '美国'}</Badge>
            <Badge variant={intent.variant}>{intent.label}</Badge>
            {signal && (
              <Badge variant="warning" className="tabular-nums">
                <TrendingUp className="size-3" />
                {signal}
              </Badge>
            )}
            {candidateState && (
              <Badge variant="success">
                {candidateStatusLabels[candidateState]}
              </Badge>
            )}
          </div>
          <h3
            id={titleId}
            className="text-base font-semibold text-foreground [overflow-wrap:anywhere]"
          >
            {opportunity.query}
          </h3>
          <p className="text-[13px] text-muted-foreground">
            <span className="font-medium text-foreground">目标人群：</span>
            {opportunity.audience}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => copy(opportunity.query)}
          >
            {copied === opportunity.query ? (
              <>
                <Check className="size-3.5 text-status-success-fg" />
                已复制词
              </>
            ) : (
              <>
                <Copy className="size-3.5" />
                复制机会词
              </>
            )}
          </Button>
          {candidateId && status && (
            <Button size="sm" asChild>
              <Link
                to={`/candidates?${new URLSearchParams({ candidate: candidateId, product, status })}`}
              >
                进入候选审核
                <ArrowUpRight className="size-3.5" />
              </Link>
            </Button>
          )}
          {onClose && (
            <Button type="button" size="sm" variant="outline" onClick={onClose}>
              关闭
            </Button>
          )}
        </div>
      </div>

      {/* 3-Dimension Score Breakdown */}
      <div className="grid grid-cols-3 gap-2">
        {dimensions.map((dim) => (
          <div
            key={dim.key}
            className="rounded-md border bg-muted/20 px-2.5 py-2"
          >
            <div className="flex items-center justify-between gap-1 text-xs">
              <span className="text-muted-foreground">{dim.label}</span>
              <span className="font-semibold text-foreground tabular-nums">
                {dim.value} / 5
              </span>
            </div>
            <div
              aria-hidden="true"
              className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted"
            >
              <div
                className="h-full rounded-full bg-primary"
                style={{ width: `${(dim.value / 5) * 100}%` }}
              />
            </div>
          </div>
        ))}
      </div>

      {/* Actionable Next Step — Highlighted for Operators */}
      <section
        aria-label="运营建议动作"
        className="space-y-2 rounded-md border border-primary/25 bg-primary-soft/45 p-3 text-[13px]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="flex items-center gap-1.5 text-xs font-semibold text-primary">
            <Sparkles className="size-3.5" />
            建议运营验证动作
          </h4>
          {!candidateId && (
            <span className="text-xs text-muted-foreground">
              零点汇总后自动进入候选审核
            </span>
          )}
        </div>
        <p className="font-medium text-foreground">{opportunity.test.action}</p>
        <div className="grid gap-1.5 pt-1 text-xs sm:grid-cols-2">
          <div className="rounded bg-card/85 px-2.5 py-1.5">
            <span className="font-medium text-foreground">成功衡量指标：</span>
            <span className="text-muted-foreground">
              {opportunity.test.successMetric}
            </span>
          </div>
          <div className="rounded bg-card/85 px-2.5 py-1.5">
            <span className="font-medium text-foreground">待验证风险：</span>
            <span className="text-muted-foreground">
              {opportunity.payment.uncertainty}
            </span>
          </div>
        </div>
      </section>

      {/* Google Trends Seed Signal */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/25 px-3 py-2 text-xs">
        <div className="min-w-0 space-y-0.5">
          <span className="text-muted-foreground">来源种子词与飙升信号</span>
          <p className="font-medium text-foreground [overflow-wrap:anywhere]">
            {seed} · {signal}
          </p>
        </div>
        <a
          href={trendUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex shrink-0 items-center gap-1 font-medium text-primary hover:underline"
        >
          查看 Google Trends
          <ExternalLink className="size-3.5" />
        </a>
      </div>

      {/* Detailed 3-Dimension Findings & Clickable Evidence */}
      <dl className="divide-y rounded-md border bg-card">
        {dimensions.map((dim) => {
          const sources = [...new Set(dim.finding.evidenceIds)]
            .map((id) => ({ id, source: evidence[id - 1] }))
            .filter(
              (
                item,
              ): item is { id: number; source: (typeof evidence)[number] } =>
                Boolean(item.source),
            );
          return (
            <div key={dim.key} className="space-y-2 p-3 text-[13px]">
              <dt className="flex items-center justify-between gap-2">
                <span className="font-semibold text-foreground">
                  {dim.label}分析
                </span>
                <Badge
                  variant={dimensionBadgeVariant(dim.value)}
                  className="tabular-nums"
                >
                  {dim.value} / 5
                </Badge>
              </dt>
              <dd className="space-y-2">
                <p className="leading-relaxed text-foreground">
                  {dim.finding.conclusion}
                </p>
                {sources.length > 0 && (
                  <ul className="flex flex-wrap gap-1.5 text-xs">
                    {sources.map(({ id, source }) => {
                      let hostname = source.url;
                      try {
                        hostname = new URL(source.url).hostname.replace(
                          /^www\./,
                          '',
                        );
                      } catch {
                        // fallback to raw url
                      }
                      return (
                        <li key={id} className="min-w-0 max-w-full">
                          <a
                            href={source.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex max-w-full items-center gap-1 rounded border bg-muted/30 px-2 py-0.5 text-primary hover:bg-primary-soft/50"
                          >
                            <span className="truncate">
                              {source.title || hostname}
                            </span>
                            <ExternalLink className="size-3 shrink-0" />
                          </a>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}

type SortKey = 'total' | 'demand' | 'gap' | 'payment';

function Recommendations({
  batch,
  product,
  configured,
  hasSources,
  canManageSources,
  onOpenSources,
}: {
  batch: TrendBatch;
  product: string;
  configured: boolean;
  hasSources: boolean;
  canManageSources: boolean;
  onOpenSources?: () => void;
}) {
  const [marketFilter, setMarketFilter] = useState<'ALL' | 'US' | 'UK'>('ALL');
  const [intentFilter, setIntentFilter] = useState<
    'ALL' | keyof typeof intentMeta
  >('ALL');
  const [sortBy, setSortBy] = useState<SortKey>('total');
  const [selectedKey, setSelectedKey] = useState<string>('');
  const mobileDialog = useRef<HTMLDialogElement>(null);
  const mobileTitleId = useId();
  const [mobileItem, setMobileItem] = useState<TrendRecommendation | null>(
    null,
  );

  const { queued, collecting, analyzing, failed } = batch.progress;
  const active = queued + collecting + analyzing > 0 || batch.finalizing;
  const activity = [
    queued ? `排队 ${queued} 个` : '',
    collecting ? `采集中 ${collecting} 个` : '',
    analyzing ? `分析中 ${analyzing} 个` : '',
    batch.finalizing ? '昨日批次待汇总' : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const itemKey = (r: TrendRecommendation) =>
    `${r.market}:${r.opportunity.query}`;

  const filtered = useMemo(() => {
    return batch.recommendations
      .filter((r) => marketFilter === 'ALL' || r.market === marketFilter)
      .filter(
        (r) =>
          intentFilter === 'ALL' || r.opportunity.intent.type === intentFilter,
      )
      .slice()
      .sort((a, b) => {
        if (sortBy === 'demand')
          return b.opportunity.priority.demand - a.opportunity.priority.demand;
        if (sortBy === 'gap')
          return b.opportunity.priority.gap - a.opportunity.priority.gap;
        if (sortBy === 'payment')
          return (
            b.opportunity.priority.payment - a.opportunity.priority.payment
          );
        return (
          trendOpportunityScore(b.opportunity) -
            trendOpportunityScore(a.opportunity) || a.rank - b.rank
        );
      });
  }, [batch.recommendations, marketFilter, intentFilter, sortBy]);

  const activeSelection =
    filtered.find((item) => itemKey(item) === selectedKey) ??
    filtered[0] ??
    null;

  const hasFilters = marketFilter !== 'ALL' || intentFilter !== 'ALL';

  return (
    <div className="space-y-3">
      {/* Compact Header + Live Progress + Filters */}
      <section
        aria-label="每日机会推荐概览"
        className="space-y-2.5 rounded-lg border bg-card p-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold">每日机会推荐</h2>
            <Badge
              variant={
                batch.published
                  ? 'success'
                  : batch.analyzed || active
                    ? 'info'
                    : failed
                      ? 'danger'
                      : 'neutral'
              }
            >
              {batch.analyzed
                ? `今日分析 · ${batch.recommendations.length} 条`
                : batch.published
                  ? `已汇总 · ${batch.recommendations.length} 条`
                  : active
                    ? '处理中'
                    : failed
                      ? '运行失败'
                      : '暂无结果'}
            </Badge>
            <span className="text-xs text-muted-foreground tabular-nums">
              {batch.day} · 北京时间
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="sm" variant="outline" asChild>
              <Link to={`/candidates?${new URLSearchParams({ product })}`}>
                候选审核
                <ArrowUpRight className="size-3.5" />
              </Link>
            </Button>
            {canManageSources && onOpenSources && (
              <Button size="sm" variant="outline" onClick={onOpenSources}>
                <Settings2 className="size-3.5" />
                采集与关键词
              </Button>
            )}
          </div>
        </div>

        {/* Status / Progress line */}
        {(active || failed > 0 || batch.analyzed) && (
          <div
            role="status"
            aria-live="polite"
            className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs"
          >
            {active && (
              <span className="inline-flex items-center gap-1.5 font-medium text-primary">
                <LoaderCircle
                  aria-hidden="true"
                  className="size-3.5 shrink-0 motion-safe:animate-spin"
                />
                {activity}
              </span>
            )}
            {failed > 0 && (
              <span className="font-medium text-status-danger-fg">
                今日有 {failed} 个来源运行失败
                {canManageSources && onOpenSources && (
                  <button
                    type="button"
                    onClick={onOpenSources}
                    className="ml-1 underline"
                  >
                    查看详情
                  </button>
                )}
              </span>
            )}
            {batch.analyzed && (
              <span className="text-muted-foreground">
                已完成分析的结果即时更新，北京时间零点后汇总为正式候选。
              </span>
            )}
          </div>
        )}

        {/* Filter & Sort toolbar (shown when recommendations exist) */}
        {batch.recommendations.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t pt-2.5 text-xs">
            <label className="flex items-center gap-1.5">
              <span className="text-muted-foreground">市场</span>
              <select
                aria-label="按市场筛选"
                value={marketFilter}
                onChange={(e) =>
                  setMarketFilter(e.target.value as 'ALL' | 'US' | 'UK')
                }
                className="h-8 rounded-md border border-input bg-card px-2 text-xs"
              >
                <option value="ALL">全部市场</option>
                <option value="US">美国</option>
                <option value="UK">英国</option>
              </select>
            </label>
            <label className="flex items-center gap-1.5">
              <span className="text-muted-foreground">意图</span>
              <select
                aria-label="按搜索意图筛选"
                value={intentFilter}
                onChange={(e) =>
                  setIntentFilter(
                    e.target.value as 'ALL' | keyof typeof intentMeta,
                  )
                }
                className="h-8 rounded-md border border-input bg-card px-2 text-xs"
              >
                <option value="ALL">全部意图</option>
                {(
                  Object.entries(intentMeta) as [
                    keyof typeof intentMeta,
                    (typeof intentMeta)[keyof typeof intentMeta],
                  ][]
                ).map(([k, meta]) => (
                  <option key={k} value={k}>
                    {meta.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-1.5">
              <span className="text-muted-foreground">排序</span>
              <select
                aria-label="机会排序方式"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortKey)}
                className="h-8 rounded-md border border-input bg-card px-2 text-xs"
              >
                <option value="total">综合优先级（15 分制）</option>
                <option value="demand">搜索需求最高</option>
                <option value="gap">竞品缺口最大</option>
                <option value="payment">付费可能最高</option>
              </select>
            </label>
            {hasFilters && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  setMarketFilter('ALL');
                  setIntentFilter('ALL');
                }}
              >
                清除筛选
              </Button>
            )}
            <span className="ml-auto text-muted-foreground tabular-nums">
              显示 {filtered.length} / {batch.recommendations.length} 条
            </span>
          </div>
        )}
      </section>

      {/* Master-Detail Split Workspace */}
      {batch.recommendations.length === 0 ? (
        <EmptyState
          title={
            active
              ? '正在采集与分析今日趋势…'
              : failed
                ? '本批运行失败'
                : '今日暂无机会推荐'
          }
          description={
            batch.analyzed
              ? '已完成的分析暂无符合条件的机会。'
              : batch.published
                ? '本批没有符合证据要求且可新建的机会。'
                : active
                  ? '分析完成后会自动显示在这里（每 5 秒刷新）。'
                  : !configured || !hasSources
                    ? '配置 Google Trends 种子关键词并运行采集后，机会会显示在这里。'
                    : '今日尚无已完成的分析，可前往「数据源管理」手动触发一次采集。'
          }
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="当前筛选条件下没有匹配的机会"
          description="尝试切换市场或搜索意图筛选条件。"
        />
      ) : (
        <div className="grid items-start gap-3 lg:grid-cols-[minmax(320px,42%)_1fr]">
          {/* Left Queue: Compact Decision Cards */}
          <section
            aria-label="机会候选列表"
            className="min-w-0 overflow-hidden rounded-lg border bg-card"
          >
            <div className="flex items-center justify-between border-b bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
              <span>点击左侧任意机会，右侧直接查看结论与来源</span>
              <span className="tabular-nums">需求 / 缺口 / 付费</span>
            </div>
            <ol className="divide-y">
              {filtered.map((result) => {
                const key = itemKey(result);
                const selected = activeSelection
                  ? itemKey(activeSelection) === key
                  : false;
                const score = trendOpportunityScore(result.opportunity);
                const intent = intentMeta[result.opportunity.intent.type];
                const cState = candidateStatus.safeParse(result.status).data;
                const { demand, gap, payment } = result.opportunity.priority;

                return (
                  <li key={key} className="min-w-0">
                    <button
                      type="button"
                      aria-current={selected ? 'true' : undefined}
                      onClick={() => {
                        setSelectedKey(key);
                        if (window.innerWidth < 1024) {
                          setMobileItem(result);
                          mobileDialog.current?.showModal();
                        }
                      }}
                      className={`w-full space-y-2 border-l-2 px-3 py-3 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${
                        selected
                          ? 'border-l-primary bg-primary-soft/45'
                          : 'border-l-transparent hover:bg-muted/40'
                      }`}
                    >
                      {/* Row 1: Rank + Query + Score */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <span className="block text-sm font-semibold text-foreground [overflow-wrap:anywhere]">
                            <span className="mr-1 text-muted-foreground tabular-nums">
                              #{result.rank}
                            </span>
                            {result.opportunity.query}
                          </span>
                          <span className="mt-0.5 line-clamp-1 block text-xs text-muted-foreground">
                            {result.opportunity.audience}
                          </span>
                        </div>
                        <Badge
                          variant={scoreBadgeVariant(score)}
                          className="shrink-0 tabular-nums"
                        >
                          {score} / 15
                        </Badge>
                      </div>

                      {/* Row 2: Semantic tags */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="neutral">
                          {result.market === 'UK' ? '英国' : '美国'}
                        </Badge>
                        <Badge variant={intent.variant}>{intent.label}</Badge>
                        {result.signal && (
                          <Badge variant="warning" className="tabular-nums">
                            {result.signal}
                          </Badge>
                        )}
                        {cState && (
                          <Badge variant="success">
                            {candidateStatusLabels[cState]}
                          </Badge>
                        )}
                      </div>

                      {/* Row 3: 3-Dimension Mini Bars */}
                      <div className="grid grid-cols-3 gap-2 pt-0.5 text-[11px] text-muted-foreground tabular-nums">
                        {(
                          [
                            ['需求', demand],
                            ['缺口', gap],
                            ['付费', payment],
                          ] as const
                        ).map(([lbl, val]) => (
                          <div key={lbl} className="space-y-1">
                            <div className="flex items-center justify-between">
                              <span>{lbl}</span>
                              <span className="font-medium text-foreground">
                                {val}/5
                              </span>
                            </div>
                            <div
                              aria-hidden="true"
                              className="h-1 overflow-hidden rounded-full bg-muted"
                            >
                              <div
                                className="h-full rounded-full bg-primary/80"
                                style={{ width: `${(val / 5) * 100}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>

                      {/* Row 4: Action hint preview */}
                      <p className="line-clamp-1 text-xs text-muted-foreground">
                        <span className="font-medium text-foreground">
                          建议：
                        </span>
                        {result.opportunity.test.action}
                      </p>
                    </button>
                  </li>
                );
              })}
            </ol>
          </section>

          {/* Right Pane: Persistent Live Detail View (Desktop >= lg) */}
          <section
            aria-label="机会详情与依据"
            className="hidden min-w-0 rounded-lg border bg-card p-4 lg:sticky lg:top-4 lg:block"
          >
            {activeSelection ? (
              <OpportunityDetailPanel
                key={itemKey(activeSelection)}
                result={activeSelection}
                product={product}
              />
            ) : (
              <p className="text-xs text-muted-foreground">
                选择左侧任意机会查看详细结论、建议验证动作与原始数据源。
              </p>
            )}
          </section>
        </div>
      )}

      {/* Mobile Detail Dialog (< lg) */}
      <dialog
        ref={mobileDialog}
        aria-labelledby={mobileTitleId}
        className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-1.5rem)] max-w-xl overflow-y-auto overscroll-contain rounded-lg border bg-card p-4 text-foreground shadow-lg backdrop:bg-black/50 backdrop:overflow-hidden backdrop:overscroll-contain lg:hidden"
      >
        {mobileItem && (
          <OpportunityDetailPanel
            key={itemKey(mobileItem)}
            result={mobileItem}
            product={product}
            titleId={mobileTitleId}
            onClose={() => mobileDialog.current?.close()}
          />
        )}
      </dialog>
    </div>
  );
}

export function TrendsCollection({
  product,
  writable,
  manage = false,
  onOpenSources,
}: {
  product: string;
  writable: boolean;
  manage?: boolean;
  onOpenSources?: () => void;
}) {
  const member = useQuery(memberQuery);
  const admin = writable && member.data?.role === 'admin';
  const client = useQueryClient();
  const key = ['trends-sources', product];
  const query = useQuery({
    queryKey: key,
    queryFn: () =>
      api<{ configured: boolean; sources: FeedSource[]; batch: TrendBatch }>(
        `/sources/trends?${new URLSearchParams({ product })}`,
      ),
    refetchInterval: 5000,
  });
  const save = useMutation({
    mutationFn: ({
      source,
      ...body
    }: {
      source?: FeedSource;
      keyword: string;
      market: string;
      vertical: string;
    }) =>
      source
        ? api(`/sources/trends/${source.id}`, {
            method: 'PATCH',
            body: JSON.stringify({ ...body, revision: source.revision }),
          })
        : post('/sources/trends', { product, ...body }),
    onSettled: () => client.invalidateQueries({ queryKey: key }),
  });
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const [deleting, setDeleting] = useState<FeedSource>();
  const remove = useMutation({
    mutationFn: (source: FeedSource) =>
      api(`/sources/trends/${source.id}`, {
        method: 'DELETE',
        body: JSON.stringify({ revision: source.revision }),
      }),
    onSuccess: () => deleteDialog.current?.close(),
    onSettled: () => client.invalidateQueries({ queryKey: key }),
  });
  const action = useMutation({
    mutationFn: ({ source, run }: { source: FeedSource; run: boolean }) =>
      run
        ? post(`/sources/${source.id}/runs`, {})
        : api(`/sources/${source.id}`, {
            method: 'PATCH',
            body: JSON.stringify({
              enabled: !source.enabled,
              revision: source.revision,
            }),
          }),
    onSettled: () => client.invalidateQueries({ queryKey: key }),
  });
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<FeedSource>();
  if (query.isPending) return <Loading />;
  if (query.error)
    return (
      <ErrorState error={query.error} retry={() => void query.refetch()} />
    );
  const { configured, sources, batch } = query.data;
  if (!manage)
    return (
      <Recommendations
        batch={batch}
        product={product}
        configured={configured}
        hasSources={sources.length > 0}
        canManageSources={admin}
        onOpenSources={onOpenSources}
      />
    );

  const enabledCount = sources.filter((s) => s.enabled).length;
  const runningCount = sources.filter(
    (s) => s.latest?.status === 'queued' || s.latest?.status === 'running',
  ).length;

  return (
    <section
      aria-label="Google Trends 采集"
      className="space-y-3 rounded-lg border bg-card p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold">Google Trends 种子词</h3>
          <Badge variant={configured ? 'success' : 'warning'}>
            {configured ? 'Apify 已连通' : '待配置凭据'}
          </Badge>
          <span className="text-xs text-muted-foreground tabular-nums">
            共 {sources.length} 个词 · 定时开启 {enabledCount} 个
            {runningCount > 0 ? ` · 运行中 ${runningCount} 个` : ''}
          </span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="outline" asChild>
            <Link to={`/candidates?${new URLSearchParams({ product })}`}>
              查看候选
            </Link>
          </Button>
          {admin && (
            <Button
              size="sm"
              onClick={() => {
                save.reset();
                setEditing(undefined);
                setAdding(!adding);
              }}
              aria-expanded={adding}
            >
              {adding ? '收起表单' : '添加关键词'}
            </Button>
          )}
        </div>
      </div>

      {!configured && (
        <p className="rounded-md bg-status-warning-bg px-3 py-2 text-xs text-status-warning-fg">
          尚未配置 Apify API 凭据，请联系管理员配置后即可运行采集。
        </p>
      )}

      {admin && (adding || editing) && (
        <form
          key={editing?.id ?? 'new'}
          aria-label={editing ? '编辑关键词' : '添加关键词'}
          className="flex flex-wrap items-end gap-2 rounded-md border bg-muted/20 p-3"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            save.mutate(
              {
                source: editing,
                keyword: String(data.get('keyword')),
                market: String(data.get('market')),
                vertical: String(data.get('vertical')),
              },
              {
                onSuccess: () => {
                  setAdding(false);
                  setEditing(undefined);
                },
              },
            );
          }}
        >
          <label className="grid min-w-48 flex-1 gap-1 text-xs">
            <span className="font-medium">种子关键词</span>
            <Input
              name="keyword"
              required
              minLength={2}
              maxLength={120}
              placeholder="例如 tattoo cover up"
              defaultValue={editing?.trendsKeyword ?? ''}
            />
          </label>
          <label className="grid gap-1 text-xs">
            <span className="font-medium">市场</span>
            <select
              className="h-8 rounded-md border border-input bg-card px-2 text-xs"
              name="market"
              defaultValue={editing?.market ?? 'US'}
            >
              <option value="US">美国</option>
              <option value="UK">英国</option>
            </select>
          </label>
          <label className="grid gap-1 text-xs">
            <span className="font-medium">行业</span>
            <select
              className="h-8 rounded-md border border-input bg-card px-2 text-xs"
              name="vertical"
              defaultValue={
                editing?.vertical ??
                (product === 'MagicTattoo' ? 'tattoo' : 'cross_industry')
              }
            >
              {Object.entries(verticalLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" size="sm" disabled={save.isPending}>
            {editing ? '保存修改' : '保存'}
          </Button>
          {editing && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={save.isPending}
              onClick={() => {
                save.reset();
                setEditing(undefined);
              }}
            >
              取消编辑
            </Button>
          )}
        </form>
      )}

      {(save.error || action.error) && (
        <p role="alert" className="text-xs text-status-danger-fg">
          {(save.error || action.error)?.message}
        </p>
      )}

      {!sources.length && (
        <p className="rounded-md border bg-muted/20 px-3 py-3 text-xs text-muted-foreground">
          尚未配置关键词。点击右上角「添加关键词」并选择市场即可开始采集。
        </p>
      )}

      <div className="divide-y rounded-md border">
        {sources.map((source) => {
          const run = source.latest;
          const running = run?.status === 'queued' || run?.status === 'running';
          const cooldownRemainingMs =
            run && !isLegacyTrendsRun(run)
              ? Math.max(
                  0,
                  86_400_000 -
                    (query.dataUpdatedAt - Date.parse(run.createdAt)),
                )
              : 0;
          const inCooldown = cooldownRemainingMs > 0;
          const cooldownHours = Math.ceil(cooldownRemainingMs / 3_600_000);

          return (
            <article key={source.id} className="space-y-2.5 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <h4 className="text-sm font-semibold text-foreground [overflow-wrap:anywhere]">
                    {source.name}
                  </h4>
                  <Badge variant="neutral">
                    {source.market === 'UK' ? '英国' : '美国'}
                  </Badge>
                  {source.vertical && verticalLabels[source.vertical] && (
                    <Badge variant="neutral">
                      {verticalLabels[source.vertical]}
                    </Badge>
                  )}
                  {run && (
                    <Badge variant={runStatusMeta[run.status][1]}>
                      {running && (
                        <LoaderCircle
                          aria-hidden="true"
                          className="size-3 motion-safe:animate-spin"
                        />
                      )}
                      {run.trends?.analysis?.status === 'running' && running
                        ? '分析中'
                        : run.trends?.analysis?.status === 'failed'
                          ? '分析失败'
                          : run.trends?.analysis?.status === 'succeeded'
                            ? '分析完成'
                            : runStatusMeta[run.status][0]}
                    </Badge>
                  )}
                  <Badge variant={source.enabled ? 'info' : 'neutral'}>
                    {source.enabled ? '每 24 小时自动' : '定时暂停'}
                  </Badge>
                </div>

                {admin && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      title={
                        inCooldown
                          ? `24 小时内已采集，约 ${cooldownHours} 小时后可再次手动采集`
                          : undefined
                      }
                      onClick={() => action.mutate({ source, run: true })}
                      disabled={
                        !configured || running || action.isPending || inCooldown
                      }
                    >
                      {inCooldown ? `冷却中 (${cooldownHours}h)` : '采集一次'}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => action.mutate({ source, run: false })}
                      disabled={
                        (!configured && !source.enabled) || action.isPending
                      }
                    >
                      {source.enabled ? '暂停定时' : '开启定时'}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={running || save.isPending}
                      onClick={() => {
                        save.reset();
                        setAdding(false);
                        setEditing(source);
                      }}
                    >
                      编辑
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-muted-foreground hover:text-status-danger-fg"
                      disabled={running || remove.isPending}
                      onClick={() => {
                        remove.reset();
                        setDeleting(source);
                        deleteDialog.current?.showModal();
                      }}
                    >
                      删除
                    </Button>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
                <a
                  href={source.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-primary hover:underline"
                >
                  Google Trends 原始查询
                  <ExternalLink className="size-3" />
                </a>
                {run && (
                  <span>
                    最近运行：{dateTime(run.completedAt ?? run.createdAt)}
                    {run.status === 'succeeded'
                      ? run.trends?.analysis?.status === 'succeeded' &&
                        !run.trends.publication
                        ? ` · 已分析出 ${run.trends.analysis.result.opportunities.length} 条机会`
                        : ` · 新增候选 ${run.added ?? 0} 条`
                      : ''}
                  </span>
                )}
              </div>

              {run?.error && (
                <p className="text-xs text-status-danger-fg">{run.error}</p>
              )}
              {run?.trends?.analysis?.status === 'succeeded' && (
                <p className="text-xs text-muted-foreground">
                  {run.trends.analysis.result.coverageNote}
                </p>
              )}
              {run?.trends && (
                <TrendResult key={run.id} snapshot={run.trends} />
              )}
            </article>
          );
        })}
      </div>

      <dialog
        ref={deleteDialog}
        aria-label="删除关键词"
        className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-sm overflow-y-auto overscroll-contain rounded-lg border bg-card p-4 text-foreground shadow-lg backdrop:bg-black/50 backdrop:overflow-hidden backdrop:overscroll-contain"
      >
        <h3 className="text-sm font-semibold">删除关键词</h3>
        <p className="mt-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">
          删除「{deleting?.name}」会停止后续采集，已生成的结果和证据会保留。
        </p>
        {remove.error && (
          <p role="alert" className="mt-2 text-xs text-status-danger-fg">
            {remove.error.message}
          </p>
        )}
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <form method="dialog">
            <Button type="submit" variant="outline" size="sm" autoFocus>
              取消
            </Button>
          </form>
          <Button
            type="button"
            size="sm"
            variant="destructive"
            disabled={!deleting || remove.isPending}
            onClick={() => {
              if (deleting) remove.mutate(deleting);
            }}
          >
            确认删除
          </Button>
        </div>
      </dialog>
    </section>
  );
}
