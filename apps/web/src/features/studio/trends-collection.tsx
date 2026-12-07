import { useId, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { LoaderCircle } from 'lucide-react';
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
import { ErrorState, Loading } from '@/components/page-state';
import { api, dateTime, post } from '@/lib/api';
import { memberQuery } from '@/lib/queries';

const status = {
  queued: ['排队中', 'info'],
  running: ['采集中', 'info'],
  failed: ['采集失败', 'danger'],
  succeeded: ['采集完成', 'success'],
} as const;

function TrendChart({ series, label }: { series: TrendSeries; label: string }) {
  const [selected, setSelected] = useState<number>();
  const point = series.points[selected ?? series.points.length - 1];
  return (
    <div className="space-y-3 border-t pt-3">
      {point ? (
        <figure className="min-w-0">
          <figcaption className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
            <span>{label}种子词搜索兴趣（0–100）</span>
            <span>
              {dateTime(point.timestamp)} · {point.value ?? '未知'}
            </span>
          </figcaption>
          <div
            aria-hidden="true"
            className="mt-2 flex h-20 items-end gap-px border-b"
          >
            {series.points.map((p, i) => (
              <div
                key={p.timestamp + i}
                onPointerEnter={() => setSelected(i)}
                className={
                  p.value === null
                    ? 'flex-1 border-t border-dashed'
                    : 'flex-1 bg-primary hover:bg-primary/60'
                }
                style={{
                  height:
                    p.value === null ? undefined : `max(1px, ${p.value}%)`,
                }}
              />
            ))}
          </div>
          <details className="mt-2 text-xs">
            <summary className="cursor-pointer">查看数值</summary>
            <ul className="grid max-h-40 grid-cols-2 gap-1 overflow-y-auto p-2 tabular-nums">
              {series.points.map((p, i) => (
                <li key={p.timestamp + i}>
                  {dateTime(p.timestamp)} · {p.value ?? '未知'}
                </li>
              ))}
            </ul>
          </details>
        </figure>
      ) : (
        <p className="text-sm text-muted-foreground">本次没有历史曲线数据。</p>
      )}
      <h4 className="text-sm font-medium">
        相关上升词（{series.rising.length}）
      </h4>
      {series.rising.length ? (
        <ul className="max-h-48 divide-y overflow-y-auto rounded-md border">
          {series.rising.map((item, i) => (
            <li
              className="flex items-start justify-between gap-2 px-2 py-1.5 text-sm"
              key={item.query + i}
            >
              <span className="[overflow-wrap:anywhere]">{item.query}</span>
              <Badge variant="info">{item.label}</Badge>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">本次没有返回上升词。</p>
      )}
    </div>
  );
}

function TrendResult({ snapshot }: { snapshot: TrendsSnapshot }) {
  const [period, setPeriod] = useState<TrendPeriod>('90d');
  const series = snapshot.periods?.[period];
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-medium">
        查看趋势与相关上升词
      </summary>
      {snapshot.periods && (
        <div className="my-2 flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-xs">
            周期
            <select
              className="h-8 rounded-md border bg-card px-2"
              value={period}
              onChange={(event) => setPeriod(event.target.value as TrendPeriod)}
            >
              {trendPeriods.map((value) => (
                <option key={value} value={value}>
                  {trendPeriodLabels[value]}
                </option>
              ))}
            </select>
          </label>
          {series && (
            <a
              className="text-xs text-primary underline"
              href={series.url}
              target="_blank"
              rel="noreferrer"
            >
              查看该周期 Google Trends
            </a>
          )}
          <span className="text-xs text-muted-foreground">
            指数按各周期归一化。Breakout 可能来自低基数。
          </span>
        </div>
      )}
      {series?.status === 'failed' ? (
        <p className="text-sm text-destructive">{series.reason}</p>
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

const intentLabels = {
  information: '找信息',
  tool: '找工具',
  comparison: '比较方案',
  purchase: '准备购买',
};

function OpportunityBar({
  result,
  product,
}: {
  result: TrendRecommendation;
  product: string;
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
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const score = trendOpportunityScore(opportunity);
  const candidateState = candidateStatus.safeParse(status).data;
  const findings = [
    ['搜索需求', opportunity.priority.demand, opportunity.intent],
    ['竞品缺口', opportunity.priority.gap, opportunity.gap],
    ['付费可能', opportunity.priority.payment, opportunity.payment],
  ] as const;

  return (
    <li className="min-w-0">
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
        className="w-full space-y-2 rounded-md px-3 py-3 text-left hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <span className="flex min-w-0 items-start justify-between gap-3">
          <span className="min-w-0 space-y-1">
            <span className="block text-sm font-semibold [overflow-wrap:anywhere]">
              {rank}. {opportunity.query}
            </span>
            <span className="block text-xs text-muted-foreground">
              {market === 'UK' ? '英国' : '美国'} ·{' '}
              {intentLabels[opportunity.intent.type]}
              {candidateState && ` · ${candidateStatusLabels[candidateState]}`}
            </span>
          </span>
          <span className="shrink-0 text-sm font-semibold tabular-nums">
            {score}
            <span className="text-xs font-normal text-muted-foreground">
              {' '}
              / 15
            </span>
          </span>
        </span>
        <span
          aria-hidden="true"
          className="block h-2 overflow-hidden rounded-sm bg-muted"
        >
          <span
            className="block h-full rounded-sm bg-primary"
            style={{ width: `${(score / 15) * 100}%` }}
          />
        </span>
        <span className="block text-xs font-medium text-primary">
          查看结论与数据源
        </span>
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl overflow-y-auto overscroll-contain rounded-lg border bg-card p-0 text-foreground shadow-lg backdrop:bg-black/50 backdrop:overflow-hidden backdrop:overscroll-contain"
      >
        <div className="space-y-4 p-4 sm:p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h1
                id={titleId}
                className="text-lg font-semibold [overflow-wrap:anywhere]"
              >
                {opportunity.query}
              </h1>
              <p className="mt-1 text-sm text-muted-foreground">
                {opportunity.audience}
              </p>
            </div>
            <form method="dialog">
              <Button type="submit" variant="outline" size="sm" autoFocus>
                关闭
              </Button>
            </form>
          </div>
          <div className="rounded-md border bg-muted/40 p-3 text-sm">
            <h2 className="font-semibold">Google Trends</h2>
            <a
              className="text-primary underline [overflow-wrap:anywhere]"
              href={trendUrl}
              target="_blank"
              rel="noreferrer"
            >
              {seed} · {signal}
            </a>
          </div>
          <dl className="divide-y rounded-md border">
            {findings.map(([label, value, finding]) => (
              <div key={label} className="space-y-2 p-3 text-sm">
                <dt className="flex justify-between gap-2 font-semibold">
                  {label}
                  <span className="tabular-nums">{value} / 5</span>
                </dt>
                <dd className="space-y-2">
                  <p>{finding.conclusion}</p>
                  <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
                    {[...new Set(finding.evidenceIds)].map((id) => {
                      const source = evidence[id - 1];
                      return (
                        source && (
                          <li key={id} className="min-w-0">
                            <a
                              href={source.url}
                              target="_blank"
                              rel="noreferrer"
                              className="text-primary underline [overflow-wrap:anywhere]"
                            >
                              {source.title || new URL(source.url).hostname}
                            </a>
                          </li>
                        )
                      );
                    })}
                  </ul>
                </dd>
              </div>
            ))}
          </dl>
          <div className="space-y-1 text-sm">
            <h2 className="font-semibold">建议验证</h2>
            <p>{opportunity.test.action}</p>
            <p>
              <span className="font-medium">成功指标</span>{' '}
              {opportunity.test.successMetric}
            </p>
            <p className="text-xs text-muted-foreground">
              待验证假设 · {opportunity.payment.uncertainty}
            </p>
          </div>
          {candidateId && status ? (
            <Button size="sm" asChild>
              <Link
                to={`/candidates?${new URLSearchParams({ candidate: candidateId, product, status })}`}
              >
                查看候选
              </Link>
            </Button>
          ) : (
            <p className="text-xs text-muted-foreground">
              每日汇总后可进入候选审核。
            </p>
          )}
        </div>
      </dialog>
    </li>
  );
}

function Recommendations({
  batch,
  product,
  configured,
  hasSources,
}: {
  batch: TrendBatch;
  product: string;
  configured: boolean;
  hasSources: boolean;
}) {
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
  return (
    <section
      aria-label="每日机会推荐"
      className="space-y-3 rounded-lg border bg-card p-3 sm:p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">每日机会推荐</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {batch.day} · 北京时间
          </p>
        </div>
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
            ? '今日分析结果'
            : batch.published
              ? `${batch.recommendations.length} 条机会`
              : active
                ? '处理中'
                : failed
                  ? '运行失败'
                  : '暂无结果'}
        </Badge>
      </div>
      <div role="status" aria-live="polite" className="space-y-1">
        {active && (
          <p className="flex items-center gap-2 text-sm text-primary">
            <LoaderCircle
              aria-hidden="true"
              className="size-4 shrink-0 motion-safe:animate-spin"
            />
            {activity}
          </p>
        )}
        {failed > 0 && (
          <p className="text-sm text-destructive">
            今日有 {failed} 个来源运行失败，详情见数据源管理。
          </p>
        )}
        {batch.analyzed && (
          <p className="text-xs text-muted-foreground">
            已完成分析的结果会即时更新，北京时间零点后汇总为正式候选。
          </p>
        )}
      </div>
      {batch.recommendations.length ? (
        <figure className="rounded-md border">
          <figcaption className="border-b bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            优先级评分 · 搜索需求、竞品缺口和付费可能各 5 分
          </figcaption>
          <ol className="divide-y">
            {batch.recommendations.map((result) => (
              <OpportunityBar
                key={result.market + ':' + result.opportunity.query}
                result={result}
                product={product}
              />
            ))}
          </ol>
        </figure>
      ) : (
        <p className="rounded-md border bg-muted/30 px-3 py-3 text-sm text-muted-foreground">
          {batch.analyzed
            ? '已完成的分析暂无符合条件的机会。'
            : batch.published
              ? '本批没有符合证据要求且可新建的机会。'
              : active
                ? '分析完成后，机会会显示在这里。'
                : failed
                  ? '本批运行失败。'
                  : !configured || !hasSources
                    ? '配置数据源并运行采集后，机会会显示在这里。'
                    : '今日尚无已完成的分析。'}
        </p>
      )}
    </section>
  );
}

export function TrendsCollection({
  product,
  writable,
  manage = false,
}: {
  product: string;
  writable: boolean;
  manage?: boolean;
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
      />
    );
  return (
    <section
      aria-label="Google Trends 采集"
      className="space-y-3 rounded-lg border bg-card p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          Google Trends{' '}
          <Badge variant={configured ? 'info' : 'warning'}>
            {configured ? '已配置凭据' : '待配置凭据'}
          </Badge>
        </h3>
        <div className="flex flex-wrap gap-2">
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
              {adding ? '收起' : '添加关键词'}
            </Button>
          )}
        </div>
      </div>
      {!configured && (
        <p className="text-sm text-muted-foreground">
          请配置 Apify API 凭据后运行采集。
        </p>
      )}
      {admin && (adding || editing) && (
        <form
          key={editing?.id ?? 'new'}
          aria-label={editing ? '编辑关键词' : '添加关键词'}
          className="flex flex-wrap items-end gap-2"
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
          <label className="grid gap-1 text-xs">
            种子关键词
            <Input
              name="keyword"
              required
              minLength={2}
              maxLength={120}
              defaultValue={editing?.trendsKeyword ?? ''}
            />
          </label>
          <label className="grid gap-1 text-xs">
            市场
            <select
              className="h-8 rounded-md border bg-card px-2"
              name="market"
              defaultValue={editing?.market ?? 'US'}
            >
              <option value="US">美国</option>
              <option value="UK">英国</option>
            </select>
          </label>
          <label className="grid gap-1 text-xs">
            行业
            <select
              className="h-8 rounded-md border bg-card px-2"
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
          <Button type="submit" disabled={save.isPending}>
            {editing ? '保存修改' : '保存'}
          </Button>
          {editing && (
            <Button
              type="button"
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
        <p role="alert" className="text-sm text-destructive">
          {(save.error || action.error)?.message}
        </p>
      )}
      {!sources.length && (
        <p className="text-sm text-muted-foreground">
          尚未配置关键词。添加一个关键词和市场即可试采。
        </p>
      )}
      {sources.map((source) => {
        const run = source.latest;
        const running = run?.status === 'queued' || run?.status === 'running';
        return (
          <article key={source.id} className="space-y-3 rounded-md border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="font-medium [overflow-wrap:anywhere]">
                  {source.name}
                </h4>
                <Badge variant="neutral">
                  {source.market === 'UK' ? '英国' : '美国'}
                </Badge>
                {run && (
                  <Badge variant={status[run.status][1]}>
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
                          : status[run.status][0]}
                  </Badge>
                )}
                <Badge variant={source.enabled ? 'info' : 'neutral'}>
                  {source.enabled ? '每 24 小时' : '定时关闭'}
                </Badge>
              </div>
              {admin && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => action.mutate({ source, run: true })}
                    disabled={
                      !configured ||
                      running ||
                      action.isPending ||
                      Boolean(
                        run &&
                        !isLegacyTrendsRun(run) &&
                        query.dataUpdatedAt - Date.parse(run.createdAt) <
                          86_400_000,
                      )
                    }
                  >
                    采集一次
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
                    variant="outline"
                    className="text-destructive"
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
            <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
              <a
                href={source.url}
                target="_blank"
                rel="noreferrer"
                className="underline"
              >
                Google Trends 原始查询
              </a>
              {run && (
                <span>
                  {dateTime(run.completedAt ?? run.createdAt)}
                  {run.status === 'succeeded'
                    ? run.trends?.analysis?.status === 'succeeded' &&
                      !run.trends.publication
                      ? ` · 待汇总机会 ${run.trends.analysis.result.opportunities.length} 条`
                      : ` · 新增候选 ${run.added ?? 0} 条`
                    : ''}
                </span>
              )}
            </div>
            {run?.error && (
              <p className="text-sm text-destructive">{run.error}</p>
            )}
            {run?.trends?.analysis?.status === 'succeeded' && (
              <p className="text-xs text-muted-foreground">
                {run.trends.analysis.result.coverageNote}
              </p>
            )}
            {run?.trends && <TrendResult key={run.id} snapshot={run.trends} />}
          </article>
        );
      })}
      <dialog
        ref={deleteDialog}
        aria-label="删除关键词"
        className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-sm overflow-y-auto overscroll-contain rounded-lg border bg-card p-4 text-foreground shadow-lg backdrop:bg-black/50 backdrop:overflow-hidden backdrop:overscroll-contain"
      >
        <h1 className="text-sm font-semibold">删除关键词</h1>
        <p className="mt-2 text-sm [overflow-wrap:anywhere]">
          删除「{deleting?.name}」会停止后续采集，已生成的结果和证据会保留。
        </p>
        {remove.error && (
          <p role="alert" className="mt-2 text-sm text-destructive">
            {remove.error.message}
          </p>
        )}
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <form method="dialog">
            <Button type="submit" variant="outline" autoFocus>
              取消
            </Button>
          </form>
          <Button
            type="button"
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
