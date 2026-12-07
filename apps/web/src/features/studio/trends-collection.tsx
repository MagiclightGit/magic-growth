import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import type { FeedSource, TrendsSnapshot } from '@guangmo/contracts';
import { verticalLabels } from '@guangmo/contracts';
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

function TrendResult({ snapshot }: { snapshot: TrendsSnapshot }) {
  const [selected, setSelected] = useState<number>();
  const point = snapshot.points[selected ?? snapshot.points.length - 1];
  return (
    <div className="space-y-3 border-t pt-3">
      {point ? (
        <figure className="min-w-0">
          <figcaption className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
            <span>近 90 天搜索兴趣（0–100）</span>
            <span>
              {dateTime(point.timestamp)} · {point.value ?? '未知'}
            </span>
          </figcaption>
          <div
            aria-hidden="true"
            className="mt-2 flex h-20 items-end gap-px border-b"
          >
            {snapshot.points.map((p, i) => (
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
              {snapshot.points.map((p, i) => (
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
        相关上升词（{snapshot.rising.length}）
      </h4>
      {snapshot.rising.length ? (
        <ul className="divide-y rounded-md border">
          {snapshot.rising.map((item, i) => (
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

export function TrendsCollection({
  product,
  writable,
}: {
  product: string;
  writable: boolean;
}) {
  const member = useQuery(memberQuery);
  const admin = writable && member.data?.role === 'admin';
  const client = useQueryClient();
  const key = ['trends-sources', product];
  const query = useQuery({
    queryKey: key,
    queryFn: () =>
      api<{ configured: boolean; sources: FeedSource[] }>(
        `/sources/trends?${new URLSearchParams({ product })}`,
      ),
    refetchInterval: 5000,
  });
  const add = useMutation({
    mutationFn: (body: { keyword: string; market: string; vertical: string }) =>
      post('/sources/trends', { product, ...body }),
    onSuccess: () => client.invalidateQueries({ queryKey: key }),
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
  if (query.isPending) return <Loading />;
  if (query.error)
    return (
      <ErrorState error={query.error} retry={() => void query.refetch()} />
    );
  const { configured, sources } = query.data;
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
              onClick={() => setAdding(!adding)}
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
      {admin && adding && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            add.mutate(
              {
                keyword: String(data.get('keyword')),
                market: String(data.get('market')),
                vertical: String(data.get('vertical')),
              },
              { onSuccess: () => setAdding(false) },
            );
          }}
        >
          <label className="grid gap-1 text-xs">
            种子关键词
            <Input name="keyword" required minLength={2} maxLength={120} />
          </label>
          <label className="grid gap-1 text-xs">
            市场
            <select
              className="h-8 rounded-md border bg-card px-2"
              name="market"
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
                product === 'MagicTattoo' ? 'tattoo' : 'cross_industry'
              }
            >
              {Object.entries(verticalLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" disabled={add.isPending}>
            保存
          </Button>
        </form>
      )}
      {(add.error || action.error) && (
        <p role="alert" className="text-sm text-destructive">
          {(add.error || action.error)?.message}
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
                    {status[run.status][0]}
                  </Badge>
                )}
                <Badge variant={source.enabled ? 'info' : 'neutral'}>
                  {source.enabled ? '每 24 小时' : '定时关闭'}
                </Badge>
              </div>
              {admin && (
                <div className="flex gap-2">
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
                    ? ` · 新增候选 ${run.added ?? 0} 条`
                    : ''}
                </span>
              )}
            </div>
            {run?.error && (
              <p className="text-sm text-destructive">{run.error}</p>
            )}
            {run?.trends && <TrendResult key={run.id} snapshot={run.trends} />}
          </article>
        );
      })}
    </section>
  );
}
