import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type {
  StudioEventItem,
  StudioObservationItem,
} from '@guangmo/contracts';
import { EmptyState, ErrorState, Loading } from '@/components/page-state';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { api, dateTime } from '@/lib/api';

const metricLabels: Record<string, string> = {
  search: '搜索关注',
  media: '独立媒体报道',
  social: '社交新增互动',
  spread: '跨来源扩散',
};
const seriesFor = (point: StudioObservationItem) =>
  JSON.stringify([point.source, point.metric]);

export function EventObservations({ event }: { event: StudioEventItem }) {
  const [series, setSeries] = useState('');
  const query = useQuery({
    queryKey: ['studio-event-observations', event.product, event.id],
    queryFn: ({ signal }) =>
      api<StudioObservationItem[]>(
        `/studio/events/${event.id}/observations?` +
          new URLSearchParams({ product: event.product }),
        { signal },
      ),
  });
  if (query.isPending) return <Loading />;
  if (query.error)
    return (
      <ErrorState error={query.error} retry={() => void query.refetch()} />
    );
  const points = query.data;
  if (!points.length)
    return (
      <EmptyState
        title="暂无观测"
        description="记录观测后，这里会显示实际数值、来源和统计窗口。"
      />
    );
  const choices = new Map(
    points.map((point) => [
      seriesFor(point),
      `${point.source} · ${metricLabels[point.metric] ?? point.metric}`,
    ]),
  );
  const selected = choices.has(series) ? series : seriesFor(points[0]!);
  const latest = points
    .filter((point) => seriesFor(point) === selected)
    .slice(0, 12);
  const ordered = [...latest].reverse();
  const known = ordered.flatMap((point) =>
    point.value === null ? [] : [point.value],
  );
  const maxValue = Math.max(1, ...known);
  return (
    <section className="space-y-3" aria-label="观测趋势">
      <label className="flex flex-wrap items-center gap-2 text-sm">
        观测指标
        <select
          className="h-8 max-w-full rounded-md border bg-card px-2"
          value={selected}
          onChange={(event) => setSeries(event.target.value)}
        >
          {Array.from(choices, ([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {known.length > 0 ? (
        <figure className="rounded-md border bg-card p-3">
          <figcaption className="text-xs text-muted-foreground">
            最近 {ordered.length} 次观测（按采集时间排序）
          </figcaption>
          <ol
            className="mt-3 flex h-28 items-end gap-1 border-b px-1 sm:gap-2"
            aria-label="观测数值图"
          >
            {ordered.map((point) => (
              <li
                key={point.id}
                className="flex h-full min-w-0 flex-1 items-end justify-center"
                title={`${dateTime(point.capturedAt)} · ${point.value ?? '未知'}`}
              >
                <span className="sr-only">
                  {dateTime(point.capturedAt)}，{point.value ?? '未知'}
                </span>
                <span
                  aria-hidden="true"
                  className={
                    point.value === null
                      ? 'w-2 border-t border-dashed border-muted-foreground'
                      : 'w-full max-w-9 rounded-t bg-primary'
                  }
                  style={{
                    height:
                      point.value === null
                        ? undefined
                        : `max(2px, ${(point.value / maxValue) * 100}%)`,
                  }}
                />
              </li>
            ))}
          </ol>
          <div className="mt-2 flex justify-between gap-2 text-xs text-muted-foreground tabular-nums">
            <span>{dateTime(ordered[0]!.capturedAt)}</span>
            <span>{dateTime(ordered.at(-1)!.capturedAt)}</span>
          </div>
        </figure>
      ) : (
        <p className="text-sm text-muted-foreground">该指标暂未取得数值。</p>
      )}
      <details className="rounded-md border">
        <summary className="cursor-pointer px-3 py-2 text-sm">
          查看观测明细
        </summary>
        <Table className="min-w-80">
          <TableHeader>
            <TableRow>
              <TableHead>采集时间</TableHead>
              <TableHead>统计窗口</TableHead>
              <TableHead>数值</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {latest.map((point) => (
              <TableRow key={point.id}>
                <TableCell>{dateTime(point.capturedAt)}</TableCell>
                <TableCell className="whitespace-normal [overflow-wrap:anywhere]">
                  {point.windowKey}
                </TableCell>
                <TableCell className="tabular-nums">
                  {point.value ?? '未知'}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </details>
    </section>
  );
}
